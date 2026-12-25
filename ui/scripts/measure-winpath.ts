// #32（DESIGN_11 §11-90）: 後方からの合力と攻囲の測定。ui/ で実行する。
// node scripts/run-ts.mjs scripts/measure-winpath.ts national   （攻囲・合力・荒廃軽減の全8点、振幅0・シード0）
// node scripts/run-ts.mjs scripts/measure-winpath.ts owari      （同じ8点の尾張 S-1）
// node scripts/run-ts.mjs scripts/measure-winpath.ts spread [現行|S+J|S+J+R]（振幅20・シード0..19。省略は3点とも）
// node scripts/run-ts.mjs scripts/measure-winpath.ts sensitivity（S+J+R の SIEGE_MONTHS 1・3 と荒廃軽減 25・75）
// 合力の動かしやすさ（§11-98）は入れずに、§11-90 の形で測る。
import { worlds } from '../src/data/worlds.ts';
import type { ConfigValues, Incident, IncidentEngine } from '../src/engine/incident/index.ts';
import { historyDeviations } from '../src/engine/integration/digest.ts';
import { runPoint } from '../src/engine/integration/sensitivity.ts';
import { monthLabel } from '../src/engine/integration/text.ts';
import { national } from './measure-front-continuity.ts';
import { measureControls } from './measure-owari.ts';

const PASSED = '合格（発生）';
const SPREAD_AMPLITUDE = 20;
const SEEDS = Array.from({ length: 20 }, (_, i) => i);
/** historyDeviations の層3 = 史実にない大事件。 */
const UNHISTORICAL_LAYER = 3;

const NO_EASE = { plain: 100, hill: 100, mountain: 100, fort: 100, river: 100, pass: 100, mountain_road: 100, trail: 100 };

const point = (siege: number, rear: number, relief: number): Partial<ConfigValues> => ({
  ...(siege ? { SIEGE_MONTHS: siege } : {}),
  REAR_LEVY_ENABLED: rear, REAR_LEVY_EASE_PERCENT: NO_EASE, DEFENSE_RELIEF_ENABLED: 0,
  ...(relief ? { REPULSED_DEVASTATION_RELIEF_PERCENT: relief } : {}),
});

const POINTS: [string, Partial<ConfigValues>][] = [
  ['現行', point(0, 0, 0)], ['R', point(0, 0, 50)], ['J', point(0, 1, 0)], ['J+R', point(0, 1, 50)],
  ['S', point(2, 0, 0)], ['S+R', point(2, 0, 50)], ['S+J', point(2, 1, 0)], ['S+J+R', point(2, 1, 50)],
];

type Measured = ReturnType<typeof national>;

/** 支配の推移。 */
function holding({ run, observation }: Measured, region: string, holder: string) {
  let held = 0;
  let firstLoss: string | null = null;
  for (let m = run.first; m <= run.last; m++) {
    const now = observation.controller(region, m);
    if (now === holder) held++;
    else firstLoss ??= `${monthLabel(m)} ${now}`;
  }
  return { held, firstLoss, end: observation.controller(region, run.last) };
}

/** 織田の南近江への出兵が、どこで止まったか（項目07）。 */
function omiAttempts(chronicle: Incident[], powers: Map<string, { atkEff: number; defEff: number }>) {
  return chronicle.filter((i) => i.kind === 'invasion_launched' && i.region_id === 'omi_south' && i.roles.attacker === 'oda')
    .map((launch) => {
      const own = chronicle.filter((i) => i.campaign_id === launch.campaign_id);
      const battle = own.find((i) => i.kind === 'battle');
      const end = own.find((i) => i.kind === 'siege_surrendered' || i.kind === 'siege_lifted'
        || i.kind === 'supply_exhausted' || i.kind === 'control_changed');
      const power = battle && powers.get(battle.incident_id);
      const devastation = battle?.state_diffs.find((d) => d.path === 'regions.omi_south.devastation');
      return {
        month: monthLabel(launch.month_index), troops: launch.outcome.troops, rear: launch.outcome.rear_levy,
        battle: battle?.outcome.battle_outcome, objective: battle?.outcome.objective_outcome,
        power: power && `${power.atkEff}/${power.defEff}`, devastationBefore: devastation?.before,
        then: end && `${monthLabel(end.month_index)} ${end.kind}${end.outcome.reason ? `(${end.outcome.reason})` : ''}`,
        surrenderDevastation: end?.kind === 'siege_surrendered' ? end.pre_state_ref.devastation : undefined,
      };
    });
}

function measure(overrides: Partial<ConfigValues>, amplitude = 0, seed = 0) {
  const powers = new Map<string, { atkEff: number; defEff: number }>();
  let besiegedOriginLaunches = 0;
  const probe = (engine: IncidentEngine) => {
    engine.ctx.invasionProbe = (e) => {
      if (e.kind === 'battle_power') powers.set(e.record.incident_id, { atkEff: e.atkEff, defEff: e.defEff });
      if (e.kind === 'launch') {
        const origin = e.record.pre_state_ref.origin;
        if (Object.values(engine.state.campaigns).some((c) => c.phase === 'besieging' && c.target === origin)) {
          besiegedOriginLaunches++;
        }
      }
    };
  };
  const measured = national(overrides, probe, amplitude, seed);
  return { measured, powers, besiegedOriginLaunches };
}

