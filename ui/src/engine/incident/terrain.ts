import type { ConfigValues, Crossing, Region } from './types.ts';
import { req } from './pycompat.ts';

/** origin→target の辺の障害。crossings が無い・origin が無い・辺に書いていなければ none。 */
export function crossingOf(
  regions: Record<string, Region>,
  originId: string | null,
  targetId: string,
): Crossing {
  if (originId === null) return 'none';
  const origin = regions[originId];
  const value = origin?.crossings?.[targetId];
  return value ?? 'none';
}

/**
 * 戦場 target を origin から攻めるときの守備の修正値（加算、%ポイント）。
 * 戦場の地形（面）と、攻撃側が越える辺の障害（線）の合計。合戦・指揮官の戦死・侵攻評価はここを通る。
 */
export function battlefieldDefense(
  cfg: ConfigValues,
  regions: Record<string, Region>,
  originId: string | null,
  targetId: string,
): number {
  const terrain = req(cfg.TERRAIN_DEFENSE, req(req(regions, targetId), 'terrain'));
  const crossing = req(cfg.CROSSING_DEFENSE, crossingOf(regions, originId, targetId));
  return terrain + crossing;
}

/** 辺を越える遠征の兵糧の倍率（%）。 */
export function crossingSupplyPercent(
  cfg: ConfigValues,
  regions: Record<string, Region>,
  originId: string | null,
  targetId: string,
): number {
  return req(cfg.CROSSING_SUPPLY_PERCENT, crossingOf(regions, originId, targetId));
}

export const CROSSING_KINDS: readonly Crossing[] = ['none', 'river', 'pass'];

/** 仮置きの無支配・非占領地域（§11-48 層C）。有効時は侵攻・浸透の目標から外す。 */
export function isClosedVacancy(cfg: ConfigValues, r: Region): boolean {
  return cfg.PROVISIONAL_VACANCY_CLOSED === 1
    && r.provisional === true
    && r.controller === null
    && r.occupier === null;
}
