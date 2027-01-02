/** 勢力間の関係・遺恨・名分の読み書き。 */
import type { Relation, MutualPeaceMeta, Faction, State, ConfigValues, ReasonRecord, StateDiff } from './types.ts';
import { floorDiv, safeInt, sortedKeys, req, compareStr, compareTuple } from './pycompat.ts';
import { abortCampaignsBetween } from './forces.ts';
import { isFriendly, isCollapsed, isNominalHouse, isStub, factionTotalTroops, getReadCache } from './state.ts';
import * as lineage from './lineage.ts';
import { routeClosed } from './terrain.ts';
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
  if (holder === null || holder === attacker || isNominalHouse(state, attacker)) return [];
  if (!state.relations.some((r) => (r.kind === 'war' || r.kind === 'hostile')
    && r.between.includes(attacker) && r.between.includes(holder))) return [];
  return sortedKeys(state.factions).filter((fid) => {
    const f = state.factions[fid];
    return f.exists && !isNominalHouse(state, fid) && f.home_region === target && fid !== holder && fid !== attacker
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

const pairKey = (a: string, b: string): string => (a < b ? `${a}|${b}` : `${b}|${a}`);

/** a と b の関係（並びで最初の1件）。控えの区間では、組ごとの索引を1度だけ作って引く。 */
function findRelation(state: State, a: string, b: string): Relation | undefined {
  const rc = getReadCache(state);
  if (!rc) return req(state, 'relations').find((r) => samePair(req(r, 'between'), a, b));
  let index = rc.pairIndex;
  if (!index) {
    index = new Map<string, Relation>();
    for (const r of req(state, 'relations')) {
      // samePair と同じく、between を集合とみなす
      const [x, y = x, ...rest] = new Set(req(r, 'between'));
      if (x !== undefined && !rest.length) {
        const key = pairKey(x, y);
        if (!index.has(key)) index.set(key, r);
      }
    }
    rc.pairIndex = index;
  }
  return index.get(pairKey(a, b));
}

export function relationKind(state: State, a: string, b: string): string | null {
  const rel = findRelation(state, a, b);
  return rel ? req(rel, 'kind') : null;
}

export function isMutualPeace(state: State, a: string, b: string): boolean {
  const rel = findRelation(state, a, b);
  return rel?.kind === 'truce' && rel.mutual_peace !== undefined;
}

export function hasRecentReason(state: State, cfg: ConfigValues, month: number,
  kind: ReasonRecord['kind'], a: string, b: string): boolean {
  return (state.reason_records ?? []).some((r) =>
    r.kind === kind && ((r.actor === a && r.other === b) || (r.actor === b && r.other === a))
    && month - r.month_index <= cfg.REASON_WINDOW_MONTHS);
}

/** 理由の記録を残す（§11-100）。減点がどちらも0なら何もしない。 */
export function recordReason(ctx: Context, kind: ReasonRecord['kind'], actor: string, other: string): void {
  const { state, config: cfg } = ctx;
  if (actor === other || !(cfg.UNMOTIVATED_INVASION_PENALTY || cfg.UNMOTIVATED_INFILTRATION_PENALTY
    || cfg.PEACE_HOLDS === 1 || cfg.PASSAGE_REQUEST === 1)) return;
  const others = (state.reason_records ?? []).filter((r) => r.kind !== kind || r.actor !== actor || r.other !== other);
  state.reason_records = [...others, { kind, actor, other, month_index: ctx.month_index }];
}

export interface ActivePassageRefusal {
  requester: string;
  destination: string;
  acceptor: string;
  target: string;
  blocker: string;
  holder: string;
}

/**
 * ある地を取り戻したい者の要請を受け、最短経路上の次の地域の保持者に協力を断られた組を導出する（Issue #226 PASSAGE_REQUEST）。
 * 名前・年月による分岐は置かない。
 */
export function activePassageRequests(state: State, cfg: ConfigValues, month: number): ActivePassageRefusal[] {
  if (cfg.PASSAGE_REQUEST !== 1 || !state.passage_requests?.length) return [];
  const results: ActivePassageRefusal[] = [];
  const regions = state.regions;
  const fids = sortedKeys(state.factions);

  for (const pr of state.passage_requests) {
    if (month < pr.start_month) continue;
    const destRegion = req(regions, pr.destination);
    const holder = destRegion.occupier ?? destRegion.controller;
    if (holder === null) continue;

    // 目的地からの最短距離を BFS で求める
    const dist = new Map<string, number>();
    dist.set(pr.destination, 0);
    const queue: string[] = [pr.destination];
    for (let qi = 0; qi < queue.length; qi++) {
      const cur = queue[qi];
      const curDist = dist.get(cur)!;
      const curRegion = regions[cur];
      for (const nb of [...req(curRegion, 'neighbors')].sort(compareStr)) {
        if (dist.has(nb) || routeClosed(cfg, regions, nb, cur)) continue;
        dist.set(nb, curDist + 1);
        queue.push(nb);
      }
    }

    type Candidate = {
      fid: string;
      dist: number;
      troops: number;
      nextRid: string;
      blocker: string | null;
    };
    const candidates: Candidate[] = [];

    for (const fid of fids) {
      const f = state.factions[fid];
      if (!f.exists || isCollapsed(state, fid) || isStub(state, fid) || f.overlord) continue;
      if (fid === holder || isFriendly(state, fid, holder)) continue;

      const ownRegions = sortedKeys(regions).filter((rid) => regions[rid].controller === fid);
      if (!ownRegions.length) continue;

      let minDist = Infinity;
      for (const rid of ownRegions) {
        const d = dist.get(rid);
        if (d !== undefined && d < minDist) minDist = d;
      }
      if (!Number.isFinite(minDist) || minDist <= 0) continue;

      // 最短経路上の次の地域（dist === minDist - 1）を地域ID順で収集
      const nextSet = new Set<string>();
      for (const rid of ownRegions) {
        if (dist.get(rid) !== minDist) continue;
        for (const nb of req(regions[rid], 'neighbors')) {
          if (dist.get(nb) === minDist - 1 && !routeClosed(cfg, regions, rid, nb)) nextSet.add(nb);
        }
      }
      const nextRids = [...nextSet].sort(compareStr);
      if (!nextRids.length) continue;

      const ownTroops = factionTotalTroops(state, fid);
      // 隣接する敵（war / hostile）の集合を事前計算
      const adjEnemies = new Set<string>();
      for (const rid of ownRegions) {
        for (const nb of req(regions[rid], 'neighbors')) {
          const other = req(regions, nb).controller;
          if (other === null || other === fid) continue;
          const rk = relationKind(state, fid, other);
          if (rk === 'war' || rk === 'hostile') adjEnemies.add(other);
        }
      }

      for (const nextRid of nextRids) {
        const nextRegion = req(regions, nextRid);
        const blocker = nextRegion.occupier ?? nextRegion.controller;
        if (blocker === fid) continue;
        // X と H のほかに接する敵がいないこと
        let hasOtherEnemy = false;
        for (const e of adjEnemies) {
          if (e !== blocker && e !== holder) {
            hasOtherEnemy = true;
            break;
          }
        }
        if (hasOtherEnemy) continue;
        // X の総兵力が自分以下であること
        if (blocker !== null && factionTotalTroops(state, blocker) > ownTroops) continue;
        candidates.push({ fid, dist: minDist, troops: ownTroops, nextRid, blocker });
        break;
      }
    }

    if (!candidates.length) continue;
    candidates.sort((a, b) => compareTuple([a.dist, -a.troops, a.fid], [b.dist, -b.troops, b.fid]));
    const chosen = candidates[0];
    const blocker = chosen.blocker;
    // X が H と同盟・従属・停戦の関係にあるとき「断った」とみなす（MUTUAL_PEACE は数えない）
    if (blocker !== null && blocker !== holder && blocker !== chosen.fid
      && isFriendly(state, blocker, holder) && !isMutualPeace(state, blocker, holder)) {
      results.push({
        requester: pr.requester,
        destination: pr.destination,
        acceptor: chosen.fid,
        target: chosen.nextRid,
        blocker,
        holder,
      });
    }
  }
  return results;
}

export function hasPassageRequestFor(state: State, cfg: ConfigValues, month: number,
  attacker: string, holder: string | null, target: string): boolean {
  if (cfg.PASSAGE_REQUEST !== 1 || holder === null) return false;
  return activePassageRequests(state, cfg, month).some(
    (p) => p.acceptor === attacker && p.target === target && p.blocker === holder);
}

export function expireReasonRecords(ctx: Context): void {
  const { state, month_index: month, config: cfg } = ctx;
  if (!state.reason_records) return;
  state.reason_records = state.reason_records.filter((r) => month - r.month_index <= cfg.REASON_WINDOW_MONTHS
    && state.factions[r.actor]?.exists && state.factions[r.other]?.exists);
}

/** 勢力の本領（§11-106）。 */
export const seatOf = (f: Faction): string | null => f.seat_region ?? f.home_region ?? null;

// §11-112 過去の月の履歴を読まず、再開に必要な情報を関係に残す。
export function periodStartMonth(state: State): number {
  const start = state.period.start;
  return typeof start === 'number' ? start : lineage.monthIndex(start[0], start[1]);
}

/** 交戦相手を攻めた月を戦ごとに残す（#448）。点が0なら何もしない。 */
export function recordWarAttack(ctx: Context, attacker: string, defender: string): void {
  if (!ctx.config.INFILTRATION_UNANSWERED_WAR_POINTS) return;
  const rel = ctx.state.relations.find((r) => r.kind === 'war' && samePair(r.between, attacker, defender));
  if (!rel) return;
  rel.last_attacks = [...(rel.last_attacks ?? []).filter((e) => e.actor !== attacker),
    { actor: attacker, month_index: ctx.month_index }];
}

/** 支配する地域の石高の合計。 */
const controlledKokudaka = (state: State, fid: string): number =>
  safeInt(Object.values(state.regions).reduce((sum, r) => (r.controller === fid ? sum + r.kokudaka : sum), 0));

/** other が攻め返してこなくなってからの満年数（#448）。交戦相手を最近攻めていて、
 *  国力（支配する石高）で劣らない家だけが数える。負けている家の寝返りは、弱い側へは向かわない。 */
export function unansweredWarYears(state: State, cfg: ConfigValues, month: number, actor: string, other: string): number {
  const rel = findRelation(state, actor, other);
  if (rel?.kind !== 'war') return 0;
  const last = (fid: string): number | undefined => rel.last_attacks?.find((e) => e.actor === fid)?.month_index;
  const own = last(actor);
  if (own === undefined || month - own > cfg.REASON_WINDOW_MONTHS) return 0;
  const since = Math.max(rel.since_month ?? periodStartMonth(state), last(other) ?? Number.MIN_SAFE_INTEGER);
  const years = Math.max(0, floorDiv(safeInt(month - since), 12));
  return years > 0 && controlledKokudaka(state, actor) >= controlledKokudaka(state, other) ? years : 0;
}

export const remembersSeatResistance = (cfg: ConfigValues): boolean =>
  cfg.INFILTRATION_RESIST_MEMORY === 1 && cfg.INFILTRATION_WAR_BONUS > 0 && cfg.SEAT_RESIST_ENABLED === 1;

/** 支配者・占領者・相手当主の交代は Context.set、野戦勝利は recordSeatWin で解除する。 */
export function recordSeatResistance(ctx: Context, actor: string, other: string, region: string): void {
  if (!remembersSeatResistance(ctx.config)) return;
  const { state } = ctx;
  const head = req(state.factions, other).head;
  if (head === null) return;
  const others = (state.seat_resistances ?? []).filter(r => r.actor !== actor || r.region !== region);
  state.seat_resistances = [...others, { actor, other, region, head }];
}

/** 本領を守る other に、actor が野戦で勝ったことを残す（§11-106）。 */
export function recordSeatWin(ctx: Context, actor: string, other: string, region: string): void {
  const { state, config: cfg } = ctx;
  if (cfg.SEAT_RESIST_ENABLED !== 1 || seatOf(req(state.factions, other)) !== region) return;
  const others = (state.seat_wins ?? []).filter((w) => w.actor !== actor || w.other !== other || w.region !== region);
  state.seat_wins = [...others, { actor, other, region, month_index: ctx.month_index }];
  if (state.seat_resistances) {
    state.seat_resistances = state.seat_resistances.filter(r =>
      r.actor !== actor || r.other !== other || r.region !== region);
  }
}

export function expireSeatWins(ctx: Context): void {
  const { state, month_index: month, config: cfg } = ctx;
  if (!state.seat_wins) return;
  state.seat_wins = state.seat_wins.filter((w) => month - w.month_index <= cfg.REASON_WINDOW_MONTHS
    && state.factions[w.actor]?.exists && state.factions[w.other]?.exists);
}

export type AttackReason = 'retaliation' | 'ally_war' | 'enemy_friend' | 'enemy_road' | 'same_overlord'
  | 'former_overlord_war' | 'broken_alliance';

/**
 * `attacker` が `holder` の持つ `target` を攻める理由を、盤面・関係・記録だけから導く（§11-100）。
 * read: factions, regions, relations, reason_records
 */
export function attackReasons(state: State, cfg: ConfigValues, month: number, attacker: string, holder: string,
  target: string): AttackReason[] {
  const enemy = (a: string, b: string) => ['war', 'hostile'].includes(relationKind(state, a, b) ?? '');
  const friend = (a: string, b: string) => ['alliance', 'subordinate'].includes(relationKind(state, a, b) ?? '');
  const recent = (kind: ReasonRecord['kind'], actor: string, other: string) => (state.reason_records ?? []).some((r) =>
    r.kind === kind && r.actor === actor && r.other === other && month - r.month_index <= cfg.REASON_WINDOW_MONTHS);
  const superior = (id: string) => {
    const seen = new Set([id]);
    for (let next = state.factions[id]?.nominal_superior; next && !seen.has(next); next = state.factions[id]?.nominal_superior) {
      seen.add(next);
      id = next;
    }
    return id;
  };
  const others = sortedKeys(state.factions).filter((f) => f !== attacker && f !== holder && state.factions[f].exists);
  const found: [AttackReason, boolean][] = [
    ['retaliation', recent('attack', holder, attacker)],
    ['ally_war', others.some((f) => friend(attacker, f)
      && (relationKind(state, holder, f) === 'war' || recent('attack', holder, f)))],
    ['enemy_friend', others.some((f) => enemy(attacker, f) && friend(holder, f))],
    ['enemy_road', state.regions[target].neighbors.some((n) => {
      const c = state.regions[n].occupier ?? state.regions[n].controller;
      return c !== null && c !== holder && c !== attacker && enemy(attacker, c);
    })],
    ['same_overlord', superior(attacker) === superior(holder)],
    ['former_overlord_war', others.some((f) => recent('subordinate', attacker, f) && enemy(f, holder))],
    ['broken_alliance', recent('alliance', attacker, holder)],
  ];
  return found.filter(([, ok]) => ok).map(([reason]) => reason);
}

/** 関係の無い保持者で、動機の点（名分・要請・大義）も理由も無い攻めか（§11-100）。 */
export function isUnmotivated(state: State, cfg: ConfigValues, month: number, attacker: string, holder: string | null,
  target: string, motive: number): boolean {
  return holder !== null && holder !== attacker && state.regions[target].controller !== attacker && motive <= 0
    && relationKind(state, attacker, holder) === null
    && !attackReasons(state, cfg, month, attacker, holder, target).length;
}

/** ペア {a, b} の関係を kind の 1 件に置き換える（null なら削除）。 */
export function setPairRelation(ctx: Context, diffs: StateDiff[], a: string, b: string, kind: string | null,
  options: { addGrievance?: boolean; expiresMonth?: number; mutualPeace?: MutualPeaceMeta } = {}): void {
  const state = ctx.state;
  const old = req(state, 'relations').filter((rel) => samePair(rel.between, a, b));
  if (kind === null ? old.length === 0 : old.length === 1 && old[0].kind === kind) return;
  const pair = [...new Set([a, b])].sort(compareStr);
  const brokeSubordinate = kind !== 'subordinate' && old.some((rel) => rel.kind === 'subordinate');
  for (const rel of old) {
    if ((rel.kind === 'alliance' || rel.kind === 'subordinate') && rel.kind !== kind) {
      recordReason(ctx, rel.kind, a, b);
      recordReason(ctx, rel.kind, b, a);
    }
  }
  const created: Relation | null = kind === null ? null : { between: pair, kind };
  if (created?.kind === 'war' && (ctx.config.WAR_STALEMATE_MONTHS || ctx.config.INFILTRATION_UNANSWERED_WAR_POINTS)) created.since_month = ctx.month_index;
  if (created?.kind === 'hostile' && ctx.config.HOSTILE_SOFTEN_MONTHS) created.last_month = ctx.month_index;
  if (created?.kind === 'truce' && options.expiresMonth !== undefined) created.expires_month = options.expiresMonth;
  if (created?.kind === 'truce' && options.mutualPeace !== undefined) created.mutual_peace = options.mutualPeace;
  state.relations = state.relations.filter((rel) => !samePair(rel.between, a, b));
  if (created !== null) state.relations.push(created);
  // 新しく敵対した組には遺恨が生じる（Issue #71。WAR_GRIEVANCE_EVENT_POINTS が 0 なら何もしない）。
  if (kind === 'hostile' && options.addGrievance !== false && !old.some((rel) => rel.kind === 'hostile')) {
    addWarGrievance(ctx, a, b);
    addWarGrievance(ctx, b, a);
  }
  const before = old.length ? structuredClone({ ...old[0], between: pair }) : null;
  diffs.push({ path: 'relations', before, after: structuredClone(created) });
  if (brokeSubordinate) {
    if (state.factions[a]?.overlord === b) ctx.set(diffs, 'factions', a, 'overlord', null);
    if (state.factions[b]?.overlord === a) ctx.set(diffs, 'factions', b, 'overlord', null);
  }
}

/** start の宗主鎖を辿り、candidateAncestor に到達すれば true（サイクル防止）。 */
function isOverlordAncestor(state: State, start: string, candidateAncestor: string): boolean {
  const seen = new Set<string>();
  let cur: string | null | undefined = start;
  while (cur != null && !seen.has(cur)) {
    if (cur === candidateAncestor) return true;
    seen.add(cur);
    cur = state.factions[cur]?.overlord;
  }
  return false;
}

/**
 * 回復を求められた勢力がその本拠を取ったら、求めた勢力はそこに従属する（§11-59）。
 * すでに宗主を持つ勢力・名目上の権威・宗主循環を生む組は変えない。支配が移る前の盤面で呼ぶ。
 * write: relations, factions.*.overlord, campaigns（中止）
 */
export function acceptPatron(ctx: Context, diffs: StateDiff[], patron: string, holder: string | null,
  rid: string, cause: string | null = null): void {
  if (ctx.config.DERIVED_REQUEST_POINTS === 0) return;
  for (const fid of askingFactions(ctx.state, patron, holder, rid)) {
    if ((ctx.state.factions[fid].overlord ?? null) !== null
      || isNominalHouse(ctx.state, fid) || isNominalHouse(ctx.state, patron)
      || isOverlordAncestor(ctx.state, patron, fid)) continue;
    setPairRelation(ctx, diffs, fid, patron, 'subordinate');
    ctx.set(diffs, 'factions', fid, 'overlord', patron);
    abortCampaignsBetween(ctx, fid, patron, cause, 'aborted_alliance_formed');
  }
}
