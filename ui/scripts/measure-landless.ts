// §11-79（Issue #160）: node scripts/run-ts.mjs scripts/measure-landless.ts <条件> <national|owari>
import { isDeepStrictEqual } from 'node:util';
import { worlds } from '../src/data/worlds.ts';
import {
  IncidentConfig, IncidentEngine, monthIndex, RULE_VERSION, type ConfigValues, type Incident, type State,
} from '../src/engine/incident/index.ts';
import { KeyframeTimeline } from '../src/engine/integration/keyframe.ts';
import { monthLabel } from '../src/engine/integration/text.ts';
import { national } from './measure-front-continuity.ts';
import { measureControls } from './measure-owari.ts';

const A = { ALLIANCE_BREAK_ENABLED: 1 };
const B = { LANDLESS_LOYALTY_DECAY: 2 };
const C = (months: number) => ({ LANDLESS_DISPERSAL_MONTHS: months });
const CONDITIONS: Record<string, Partial<ConfigValues>> = {
  current: {},
  break: A,
  break_r50: { ...A, ALLIANCE_BREAK_RELUCTANCE_PERCENT: 50 },
  decay: B,
  disperse: C(36),
  landless: { ...B, ...C(36) },
  landless_24: { ...B, ...C(24) },
  landless_60: { ...B, ...C(60) },
  all: { ...A, ...B, ...C(36) },
};

/** 期間内で値が変わった月の列。 */
function changes(months: number[], read: (month: number) => string | null): string[] {
  const out: string[] = [];
  let previous: string | null | undefined;
  for (const m of months) {
    const value = read(m);
    if (value !== previous) out.push(`${monthLabel(m)} ${value ?? '-'}`);
    previous = value;
  }
  return out;
}

const brief = (i: Incident | undefined) => i && { month: monthLabel(i.month_index), kind: i.kind, roles: i.roles, region: i.region_id };

/** 計測フックなしで毎月進め、月末の状態と、6か月間隔のキーフレームからの復元を照合する。 */
function walk(overrides: Partial<ConfigValues>) {
  const { world } = worlds().national_1560;
  const engine = new IncidentEngine(world, { config: new IncidentConfig(overrides) });
  const [start, end] = [engine.state.period.start, engine.state.period.end]
    .map((w) => (typeof w === 'number' ? w : monthIndex(w[0], w[1])));
  const timeline = new KeyframeTimeline(engine, start, end);
  const months: number[] = [];
  const states = new Map<number, State>();
  for (let m = start; m <= end; m++) {
    engine.stepMonth(m);
    timeline.capture(engine);
    months.push(m);
    states.set(m, structuredClone(engine.state));
  }
  const landlessOf = (s: State) => Object.fromEntries(Object.entries(s.factions).map(([id, f]) => [id, f.landless ?? null]));
  const mismatched = months.filter((m) => !isDeepStrictEqual(landlessOf(timeline.getStateAtMonth(m)), landlessOf(states.get(m)!)));
  return { engine, months, states, mismatched };
}

function measureNational(overrides: Partial<ConfigValues>) {
  const { report, run, facts } = national(overrides, (engine) => {
    engine.ctx.invasionDecisionProbe = () => {};
    engine.ctx.decisionProbe = () => {};
  });
  const { engine, months, states, mismatched } = walk(overrides);
  const base = walk({}).engine.chronicle;
  const chronicle = engine.chronicle;
  const same = (a: Incident, b: Incident | undefined) => b !== undefined
    && isDeepStrictEqual([a.month_index, a.kind, a.roles, a.region_id, a.outcome], [b.month_index, b.kind, b.roles, b.region_id, b.outcome]);
  const at = chronicle.findIndex((incident, i) => !same(incident, base[i]));
  const lost = new Map<string, unknown>();
  for (const m of months) {
    for (const [id, f] of Object.entries(states.get(m)!.factions)) {
      const key = `${id}:${f.landless?.incident_id}`;
      if (f.landless && !lost.has(key)) lost.set(key, { faction: id, lost: monthLabel(m), region: f.landless.region });
    }
  }
  const final = engine.state;
  const holders = new Set(Object.values(final.regions).map((r) => r.controller));
  const relation = (x: string, y: string) => (m: number) =>
    states.get(m)!.relations.find((r) => r.between.includes(x) && r.between.includes(y))?.kind ?? null;
  return {
    ...report,
    referenceFacts: `${Object.values(facts).filter(Boolean).length}/${Object.keys(facts).length}`,
    occupations: chronicle.filter((i) => i.kind === 'control_changed').length,
    initialTargets: report.targets,
    probeConsistent: isDeepStrictEqual(run.chronicle, chronicle) && isDeepStrictEqual(run.state, final),
    keyframeMismatches: mismatched.map(monthLabel),
    firstDivergence: at < 0 ? null : { now: brief(chronicle[at]), current: brief(base[at]) },
    breaks: chronicle.filter((i) => i.kind === 'alliance_broken').map((i) =>
      ({ month: monthLabel(i.month_index), faction: i.roles.faction, pair: i.roles.factions, ...i.outcome })),
    kiyosu: changes(months, relation('oda', 'matsudaira')),
    takedaHojo: changes(months, relation('takeda', 'hojo')),
    landlessStarts: [...lost.values()],
    landlessDefections: chronicle.filter((i) => i.outcome.reason === 'landless').map((i) =>
      ({ month: monthLabel(i.month_index), person: i.roles.person, from: i.roles.faction, to: i.roles.target_faction })),
    dispersals: chronicle.filter((i) => i.kind === 'faction_dispersed').map((i) => ({
      month: monthLabel(i.month_index), faction: i.roles.faction, destination: i.outcome.destination,
      retainers: (i.outcome.retainers as string[]).length, released: (i.outcome.released as string[]).length,
    })),
    landlessAtEnd: Object.entries(final.factions)
      .filter(([id, f]) => f.exists && !f.stub && !f.nominal_house && !holders.has(id)).map(([id]) => id),
    surugaChanges: changes(months, (m) => states.get(m)!.regions.suruga.controller),
    omiNorthChanges: changes(months, (m) => states.get(m)!.regions.omi_north.controller),
  };
}

export function main([name, face]: string[]) {
  const overrides = CONDITIONS[name];
  if (!overrides || (face !== 'national' && face !== 'owari')) {
    throw new Error(`usage: measure-landless.ts <${Object.keys(CONDITIONS).join('|')}> <national|owari>`);
  }
  console.log(JSON.stringify({
    version: RULE_VERSION, condition: name, face, overrides,
    result: face === 'national' ? measureNational(overrides) : measureControls(overrides),
  }));
}
