/** 勢力間の関係・遺恨・名分の読み書き。 */
import type { State, ConfigValues, StateDiff } from './types.ts';
import { floorDiv, safeInt, sortedKeys, req, compareStr } from './pycompat.ts';
import { isFriendly } from './state.ts';
import type { Context } from './context.ts';

export function invasionMotives(state: State, cfg: ConfigValues, month: number, attacker: string,
  defender: string | null, target: string): { request: number; justification: number } {
  const terms = { request: 0, justification: 0 };
  for (const motive of state.invasion_motives ?? []) {
    const expires = motive.expires_month ?? motive.start_month + cfg.MOTIVE_MONTHS;
    if (!motive.source || motive.attacker !== attacker || motive.defender !== defender
      || (motive.target !== undefined && motive.target !== target)
      || month < motive.start_month || month >= expires
      || (motive.kind === 'request' && !state.factions[motive.requester]?.exists)) continue;
    const points = motive.kind === 'request'
      ? floorDiv((motive.points ?? cfg.MOTIVE_REQUEST_POINTS) * (expires - month), expires - motive.start_month)
      : safeInt(motive.points ?? cfg.MOTIVE_JUSTIFICATION_POINTS);
    terms[motive.kind] = safeInt(terms[motive.kind] + points);
  }
  return terms;
}

/**
 * 本拠 `target` を保持者 `holder` に押さえられ、`attacker` にその回復を求める勢力（§11-57）。
 * `attacker` が保持者と戦争・敵対しているときだけ求め、保持者と友好（従属を含む）の勢力は求めない。
 * read: factions, relations
 */
export function askingFactions(state: State, attacker: string, holder: string | null, target: string): string[] {
  if (holder === null || holder === attacker) return [];
  if (!state.relations.some((r) => (r.kind === 'war' || r.kind === 'hostile')
    && r.between.includes(attacker) && r.between.includes(holder))) return [];
  return sortedKeys(state.factions).filter((fid) => {
    const f = state.factions[fid];
    return f.exists && f.home_region === target && fid !== holder && fid !== attacker
      && !isFriendly(state, fid, holder);
  });
}

/**
 * 状態から導く要請の点。内応の評価だけに足す。本拠を追われた勢力の旧臣は内応の手づるになるが、
 * 公然の出兵の理由にはしない。期間を持たず、条件が続く間は同じ点を返す。複数の勢力が求めても点は重ねない。
 */
export function derivedRequest(state: State, cfg: ConfigValues, attacker: string,
  holder: string | null, target: string): number {
  if (cfg.DERIVED_REQUEST_POINTS === 0) return 0;
  return askingFactions(state, attacker, holder, target).length ? cfg.DERIVED_REQUEST_POINTS : 0;
}

/** 公開の対立から生じる、戦争を終える判断の負担。月に1点ずつ失う。 */
export function warGrievance(state: State, month: number, actor: string, opponent: string): number {
  const entry = state.war_grievances?.find((g) => g.actor === actor && g.opponent === opponent);
  return entry ? Math.max(0, entry.points - Math.max(0, month - entry.month_index)) : 0;
}

export function expireWarGrievances(ctx: Context): void {
  const { state, month_index: month } = ctx;
  if (!state.war_grievances) return;
  state.war_grievances = state.war_grievances.filter((g) => state.factions[g.actor]?.exists
    && state.factions[g.opponent]?.exists && g.points > month - g.month_index);
}

export function addWarGrievance(ctx: Context, actor: string, opponent: string): void {
  const { state, month_index: month, config: cfg } = ctx;
  if (actor === opponent || cfg.WAR_GRIEVANCE_EVENT_POINTS <= 0) return;
  const points = Math.min(cfg.WAR_GRIEVANCE_CAP,
    safeInt(warGrievance(state, month, actor, opponent) + cfg.WAR_GRIEVANCE_EVENT_POINTS));
  const others = (state.war_grievances ?? []).filter((g) => g.actor !== actor || g.opponent !== opponent);
  state.war_grievances = [...others, { actor, opponent, month_index: month, points }];
}

/** set(between) == {a, b}。 */
export function samePair(between: string[], a: string, b: string): boolean {
  return between.includes(a) && between.includes(b) && between.every((x) => x === a || x === b);
}

export function relationKind(state: State, a: string, b: string): string | null {
  const rel = req(state, 'relations').find((r) => samePair(req(r, 'between'), a, b));
  return rel ? req(rel, 'kind') : null;
}

/** ペア {a, b} の関係を kind の 1 件に置き換える（null なら削除）。 */
export function setPairRelation(ctx: Context, diffs: StateDiff[], a: string, b: string, kind: string | null): void {
  const state = ctx.state;
  const old = req(state, 'relations').filter((rel) => samePair(rel.between, a, b));
  if (kind === null ? old.length === 0 : old.length === 1 && old[0].kind === kind) return;
  const pair = [...new Set([a, b])].sort(compareStr);
  const created = kind === null ? null : { between: pair, kind };
  state.relations = state.relations.filter((rel) => !samePair(rel.between, a, b));
  if (created !== null) state.relations.push(created);
  // 新しく敵対した組には遺恨が生じる（Issue #71。WAR_GRIEVANCE_EVENT_POINTS が 0 なら何もしない）。
  if (kind === 'hostile' && !old.some((rel) => rel.kind === 'hostile')) {
    addWarGrievance(ctx, a, b);
    addWarGrievance(ctx, b, a);
  }
  const before = old.length ? { ...old[0], between: [...pair] } : null;
  diffs.push({ path: 'relations', before, after: created ? { between: [...pair], kind } : null });
}

/**
 * 回復を求められた勢力がその本拠を取ったら、求めた勢力はそこに従属する（§11-59）。
 * すでに宗主を持つ勢力は変えない。支配が移る前の盤面で呼ぶ。
 * write: relations, factions.*.overlord
 */
export function acceptPatron(ctx: Context, diffs: StateDiff[], patron: string, holder: string | null,
  rid: string): void {
  if (ctx.config.DERIVED_REQUEST_POINTS === 0) return;
  for (const fid of askingFactions(ctx.state, patron, holder, rid)) {
    if ((ctx.state.factions[fid].overlord ?? null) !== null) continue;
    setPairRelation(ctx, diffs, fid, patron, 'subordinate');
    ctx.set(diffs, 'factions', fid, 'overlord', patron);
  }
}
