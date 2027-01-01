/** #477: read-only audit of geographical representation and timing. Run from ui:
 * node scripts/run-ts.mjs scripts/measure-geography-time.ts
 */
import { isDeepStrictEqual } from 'node:util';
import { worlds } from '../src/data/worlds.ts';
import { IncidentConfig, RULE_VERSION, validateInvariants, type State } from '../src/engine/incident/index.ts';
import { crossingOf, crossingSupplyPercent, routeOf, routeClosed, snowClosed, rearEasePercent } from '../src/engine/incident/terrain.ts';
import { monthLabel } from '../src/engine/integration/text.ts';
import { evaluate, exchangeResources } from '../src/engine/integration/projection.ts';
import { initial, owariRunner } from '../src/integration/owariRun.ts';
import type { EconomyProbeEvent } from '../src/engine/incident/probes.ts';
import { scoreNationalPoint, type Overrides } from './sweep-params.ts';

function count<T extends string | number>(xs: T[]) {
  const out: Record<string, number> = {};
  for (const x of xs) out[String(x)] = (out[String(x)] ?? 0) + 1;
  return out;
}

export function geographyAudit(world: State) {
  validateInvariants(world);
  const regions = world.regions;
  const off = new IncidentConfig(), on = new IncidentConfig({ ROUTE_PASSAGE_ENABLED: 1, SNOW_CLOSURE_ENABLED: 1 });
  const edges = Object.keys(regions).sort().flatMap(a => regions[a].neighbors.filter(b => a < b).sort().map(b => ({
    a, b, explicit: regions[a].crossings?.[b] !== undefined,
    obstacle: crossingOf(regions, a, b), grade: routeOf(regions, a, b),
    winter: regions[a].snow_edges?.includes(b) === true,
    supplyDefault: crossingSupplyPercent(off, regions, a, b),
    supplyRouteOn: crossingSupplyPercent(on, regions, a, b),
    rearEase: rearEasePercent(off, regions, a, b),
    closedRouteOn: routeClosed(on, regions, a, b),
    closedSnowMonths: Array.from({length:12}, (_, i) => i + 1).filter(m => snowClosed(on, regions, a, b, 1560 * 12 + m)),
  })));
  return {
    regions: Object.keys(regions).length, edges: edges.length,
    fields: count(edges.map(e => !e.explicit ? 'missing' : e.grade === 'unknown' ? 'obstacle_only' : 'graded')),
    grades: count(edges.map(e => e.grade)), obstacles: count(edges.map(e => e.obstacle)),
    winterEdges: edges.filter(e => e.winter).map(e => [e.a, e.b, e.closedSnowMonths]),
    focus: edges.filter(e => ['sagami','kazusa'].includes(e.a) || ['sagami','kazusa'].includes(e.b)),
  };
}

/** A 12-bin abstract month, NOT historical durations. Delay is an interval,
 * so a month-only observation cannot identify delivery's month in general. */
export function monthBoundary(delay: number) {
  if (!Number.isSafeInteger(delay) || delay < 0) throw new Error('invalid artificial delay');
  const arrivals = Array.from({length:12}, (_, phase) => Math.floor((phase + delay) / 12));
  return count(arrivals);
}

