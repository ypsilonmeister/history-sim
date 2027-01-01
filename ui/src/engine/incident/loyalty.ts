import { rebellionBase } from './authority.ts';
/**
 * 当主に対する家臣の忠誠（stats.loyalty）の変動。条件が続く間の勾配と、出来事での増減だけで、
 * 乱数は使わない。関係の状態は当主×家臣の値1つで、人物どうしのグラフは持たない。
 */
import * as lineage from './lineage.ts';
import type { Context } from './context.ts';
import { floorDiv, req, safeInt, sortedKeys } from './pycompat.ts';
import { isAdrift, isFactionHead, isStub, latestLeadershipChange, loyaltyOf } from './state.ts';
import type { State, StateDiff } from './types.ts';

export type LoyaltySource = 'gradient' | 'battle' | 'grudge';

/** 忠誠が動く対象: 生存・成人で、生存する当主のいる存続勢力（仮勢力を除く）に属し、自分は当主でない。 */
export function isRetainer(state: State, pid: string): boolean {
  const p = req(state.persons, pid);
  if (!p.alive || p.minor || p.faction === null || isStub(state, p.faction)) return false;
  const faction = req(state.factions, p.faction);
  return faction.exists && faction.head !== null && req(state.persons, faction.head).alive
    && !isFactionHead(state, pid);
}

/** 有効な寵愛の相手。死亡・離反・追放した人物や当主は無効（欄の後始末は要らない）。 */
export function favoredHeirOf(state: State, fid: string): string | null {
  const faction = req(state.factions, fid);
  const pid = faction.favored_heir ?? null;
  if (pid === null) return null;
  const p = req(state.persons, pid);
  return p.alive && p.faction === fid && faction.head !== pid ? pid : null;
}

const isChildOf = (state: State, child: string, parent: string): boolean => {
  const entry = state.lineage?.parentage?.[child];
  return !!entry && (entry.father === parent || entry.mother === parent);
};

/** 親・子・期間内の配偶者。 */
export const isCloseKin = (state: State, a: string, b: string, month: number): boolean =>
  isChildOf(state, a, b) || isChildOf(state, b, a) || lineage.hasUnion(state, a, b, month);

/** 後継候補: heirs に含まれるか、現在の当主の子。 */
export function isHeirCandidate(state: State, fid: string, pid: string): boolean {
  const faction = req(state.factions, fid);
  return (faction.heirs ?? []).includes(pid) || (faction.head !== null && isChildOf(state, pid, faction.head));
}

/** 他の候補が寵愛されている後継候補。 */
export function isSlighted(state: State, fid: string, pid: string): boolean {
  const favored = favoredHeirOf(state, fid);
  return favored !== null && favored !== pid && isHeirCandidate(state, fid, pid);
}

/**
 * 家臣の忠誠を delta だけ動かす（0〜100）。変わらなければ書かない。離反の閾値を上から下へ越えたときだけ
 * loyalty_wavered を出す。diffs が null なら差分はその記録にだけ載せる。
 */
function shiftLoyalty(ctx: Context, diffs: StateDiff[] | null, pid: string, delta: number, source: LoyaltySource,
  causes: (string | null | undefined)[]): void {
  const p = ctx.state.persons[pid];
  const current = loyaltyOf(p);
  const value = Math.min(100, Math.max(0, safeInt(current + delta)));
  if (value === current) return;
  const diff = { path: `persons.${pid}.stats.loyalty`, before: p.stats.loyalty ?? null, after: value };
  p.stats.loyalty = value;
  diffs?.push(diff);
  const threshold = ctx.config.DEFECTION_LOYALTY_THRESHOLD;
  if (current > threshold && value <= threshold) {
    const record = ctx.emit('loyalty_wavered', {
      roles: { person: pid, faction: p.faction, head: ctx.state.factions[p.faction!].head },
      causalLinks: causes,
      outcome: { loyalty: value, source },
    });
    if (diffs === null) record.state_diffs.push(diff);
  }
}

/**
 * 月ごとの勾配: 冷遇、当主との縁、代替わりの不安。
 * read: persons, factions, lineage / write: persons.stats.loyalty
 */
export function advanceLoyalty(ctx: Context): void {
  const { state, config: cfg, month_index: month } = ctx;
  for (const pid of sortedKeys(state.persons)) {
    if (!isRetainer(state, pid)) continue;
    const fid = state.persons[pid].faction!;
    const faction = state.factions[fid];
    const person = state.persons[pid];
    if (cfg.BACKED_DEFECTION_ENABLED === 1 && cfg.BACKED_DEFECTION_FALL_ONLY === 1
        && person.loyalty_baseline?.faction !== fid) {
      person.loyalty_baseline = { faction: fid, value: loyaltyOf(person) };
    }
    let delta = 0;
    if (isSlighted(state, fid, pid)) delta -= cfg.LOYALTY_SLIGHTED_DECAY;
    else if (isHeirCandidate(state,fid,pid) && rebellionBase(state,cfg,fid,pid) !== null) delta -= cfg.LOYALTY_BASE_DECAY;
    else if (isCloseKin(state, pid, faction.head!, month)) delta += cfg.LOYALTY_KINSHIP_GAIN;
    const { month: changed, incidentId } = latestLeadershipChange(faction);
    const unsettled = changed !== null && month - changed <= cfg.SUCCESSION_UNSETTLED_MONTHS;
    if (unsettled) delta -= cfg.LOYALTY_SUCCESSION_DECAY;
    if (cfg.LANDLESS_LOYALTY_DECAY && isAdrift(state, fid, cfg)) delta -= cfg.LANDLESS_LOYALTY_DECAY;
    if (delta) {
      shiftLoyalty(ctx, null, pid, delta, 'gradient', unsettled ? [incidentId] : []);
    }
  }
}

/** 勢力ごとの所属者。合戦の死亡と断絶で所属が変わる前に取る。 */
export const membersOf = (state: State, fid: string): string[] =>
  sortedKeys(state.persons).filter((pid) => state.persons[pid].faction === fid);

/** 合戦の勝敗を、戦う前から所属していて今も家臣の人物に反映する。 */
export function applyBattleLoyalty(ctx: Context, diffs: StateDiff[], fid: string, members: string[], won: boolean,
  battleId: string, commanderId: string | null = null): void {
  const cfg = ctx.config;
  const bystanderLoss = floorDiv(safeInt(cfg.LOYALTY_DEFEAT_LOSS * (100 - cfg.LOYALTY_DEFEAT_BYSTANDER_RELIEF_PERCENT)), 100);
  for (const pid of members) {
    if (ctx.state.persons[pid].faction === fid && isRetainer(ctx.state, pid)) {
      const delta = won
        ? cfg.LOYALTY_VICTORY_GAIN
        : -(pid === commanderId ? cfg.LOYALTY_DEFEAT_LOSS : bystanderLoss);
      if (delta !== 0) shiftLoyalty(ctx, diffs, pid, delta, 'battle', [battleId]);
    }
  }
}

/** 勢力 fid の家臣のうち、身内を殺された人物の遺恨。 */
export function applyGrudge(ctx: Context, diffs: StateDiff[], fid: string, dead: string, cause: string): void {
  for (const pid of membersOf(ctx.state, fid)) {
    if (isRetainer(ctx.state, pid) && isCloseKin(ctx.state, pid, dead, ctx.month_index)) {
      shiftLoyalty(ctx, diffs, pid, -ctx.config.LOYALTY_GRUDGE_LOSS, 'grudge', [cause]);
    }
  }
}
