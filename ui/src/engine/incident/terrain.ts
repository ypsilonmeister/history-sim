import type { ConfigValues, Crossing, Region, ResolvedRouteGrade, RouteGrade } from './types.ts';
import { floorDiv, IncidentValueError, req } from './pycompat.ts';

export const CROSSING_KINDS: readonly Crossing[] = ['none', 'river', 'pass'];
export const ROUTE_GRADES: readonly RouteGrade[] = ['highway', 'mountain_road', 'trail', 'no_route'];

/** crossings の1項目を { obstacle, route } に正規化して検証する。未知の格・余分なキーは IncidentValueError。 */
export function normalizeCrossingValue(
  value: unknown,
  where = 'crossings',
): { obstacle: Crossing; route: ResolvedRouteGrade } {
  if (typeof value === 'string') {
    if (!(CROSSING_KINDS as readonly string[]).includes(value)) {
      throw new IncidentValueError(`unknown crossing ${JSON.stringify(value)} at ${where}`);
    }
    return { obstacle: value as Crossing, route: 'unknown' };
  }
  if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
    const obj = value as Record<string, unknown>;
    const keys = Object.keys(obj);
    if (keys.length !== 2 || !Object.hasOwn(obj, 'obstacle') || !Object.hasOwn(obj, 'route')) {
      throw new IncidentValueError(`invalid crossing object keys ${JSON.stringify(keys)} at ${where}`);
    }
    const { obstacle, route } = obj;
    if (typeof obstacle !== 'string' || !(CROSSING_KINDS as readonly string[]).includes(obstacle)) {
      throw new IncidentValueError(`unknown crossing obstacle ${JSON.stringify(obstacle)} at ${where}`);
    }
    if (typeof route !== 'string' || !(ROUTE_GRADES as readonly string[]).includes(route)) {
      throw new IncidentValueError(`unknown route grade ${JSON.stringify(route)} at ${where}`);
    }
    return { obstacle: obstacle as Crossing, route: route as RouteGrade };
  }
  throw new IncidentValueError(`invalid crossing value ${JSON.stringify(value)} at ${where}`);
}

/** origin→target の辺の障害。crossings が無い・origin が無い・辺に書いていなければ none。 */
export function crossingOf(
  regions: Record<string, Region>,
  originId: string | null,
  targetId: string,
): Crossing {
  if (originId === null) return 'none';
  const origin = regions[originId];
  const value = origin?.crossings?.[targetId];
  if (value === undefined) return 'none';
  return typeof value === 'string' ? value : value.obstacle;
}

