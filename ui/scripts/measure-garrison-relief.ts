// #280（DESIGN_11 §11-95）: 自領の間の守備の補強の測定。ui/ で実行する。第1引数は GARRISON_RELIEF_ENABLED。
// node scripts/run-ts.mjs scripts/measure-garrison-relief.ts 1            振幅0（全国版・桶狭間版・尾張 S-1）
// node scripts/run-ts.mjs scripts/measure-garrison-relief.ts 1 0 5        振幅20、シード 0〜4
import { worlds } from '../src/data/worlds.ts';
import { IncidentConfig, type ConfigValues, type Incident } from '../src/engine/incident/index.ts';
import { historyDeviations } from '../src/engine/integration/digest.ts';
import { runWithNaming } from '../src/engine/integration/runner.ts';
import { monthLabel } from '../src/engine/integration/text.ts';
import { assignTargets } from '../src/engine/integration/trace.ts';
import { national } from './measure-front-continuity.ts';
import { measureControls } from './measure-owari.ts';

const UNHISTORICAL_LAYER = 3;

function measure(overrides: Partial<ConfigValues>, amplitude: number, seed: number) {
  const relief: Record<string, number> = {};
  const { report, run, facts } = national(overrides, (engine) => {
    engine.ctx.resourceProbe = (e) => {
      if (e.kind !== 'garrison_relief') return;
      const key = `${engine.state.regions[e.rid].controller}:${e.from}>${e.rid}`;
      relief[key] = (relief[key] ?? 0) + e.amount;
    };
  }, amplitude, seed);
  const def = worlds().national_1560;
  const controls = run.chronicle.filter((i: Incident) => i.kind === 'control_changed');
  return {
    passed: report.summary.passed, required: report.summary.required,
    items: Object.entries(report.statuses).filter(([, s]) => s === '合格（発生）').map(([id]) => id),
    facts: `${Object.values(facts).filter(Boolean).length}/${Object.keys(facts).length}`,
    targets: `${report.targets}/${report.totalTargets}`,
    battles: report.battles,
    unhistorical: historyDeviations(run, def.reference, def.registry, def.traceTargets)
      .filter((d) => d.rank[0] === UNHISTORICAL_LAYER).length,
    controls: controls.length,
    omiNorth: controls.filter((i) => i.region_id === 'omi_north').length,
    others: controls.filter((i) => i.region_id !== 'omi_north')
      .map((i) => `${monthLabel(i.month_index)} ${i.region_id} ${i.roles.attacker}`),
    relief,
  };
}

export function main([enabled, from, to]: string[]) {
  const overrides = { GARRISON_RELIEF_ENABLED: Number(enabled) };
  if (from !== undefined) {
    for (let seed = Number(from); seed < Number(to); seed++) {
      const { passed, required, controls, omiNorth, battles } = measure(overrides, 20, seed);
      console.log(JSON.stringify({ enabled, seed, passed, required, controls, omiNorth, battles }));
    }
    return;
  }
  const def = worlds().okehazama_world;
  const okehazama = Object.values(assignTargets(runWithNaming(def.world, {
    registry: def.registry, worldSeed: 0, amplitude: 0, config: new IncidentConfig(overrides),
  }), def.traceTargets));
  const { checks } = measureControls(overrides);
  console.log(JSON.stringify({
    ...measure(overrides, 0, 0),
    okehazama: `${okehazama.filter((a) => a.passed).length}/${okehazama.length}`,
    owariFailed: Object.entries(checks).filter(([, ok]) => !ok).map(([id]) => id),
  }, null, 1));
}
