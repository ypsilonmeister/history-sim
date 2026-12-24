// #103（§11-84）: node scripts/run-ts.mjs scripts/measure-retainer-burden.ts <national|owari> <条件>
// 条件と面ごとに1プロセス。振幅0・シード0（尾張の C1 だけ振幅10/20/40×20シードを含む）。
import { isDeepStrictEqual } from 'node:util';
import { IncidentConfig, IncidentEngine, RULE_VERSION, type ConfigValues, type State } from '../src/engine/incident/index.ts';
import { retainerBurden } from '../src/engine/incident/reconcile.ts';
import { toIndex } from '../src/engine/integration/runner.ts';
import { monthLabel } from '../src/engine/integration/text.ts';
import { initial } from '../src/integration/owariRun.ts';
import { national } from './measure-front-continuity.ts';
import { measureControls } from './measure-owari.ts';

const burden = (percent: number): Partial<ConfigValues> =>
  ({ RETAINER_BURDEN_ENABLED: 1, RETAINER_BURDEN_UNATTESTED_PERCENT: percent });
const CONDITIONS: Record<string, Partial<ConfigValues>> = {
  current: {}, burden_25: burden(25), burden_50: burden(50), burden_75: burden(75), burden_100: burden(100),
};

/** 勢力ごとの負担（月末の状態で計算）と積算の最大。発動した月の値は abdication の outcome を見る。 */
function tracker(config: IncidentConfig) {
  const max: Record<string, { burden: number; load: number }> = {};
  const add = (state: State) => {
    for (const [fid, f] of Object.entries(state.factions)) {
      if (!f.exists || f.head === null || f.stub) continue;
      const row = max[fid] ??= { burden: 0, load: 0 };
      row.burden = Math.max(row.burden, retainerBurden(state, config, fid, f.head));
      row.load = Math.max(row.load, f.retainer_burden_progress?.load ?? 0);
    }
  };
  return { max, add };
}

const abdications = (events: IncidentEngine['chronicle']) => events.filter(i => i.kind === 'abdication').map(i => ({
  month: monthLabel(i.month_index), faction: i.roles.faction, predecessor: i.roles.predecessor,
  successor: i.roles.successor, trigger: i.outcome.trigger ?? 'precedent', load: i.outcome.load, burden: i.outcome.burden,
}));

function measureNational(overrides: Partial<ConfigValues>) {
  const { report, run, facts } = national(overrides);
  const track = tracker(new IncidentConfig(overrides));
  const omiNorth: { month: string; controller: string | null }[] = [];
  for (let m = run.first; m <= run.last; m++) {
    const state = run.timeline.getStateAtMonth(m);
    track.add(state);
    const controller = state.regions.omi_north.controller;
    if (omiNorth.at(-1)?.controller !== controller) omiNorth.push({ month: monthLabel(m), controller });
  }
  const end = run.timeline.getStateAtMonth(run.last);
  const azai = {
    head: end.factions.azai.head, deFactoLeader: end.factions.azai.de_facto_leader ?? null,
    hisamasaAlive: end.persons['azai-hisamasa'].alive,
    events: run.chronicle.filter(i => ['authority_transferred', 'person_died'].includes(i.kind)
      && Object.values(i.roles).some(v => typeof v === 'string' && v.startsWith('azai')))
      .map(i => ({ month: monthLabel(i.month_index), kind: i.kind, roles: i.roles })),
  };
  const referenceFacts = { passed: Object.values(facts).filter(Boolean).length, total: Object.keys(facts).length };
  return { ...report, referenceFacts, abdications: abdications(run.chronicle), max: track.max, azai, omiNorth };
}

function measureOwari(overrides: Partial<ConfigValues>) {
  const step = (options: Partial<ConfigValues>) => {
    const config = new IncidentConfig(options);
    const engine = new IncidentEngine(initial, { config });
    const track = tracker(config);
    const [start, end] = [initial.period.start, initial.period.end].map(toIndex);
    for (let m = start; m <= end; m++) {
      engine.run(m, m);
      track.add(engine.state);
    }
    return { engine, track };
  };
  const { engine, track } = step(overrides);
  const current = step({}).engine;
  return {
    ...measureControls(overrides),
    sameChronicleAsCurrent: isDeepStrictEqual(engine.chronicle, current.chronicle),
    abdications: abdications(engine.chronicle), max: track.max,
  };
}

export function main([face, condition]: string[]) {
  const overrides = CONDITIONS[condition];
  if (!overrides || (face !== 'national' && face !== 'owari')) {
    throw new Error(`usage: <national|owari> <${Object.keys(CONDITIONS).join('|')}>`);
  }
  const result = face === 'national' ? measureNational(overrides) : measureOwari(overrides);
  console.log(JSON.stringify({ ruleVersion: RULE_VERSION, face, condition, ...result }));
}