/** origin→target の辺の経路の格。未記載・文字列形式・origin が null なら unknown。 */
export function routeOf(
  regions: Record<string, Region>,
  originId: string | null,
  targetId: string,
): ResolvedRouteGrade {
  if (originId === null) return 'unknown';
  const origin = regions[originId];
  const value = origin?.crossings?.[targetId];
  if (value === undefined || typeof value === 'string') return 'unknown';
  return value.route;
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

/** 辺が軍にとって閉鎖しているか（§11-50 層A）。閉鎖の判定はここに一元化する。 */
export function routeClosed(
  cfg: ConfigValues,
  regions: Record<string, Region>,
  a: string,
  b: string,
): boolean {
  if (cfg.ROUTE_PASSAGE_ENABLED !== 1) return false;
  const cap = cfg.ROUTE_TROOP_CAP[routeOf(regions, a, b)];
  return cap !== null && (cap === 0 || cap < cfg.MIN_INVASION_TROOPS);
}

/** 月インデックス（year * 12 + month）から旧暦の月番号 1..12 を取る（12月は idx % 12 === 0 になる）。 */
export function monthOfIndex(idx: number): number {
  return ((((idx - 1) % 12) + 12) % 12) + 1;
}

/** 辺が豪雪で季節閉鎖しているか（Issue #223）。層Aの routeClosed とは独立。 */
export function snowClosed(
  cfg: ConfigValues,
  regions: Record<string, Region>,
  a: string,
  b: string,
  monthIdx: number,
): boolean {
  if (cfg.SNOW_CLOSURE_ENABLED !== 1) return false;
  if (!cfg.SNOW_CLOSURE_MONTHS.includes(monthOfIndex(monthIdx))) return false;
  return regions[a]?.snow_edges?.includes(b) === true;
}

/** 層Aの閉鎖と豪雪の季節閉鎖の和。monthIdx が未指定なら豪雪は見ない。 */
export function edgeClosed(
  cfg: ConfigValues,
  regions: Record<string, Region>,
  a: string,
  b: string,
  monthIdx?: number,
): boolean {
  return routeClosed(cfg, regions, a, b) || (monthIdx !== undefined && snowClosed(cfg, regions, a, b, monthIdx));
}

/** 経路の格の兵数上限を適用した投入兵数（§11-50 層A）。閉鎖時は 0。 */
export function routeTroops(
  cfg: ConfigValues,
  regions: Record<string, Region>,
  originId: string,
  targetId: string,
  troops: number,
): number {
  if (cfg.ROUTE_PASSAGE_ENABLED !== 1) return troops;
  const cap = cfg.ROUTE_TROOP_CAP[routeOf(regions, originId, targetId)];
  if (cap === null) return troops;
  if (cap === 0 || cap < cfg.MIN_INVASION_TROOPS) return 0;
  return Math.min(troops, cap);
}

/** §11-98 のうち辺の障害と経路だけを見る。両端の地形は含めない。 */
export function rearEdgeEasePercent(
  cfg: ConfigValues, regions: Record<string, Region>, fromId: string, toId: string,
): number {
  const ease = cfg.REAR_LEVY_EASE_PERCENT;
  const obstacle = crossingOf(regions, fromId, toId);
  const grade = routeOf(regions, fromId, toId);
  if (grade === 'no_route') return 0;
  return Math.min(
    obstacle === 'none' ? 100 : ease[obstacle],
    grade === 'mountain_road' || grade === 'trail' ? ease[grade] : 100,
  );
}

/**
 * 自領どうしの兵の動かしやすさ（%、§11-98）。両端の地形と、辺の障害・経路の格のうち最も小さい値。
 * 重ねて掛けない。記録の無い障害と格、街道は妨げない。経路が無ければ 0。
 */
export function rearEasePercent(
  cfg: ConfigValues,
  regions: Record<string, Region>,
  fromId: string,
  toId: string,
  preparedRelief = false,
): number {
  const ease = cfg.REAR_LEVY_EASE_PERCENT;
  const from = req(req(regions, fromId), 'terrain');
  // #366 準備しても山地から平地の速さでは集まれない。丘陵の水準まで改善する。
  const originEase = preparedRelief && from === 'mountain' ? Math.max(ease.mountain, ease.hill) : ease[from];
  return Math.min(
    originEase,
    ease[req(req(regions, toId), 'terrain')],
    rearEdgeEasePercent(cfg, regions, fromId, toId),
  );
}

/** 辺を越える遠征の兵糧の倍率（%）。層A 有効時は障害と格の大きい方を取る（二重計上しない）。 */
export function crossingSupplyPercent(
  cfg: ConfigValues,
  regions: Record<string, Region>,
  originId: string | null,
  targetId: string,
): number {
  const obsPercent = req(cfg.CROSSING_SUPPLY_PERCENT, crossingOf(regions, originId, targetId));
  if (cfg.ROUTE_PASSAGE_ENABLED !== 1) return obsPercent;
  const grade = routeOf(regions, originId, targetId);
  const routePercent = grade === 'no_route' ? 100 : cfg.ROUTE_SUPPLY_PERCENT[grade];
  return Math.max(obsPercent, routePercent);
}

/** 占領維持の倍率（%）。層A 無効時と no_route は 100。 */
export function routeHoldPercent(
  cfg: ConfigValues,
  regions: Record<string, Region>,
  originId: string | null,
  targetId: string,
): number {
  if (cfg.ROUTE_PASSAGE_ENABLED !== 1) return 100;
  const grade = routeOf(regions, originId, targetId);
  return grade === 'no_route' ? 100 : cfg.ROUTE_HOLD_PERCENT[grade];
}

/** 仮置きの無支配・非占領地域（§11-50 層C）。有効時は侵攻・浸透の目標から外す。 */
export function isClosedVacancy(cfg: ConfigValues, r: Region): boolean {
  return cfg.PROVISIONAL_VACANCY_CLOSED === 1
    && r.provisional === true
    && r.controller === null
    && r.occupier === null;
}

/** 層Cで外界と遮断された地域（隣接先がすべて閉鎖空白か、隣接を持たない）。 */
export function isClosedIsolated(cfg: ConfigValues, regions: Record<string, Region>, r: Region): boolean {
  return cfg.PROVISIONAL_VACANCY_CLOSED === 1
    && r.neighbors.every((nid) => isClosedVacancy(cfg, req(regions, nid)));
}

/** 行軍の初月の兵糧消費量（crossPercent は障害と格の大きい方、%）。処理と目標評価の費用で同じ式を使う。 */
export function marchSupplyNeed(cfg: ConfigValues, troops: number, crossPercent: number): number {
  return Math.max(1, floorDiv(floorDiv(troops * cfg.SUPPLY_PER_100_TROOPS, 100) * crossPercent, 100));
}

/** 占領中の月の維持に要る兵糧。占領の維持、目標評価の費用、手段の評価点で同じ式を使う。 */
export function occupationMonthlySupply(
  cfg: ConfigValues,
  regions: Record<string, Region>,
  originId: string,
  targetId: string,
  troops: number,
): number {
  const base = Math.max(1, floorDiv(troops * cfg.SUPPLY_PER_100_TROOPS, 100));
  const holdPct = routeHoldPercent(cfg, regions, originId, targetId);
  return holdPct === 100 ? base : floorDiv(base * holdPct, 100);
}
