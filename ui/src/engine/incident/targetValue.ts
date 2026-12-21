/**
 * 侵攻評価の価値と費用（§11-50 層B）。
 * すべて整数演算（floorDiv）で、期待純価値の拡張（§5-4）でも使い回せる独立した純関数として置く。
 */
import { floorDiv, req, safeInt } from './pycompat.ts';
import { crossingSupplyPercent, edgeClosed, marchSupplyNeed, routeHoldPercent } from './terrain.ts';
import type { ConfigValues, Region, State } from './types.ts';

const noNegZero = (n: number): number => (n === 0 ? 0 : n);

/** 世界の appraised_kokudaka の中央値（偶数個なら下側）。持つ地域が無ければ null。 */
export function refAppraisedKokudaka(regions: Record<string, Region>): number | null {
  const values: number[] = [];
  for (const r of Object.values(regions)) {
    if (typeof r.appraised_kokudaka === 'number') values.push(r.appraised_kokudaka);
  }
  if (values.length === 0) return null;
  values.sort((a, b) => a - b);
  return values[Math.floor((values.length - 1) / 2)];
}

/** 地域の保持者（占領者優先）。 */
const holderOf = (r: Region): string | null => (r.occupier !== null ? r.occupier : r.controller);

/** 資源の指数 resource = floor((R(target) - ref) * 100 / (Σ自領R + ref))。 */
export function resourceIndex(
  state: State,
  attacker: string,
  targetId: string,
  ref: number | null,
): { resource: number; unknown: boolean } {
  if (ref === null) return { resource: 0, unknown: true };
  const targetVal = req(state.regions, targetId).appraised_kokudaka;
  if (targetVal === undefined) return { resource: 0, unknown: true };
  let ownSum = 0;
  for (const r of Object.values(state.regions)) {
    if (holderOf(r) === attacker) {
      ownSum = safeInt(ownSum + (r.appraised_kokudaka ?? ref));
    }
  }
  const denom = safeInt(ownSum + ref);
  const resource = floorDiv(safeInt(safeInt(targetVal - ref) * 100), denom);
  return { resource: noNegZero(resource), unknown: false };
}

/**
 * 敵対国境の数（(自領の地域, 隣の地域) の組で、隣が war/hostile 保持かつ非閉鎖）。
 * hypotheticalTarget を渡すと、その地域の保持者だけを attacker に置き換えた仮の状態で数える。
 */
export function hostileBorderCount(
  state: State,
  cfg: ConfigValues,
  attacker: string,
  hypotheticalTarget?: string,
  monthIdx?: number,
): number {
  const enemies = new Set<string>();
  for (const rel of req(state, 'relations')) {
    if ((rel.kind === 'war' || rel.kind === 'hostile') && rel.between.includes(attacker)) {
      for (const fid of rel.between) if (fid !== attacker) enemies.add(fid);
    }
  }
  if (enemies.size === 0) return 0;
  const holder = (rid: string): string | null =>
    rid === hypotheticalTarget ? attacker : holderOf(req(state.regions, rid));
  let count = 0;
  for (const [rid, r] of Object.entries(state.regions)) {
    if (holder(rid) !== attacker) continue;
    for (const nid of req(r, 'neighbors')) {
      const nh = holder(nid);
      if (nh !== null && enemies.has(nh) && !edgeClosed(cfg, state.regions, rid, nid, monthIdx)) {
        count += 1;
      }
    }
  }
  return count;
}

/** 位置の指数 position = 10 * (敵対国境(取得前) - 敵対国境(取得後))。 */
export function positionIndex(
  state: State,
  cfg: ConfigValues,
  attacker: string,
  targetId: string,
  monthIdx?: number,
): number {
  const before = hostileBorderCount(state, cfg, attacker, undefined, monthIdx);
  const after = hostileBorderCount(state, cfg, attacker, targetId, monthIdx);
  return noNegZero(safeInt(10 * (before - after)));
}