type Upkeep = Extract<EconomyProbeEvent, { kind: 'upkeep' }>;
function point(overrides: Overrides) {
  const supply: Upkeep[] = [];
  const snow: string[] = [];
  const { run, rows, facts, assignments, summary, def } = scoreNationalPoint(overrides, engine => {
    engine.ctx.economyProbe = e => { if (e.kind === 'upkeep') supply.push(e); };
    engine.ctx.snowClosureProbe = (kind, month, faction, origin, target) => {
      snow.push([kind, monthLabel(month), faction, origin, target].join(':'));
    };
  });
  const launches = run.chronicle.filter(e => e.kind === 'invasion_launched');
  const battles = new Map<string, number>();
  for (const e of run.chronicle) if (e.kind === 'battle' && e.campaign_id && !battles.has(e.campaign_id))
    battles.set(e.campaign_id, e.month_index);
  const focusLaunch = launches.filter(e => [e.pre_state_ref.origin, e.region_id].sort().join('/') === 'kazusa/sagami');
  const focusSupply = supply.filter(e => [e.origin,e.target].sort().join('/') === 'kazusa/sagami');
  const both = Object.entries(run.seriesStates).filter(([m]) => {
    const state = run.timeline.getStateAtMonth(Number(m));
    return ['kazusa','sagami'].every(id => Object.values(state.campaigns).some(c => c.target === id && c.phase === 'besieging'));
  }).map(([m]) => monthLabel(Number(m)));
  const routes = def.world.regions;
  const owari = owariRunner(overrides);
  const base = owari(), control = owari(initial,0,0);
  const evalBase = evaluate(base.state,base.events), evalControl = evaluate(control.state,control.events);
  const swapped = owari(exchangeResources(initial));
  const checks = {...evalBase.checks, C1: evalBase.kiyosu != null && (evalControl.kiyosu ?? Infinity) > evalBase.kiyosu,
    C2: evaluate(swapped.state,swapped.events).projected.controller === 'oda_yamato' &&
      evalBase.projected.controller === 'oda' && base.events.some(i=>i.kind==='house_absorbed' && i.roles.attacker==='oda' && i.roles.defender==='oda_yamato') &&
      !swapped.events.some(i=>i.kind==='house_absorbed' && i.roles.attacker==='oda' && i.roles.defender==='oda_yamato')};
  const chosenRoutes = run.decisionLog.flatMap(m=>m.factions.filter(f=>f.reason==='invade' && f.origin && f.target)
    .map(f=>routeOf(routes,f.origin!,f.target!)));
  return {
    score: summary, spine: rows.filter(r=>r.status==='合格（発生）').map(r=>r.id),
    required: rows.filter(r=>r.required && r.status==='合格（発生）').map(r=>r.id),
    trace: Object.keys(assignments).filter(k=>assignments[k].passed).sort(),
    facts: Object.keys(facts).filter(k=>facts[k]).sort(),
    owari: checks, chosenRoutes, launches: launches.length,
    launchToFirstBattle: count(launches.map(e=>e.campaign_id && battles.has(e.campaign_id) ? battles.get(e.campaign_id)! - e.month_index : 'no_battle')),
    focusLaunches: focusLaunch.map(e=>({month:monthLabel(e.month_index), origin:e.pre_state_ref.origin, target:e.region_id,
      firstBattle:e.campaign_id && battles.has(e.campaign_id) ? monthLabel(battles.get(e.campaign_id)!) : null})),
    focusSupply: Object.fromEntries(['kazusa','sagami'].map(o=>[o, {
      count:focusSupply.filter(e=>e.origin===o).length,
      fromOrigin:focusSupply.filter(e=>e.origin===o).reduce((s,e)=>s+e.fromOrigin,0),
      fromTreasury:focusSupply.filter(e=>e.origin===o).reduce((s,e)=>s+e.fromTreasury,0),
    }])),
    simultaneousSiegeMonthEnds: both, snowEvents: count(snow.map(x=>x.split(':')[0])),
    series: run.seriesStates, chronicle: run.chronicle,
  };
}

export function main() {
  const conditions: Record<string, Overrides> = {
    default: {}, route: { ROUTE_PASSAGE_ENABLED: 1 }, snow: {SNOW_CLOSURE_ENABLED:1},
    both: {ROUTE_PASSAGE_ENABLED:1,SNOW_CLOSURE_ENABLED:1},
    'old-14-input-only': {BATTLE_DECISIVE_RATIO_PERCENT:105, BASE_LOSS_PERMILLE:201, INVASION_THRESHOLD:120},
  };
  const baseline = point(conditions.default);
  const result = Object.entries(conditions).map(([name,overrides])=>{
    const p = name==='default' ? baseline : point(overrides);
    const {series,chronicle,chosenRoutes,...rest}=p;
    const ctrlDiff=Object.entries(series).reduce((sum,[m,s])=>sum+Object.entries(s.regions)
      .filter(([r,reg])=>reg.controller!==baseline.series[Number(m)]?.regions[r]?.controller).length,0);
    const lost=(xs:string[],ys:string[])=>xs.filter(x=>!ys.includes(x));
    return {name,overrides,...rest,chosenRoutes:count(chosenRoutes),ctrlDiff,
      sameChronicle:isDeepStrictEqual(chronicle,baseline.chronicle),
      sameEventSequence:isDeepStrictEqual(chronicle.map(e=>[e.month_index,e.kind,e.campaign_id,e.region_id,e.roles]),baseline.chronicle.map(e=>[e.month_index,e.kind,e.campaign_id,e.region_id,e.roles])),
      lostSpine:lost(baseline.spine,p.spine),lostRequired:lost(baseline.required,p.required),
      lostTrace:lost(baseline.trace,p.trace),lostFacts:lost(baseline.facts,p.facts)};
  });
  console.log(JSON.stringify({rule:RULE_VERSION, geography:geographyAudit(worlds().national_1560.world),
    abstractBoundary:[0,1,3,6,12].map(delay=>({delay,arrivalMonthCounts:monthBoundary(delay)})),conditions:result},null,2));
}