function count<T>(items: T[], key: (item: T) => string) {
  const out: Record<string, number> = {};
  for (const item of items) out[key(item)] = (out[key(item)] ?? 0) + 1;
  return out;
}

function summarize(overrides: Partial<ConfigValues>) {
  const { measured, powers, besiegedOriginLaunches } = measure(overrides);
  const { report, run, facts } = measured;
  const def = worlds().national_1560;
  const statuses = Object.entries(report.statuses);
  const sieges = run.chronicle.filter((i) => i.kind === 'siege_surrendered' || i.kind === 'siege_lifted');
  return {
    spine: `${report.summary.passed}/${statuses.length}`, required: report.summary.required,
    passed: statuses.filter(([, s]) => s === PASSED).map(([id]) => id.slice(-2)),
    statuses: report.statuses,
    facts: `${Object.values(facts).filter(Boolean).length}/${Object.keys(facts).length}`,
    targets: `${report.targets}/${report.totalTargets}`,
    unhistorical: historyDeviations(run, def.reference, def.registry, def.traceTargets)
      .filter((d) => d.rank[0] === UNHISTORICAL_LAYER).length,
    battles: report.battles,
    occupations: run.chronicle.filter((i) => i.kind === 'battle' && i.outcome.objective_outcome === 'occupied').length,
    surrendered: sieges.filter((i) => i.kind === 'siege_surrendered')
      .map((i) => `${monthLabel(i.month_index)} ${i.roles.attacker}@${i.region_id}`),
    lifted: count(sieges.filter((i) => i.kind === 'siege_lifted'), (i) => `${i.roles.attacker}@${i.region_id}`),
    rearLaunches: run.chronicle.filter((i) => i.kind === 'invasion_launched' && i.outcome.rear_levy !== undefined).length,
    besiegedOriginLaunches,
    azaiNorth: holding(measured, 'omi_north', 'azai'),
    omiSouth: holding(measured, 'omi_south', 'rokkaku'),
    omiAttempts: omiAttempts(run.chronicle, powers),
  };
}

function owari(overrides: Partial<ConfigValues>) {
  const controls = measureControls(overrides);
  return { failed: Object.entries(controls.checks).filter(([, ok]) => !ok).map(([id]) => id), ...controls };
}

function spread(overrides: Partial<ConfigValues>) {
  const def = worlds().national_1560;
  const { start, end } = def.world.period as { start: [number, number]; end: [number, number] };
  const rows = SEEDS.map((seed) => {
    const { measured } = measure(overrides, SPREAD_AMPLITUDE, seed);
    const { report, run } = measured;
    return {
      seed, item07: report.statuses['spine-07'] === PASSED, item11: report.statuses['spine-11'] === PASSED,
      azaiHeld: holding(measured, 'omi_north', 'azai').held, spine: report.summary.passed,
      required: report.summary.required,
      odaSurrenders: run.chronicle.filter((i) => i.kind === 'siege_surrendered' && i.roles.attacker === 'oda').length,
      headDeaths: runPoint(def.world, overrides, start, end, seed, SPREAD_AMPLITUDE).headDeaths,
    };
  });
  const mean = (pick: (r: (typeof rows)[number]) => number) =>
    Number((rows.reduce((a, r) => a + pick(r), 0) / rows.length).toFixed(2));
  return {
    item07: rows.filter((r) => r.item07).length, item11: rows.filter((r) => r.item11).length,
    azaiHeld: mean((r) => r.azaiHeld), spine: mean((r) => r.spine), required: mean((r) => r.required),
    headDeaths: count(rows.flatMap((r) => r.headDeaths), (id) => id),
    headDeathTotal: rows.reduce((a, r) => a + r.headDeaths.length, 0),
    rows,
  };
}

export function main([face, only]: string[]) {
  const each = (points: [string, Partial<ConfigValues>][], f: (o: Partial<ConfigValues>) => unknown) =>
    points.map(([name, overrides]) => ({ name, overrides, result: f(overrides) }));
  const faces: Record<string, () => unknown> = {
    national: () => each(POINTS, summarize),
    owari: () => each(POINTS, owari),
    spread: () => each(POINTS.filter(([name]) => (only ? [only] : ['現行', 'S+J', 'S+J+R']).includes(name)), spread),
    sensitivity: () => each([
      ['SIEGE_MONTHS=1', point(1, 1, 50)], ['SIEGE_MONTHS=3', point(3, 1, 50)],
      ['荒廃軽減25', point(2, 1, 25)], ['荒廃軽減75', point(2, 1, 75)],
    ], (o) => ({ national: summarize(o), owariFailed: owari(o).failed })),
  };
  if (!faces[face]) throw new Error('usage: measure-winpath.ts <national|owari|spread|sensitivity>');
  console.log(JSON.stringify({ face, result: faces[face]() }, null, 1));
}