/** 価値の項 value = floor(resource * W_res / 100) + floor(position * W_pos / 100)。 */
export function targetValueTerm(
  state: State,
  cfg: ConfigValues,
  attacker: string,
  targetId: string,
  ref: number | null,
  monthIdx?: number,
): { value: number; resource: number; position: number; resourceUnknown: boolean } {
  if (cfg.TARGET_RESOURCE_WEIGHT === 0 && cfg.TARGET_POSITION_WEIGHT === 0) {
    return { value: 0, resource: 0, position: 0, resourceUnknown: false };
  }
  const res = cfg.TARGET_RESOURCE_WEIGHT > 0
    ? resourceIndex(state, attacker, targetId, ref)
    : { resource: 0, unknown: false };
  const position = cfg.TARGET_POSITION_WEIGHT > 0
    ? positionIndex(state, cfg, attacker, targetId, monthIdx)
    : 0;
  const resPart = cfg.TARGET_RESOURCE_WEIGHT > 0
    ? floorDiv(safeInt(res.resource * cfg.TARGET_RESOURCE_WEIGHT), 100)
    : 0;
  const posPart = cfg.TARGET_POSITION_WEIGHT > 0
    ? floorDiv(safeInt(position * cfg.TARGET_POSITION_WEIGHT), 100)
    : 0;
  return {
    value: noNegZero(safeInt(resPart + posPart)),
    resource: res.resource,
    position,
    resourceUnknown: cfg.TARGET_RESOURCE_WEIGHT > 0 && res.unknown,
  };
}

/** 初月の行軍消費量の増分（携行量の差ではない）。 */
export function marchSupplyDelta(
  cfg: ConfigValues,
  regions: Record<string, Region>,
  originId: string,
  targetId: string,
  troops: number,
): number {
  const pct = crossingSupplyPercent(cfg, regions, originId, targetId);
  return noNegZero(safeInt(marchSupplyNeed(cfg, troops, pct) - marchSupplyNeed(cfg, troops, 100)));
}

/** 定着までの占領維持費の増分（徴収回数 = max(1, CONSOLIDATION_MONTHS - 1)）。 */
export function holdSupplyDelta(
  cfg: ConfigValues,
  regions: Record<string, Region>,
  originId: string,
  targetId: string,
  troops: number,
): number {
  const holdPct = routeHoldPercent(cfg, regions, originId, targetId);
  const baseMonthly = Math.max(1, floorDiv(troops * cfg.SUPPLY_PER_100_TROOPS, 100));
  const holdMonthly = holdPct === 100 ? baseMonthly : floorDiv(baseMonthly * holdPct, 100);
  const months = Math.max(1, safeInt(cfg.CONSOLIDATION_MONTHS - 1));
  return noNegZero(safeInt(safeInt(holdMonthly - baseMonthly) * months));
}

/** 費用の項 cost = -floor(burden * W_cost / 100)。 */
export function targetCostTerm(
  state: State,
  cfg: ConfigValues,
  attacker: string,
  originId: string,
  targetId: string,
  troops: number,
): { cost: number; march: number; hold: number; burden: number } {
  if (cfg.TARGET_COST_WEIGHT === 0) {
    return { cost: 0, march: 0, hold: 0, burden: 0 };
  }
  const march = marchSupplyDelta(cfg, state.regions, originId, targetId, troops);
  const hold = holdSupplyDelta(cfg, state.regions, originId, targetId, troops);
  const avail = Math.max(1, safeInt(req(state.regions, originId).supply_stock + req(state.factions, attacker).treasury_supply));
  const burden = floorDiv(safeInt(safeInt(march + hold) * 100), avail);
  const raw = 0 - floorDiv(safeInt(burden * cfg.TARGET_COST_WEIGHT), 100);
  return { cost: noNegZero(raw), march, hold, burden };
}

/** §11-50 守備比から見積もる損耗の負の寄与（basis: model）。 */
export function attritionCost(effVisible: number, attack: number, weight: number): number {
  if (weight === 0) return 0;
  const lossRatio = floorDiv(safeInt(effVisible * 100), Math.max(1, safeInt(effVisible + attack)));
  return noNegZero(-floorDiv(safeInt(lossRatio * weight), 100));
}
