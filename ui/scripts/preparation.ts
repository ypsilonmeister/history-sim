/** #440 手動実験。月初の判断が終わってから、通常の侵攻命令だけを保留・増強する。 */
import assert from 'node:assert/strict';
import type { ConfigValues, InvasionIntent, State } from '../src/engine/incident/index.ts';
import { concentrationShares, rearLevy } from '../src/engine/incident/processes.ts';
import { launchSupply } from '../src/engine/incident/schedule.ts';
import { besiegedRegions, invasionDecisionMaker, isFriendly } from '../src/engine/incident/state.ts';
import { crossingSupplyPercent, edgeClosed, routeTroops } from '../src/engine/incident/terrain.ts';
import type { Fight } from './retryHistory.ts';

export const modes = ['base', 'wait', 'men', 'supply', 'joint', 'peace', 'jointPeace'] as const;
export type Mode = typeof modes[number];
export type Plan = {
  actor: string; origin: string; region: string; donor: string; start: number; previous: Fight;
  quota: number; ready: number; stock: number; men: number; cargo: number; cost: number;
  months: { month: number; ready: number; stock: number; available: number }[];
  readyAt?: number; end?: number; reason?: string;
};

function sources(s: State, c: ConfigValues, month: number, actor: string, origin: string, region: string,
  commander: string, troops: number) {
  assert.equal(c.CONCENTRATION, 0);
  const maker = invasionDecisionMaker(s, actor);
  const own = (id: string) => {
    const holder = s.regions[id].resource_holder;
    return holder?.kind !== 'person' || holder.person === maker;
  };
  if (!own(origin)) return [];
  const rear = c.REAR_LEVY_ENABLED
    ? rearLevy(s, c, actor, origin, region, commander, troops, month) : [];
  const cap = s.persons[commander].stats.leadership * c.COMMAND_TROOPS_PER_LEADERSHIP;
  const space = routeTroops(c, s.regions, origin, region, cap) - troops
    - rear.reduce((n, r) => n + r.mobilizable + r.garrison, 0);
  if (space <= 0) return [];
  const siege = besiegedRegions(s);
  return [...s.regions[origin].neighbors].sort().flatMap(donor => {
    const r = s.regions[donor];
    if (r.controller !== actor || r.occupier || siege.has(donor) || !own(donor)
      || rear.some(x => x.rid === donor) || edgeClosed(c, s.regions, donor, origin, month)) return [];
    const share = concentrationShares(s, c, actor, donor, month)[0][1];
    const quota = Math.min(space, routeTroops(c, s.regions, donor, origin, share));
    return quota > 0 ? [{ donor, quota }] : [];
  }).sort((a, b) => b.quota - a.quota);
}

export function startPlan(s: State, c: ConfigValues, start: number, i: InvasionIntent, previous: Fight): Plan | null {
  const { attacker_id: actor, origin_region: origin, target_region: region } = i;
  const source = sources(s, c, start, actor, origin, region, i.commander_id, i.troops_requested)[0];
  if (!source || isFriendly(s, actor, previous.defender)) return null;
  return { actor, origin, region, start, previous, ...source, ready: 0, stock: 0, men: 0, cargo: 0, cost: 0, months: [] };
}

// 継続中だけ命令を保留する。中止後の判断は通常どおり。
export function advance(p: Plan, mode: Mode, s: State, c: ConfigValues, month: number,
  attacked: Set<string>, i?: InvasionIntent) {
  const { actor, origin, donor, region, previous } = p;
  const from = s.regions[donor], to = s.regions[origin], target = s.regions[region];
  function finish(reason: string) {
    p.end = month;
    p.reason = reason;
    return false;
  }
  if (mode === 'base' || mode === 'peace') return finish('immediate');
  if (target.controller !== previous.defender || target.occupier || from.controller !== actor || from.occupier
    || to.controller !== actor || to.occupier) return finish('control');
  if (month > p.start && (attacked.has(origin) || attacked.has(donor))) return finish('attacked');
  if (isFriendly(s, actor, previous.defender)) return finish('peace');
  if (i && (i.origin_region !== origin || i.target_region !== region)) return finish('redirect');
  if (edgeClosed(c, s.regions, origin, region, month) || edgeClosed(c, s.regions, donor, origin, month)) return finish('closed');
  const commander = i?.commander_id ?? invasionDecisionMaker(s, actor);
  if (!commander) return finish('command');
  const base = i?.troops_requested ?? routeTroops(c, s.regions, origin, region,
    concentrationShares(s, c, actor, origin, month)[0][1]);
  const source = sources(s, c, month, actor, origin, region, commander, base).find(x => x.donor === donor);
  if (!source) return finish('capacity');
  const quota = Math.min(p.quota, source.quota);
  const crossing = crossingSupplyPercent(c, s.regions, origin, region);
  const need = (n: number) => launchSupply(c, Number.MAX_SAFE_INTEGER, n, crossing);
  const soldiers = mode !== 'wait' && mode !== 'supply';
  const supplies = mode !== 'wait' && mode !== 'men';
  if (i && p.ready >= quota) {
    p.men = soldiers ? quota : 0;
    p.cargo = supplies ? Math.min(from.supply_stock, p.stock, need(base + quota) - need(base)) : 0;
    const sum = () => [from.mobilizable_troops + to.mobilizable_troops, from.supply_stock + to.supply_stock];
    const before = sum();
    from.mobilizable_troops -= p.men;
    to.mobilizable_troops += p.men;
    from.supply_stock -= p.cargo;
    to.supply_stock += p.cargo;
    assert.deepEqual(sum(), before);
    assert(from.mobilizable_troops >= 0 && from.supply_stock >= 0);
    i.troops_requested += p.men;
    i.supply_requested = launchSupply(c, to.supply_stock, i.troops_requested, crossing);
    p.readyAt ??= month;
    return finish('sent');
  }
  p.ready = Math.min(quota, p.ready + c.MAX_MONTHLY_RECRUIT);
  const cost = soldiers ? Math.ceil(p.ready / c.TROOPS_PER_SUPPLY_UPKEEP) : 0;
  if (cost > from.supply_stock) return finish('upkeep');
  from.supply_stock -= cost;
  p.cost += cost;
  p.stock = Math.min(from.supply_stock, need(base + p.ready) - need(base));
  p.months.push({ month, ready: p.ready, stock: p.stock, available: from.mobilizable_troops });
  if (p.ready >= quota) p.readyAt ??= month + 1;
  return true;
}
