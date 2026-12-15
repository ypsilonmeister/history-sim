import type { ConfigValues, Crossing, Region, ResolvedRouteGrade, RouteGrade } from './types.ts';
import { IncidentValueError, req } from './pycompat.ts';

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

/** 辺を越える遠征の兵糧の倍率（%）。 */
export function crossingSupplyPercent(
  cfg: ConfigValues,
  regions: Record<string, Region>,
  originId: string | null,
  targetId: string,
): number {
  return req(cfg.CROSSING_SUPPLY_PERCENT, crossingOf(regions, originId, targetId));
}

/** 仮置きの無支配・非占領地域（§11-48 層C）。有効時は侵攻・浸透の目標から外す。 */
export function isClosedVacancy(cfg: ConfigValues, r: Region): boolean {
  return cfg.PROVISIONAL_VACANCY_CLOSED === 1
    && r.provisional === true
    && r.controller === null
    && r.occupier === null;
}
