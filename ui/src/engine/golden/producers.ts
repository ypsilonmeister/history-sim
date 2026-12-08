/**
 * golden の対象と出力。golden.json はケースごとの正規化 JSON の SHA-256 で、
 * 意味論を意図して変えたときだけ `npm run golden` で更新する。
 */
import evalCases from '@data/integration/naming_eval_cases.json';
import { canonicalStateHash, type Intervention } from '../incident/index.ts';
import { compareStr, pyJson } from '../incident/pycompat.ts';
import { parseNamingEvalCases } from '../integration/gates.ts';
import { checkpointScores, checkReferenceFacts } from '../integration/referenceFacts.ts';
import { runWithNaming } from '../integration/runner.ts';
import { REFERENCE, WORLD } from '../integration/world.ts';
import namingCases from '../naming/cases.json';
import { buildRegistry, defaultRegistry, Namer } from '../naming/index.ts';
import { sha256 } from '../sha256.ts';
import { DEFAULT_CONFIG, runSimulation } from '../timeline.ts';
import type { Effect, Intervention as ScriptedIntervention, WorldConfig } from '../types.ts';
import { GENEALOGY, genealogy, HASHES, run, RUNS, stage, STAGES, SWEEP } from './incidentRuns.ts';

/** キーをコードポイント順にした JSON。命名器の確度などの float も扱う。 */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(value, (_key, v) => {
    if (typeof v === 'number' && !Number.isFinite(v)) throw new RangeError(`non-finite number: ${v}`);
    if (typeof v !== 'object' || v === null || Array.isArray(v)) return v;
    return Object.fromEntries(Object.keys(v).sort(compareStr).map((k) => [k, v[k]]));
  });
}

export const digest = (value: unknown): string =>
  [...sha256(canonicalJson(value))].map((b) => b.toString(16).padStart(2, '0')).join('');

// ---------------------------------------------------------------- 台本型

const iv = (effect: Effect, monthPos = 0): ScriptedIntervention =>
  ({ id: `${monthPos}-${JSON.stringify(effect)}`, monthPos, tool: 'water', effect, label: effect.type });
const cfg = (patch: Partial<WorldConfig> = {}): WorldConfig => ({ ...DEFAULT_CONFIG, ...patch });

export const SCRIPTED: [string, WorldConfig][] = [
  ['無介入', cfg()],
  ['揺らぎ', cfg({ amplitude: 500, worldSeed: 7 })],
  ['能力値変更', cfg({ amplitude: 300, worldSeed: 2, statOverrides: { 'oda-nobunaga': { intellect: 60 } } })],
  ['代替発火', cfg({ interventions: [iv({ type: 'control', region: 'suruga', faction: 'matsudaira' })] })],
  ['剪定と種まき', cfg({
    interventions: [
      iv({ type: 'relation_remove', between: ['imagawa', 'oda'], kind: 'war' }),
      iv({ type: 'flag', flag: 'motoyasu_independent_base', value: true }, 7),
    ],
  })],
  ['rng_seed と引き戻し0', cfg({ rngSeed: 11, pullbackRate: 0 })],
  ['rng_seed 別系列', cfg({ rngSeed: 99, amplitude: 1000, worldSeed: 5 })],
  ['当主交代と人質', cfg({
    interventions: [
      iv({ type: 'succession', faction: 'oda', new_head: 'sakuma-morishige' }),
      iv({ type: 'relation_add', between: ['oda', 'matsudaira'], kind: 'peace' }, 3),
    ],
  })],
];

export function scriptedOutput(config: WorldConfig) {
  const result = runSimulation(config);
  return {
    chronicle: result.chronicle,
    months: result.months.map(({ state, taintedEntities, taintedQuantities }) =>
      ({ state, taintedEntities, taintedQuantities })),
  };
}

// ---------------------------------------------------------------- 命名器

export interface NamingCase {
  id: string;
  incidents: any[];
  world: any;
  registry: () => ReturnType<typeof buildRegistry> | null;
}

/** 分類評価ケースは data/ から読み、複製を持たない。 */
export const NAMING: NamingCase[] = [
  ...(namingCases as any[]).map((c) => ({
    id: c.id, incidents: c.incidents, world: c.world,
    registry: () => (c.registry ? buildRegistry(c.registry) : null),
  })),
  ...parseNamingEvalCases(evalCases).map((c) => ({
    id: `eval:${c.id}`, incidents: c.incidents, world: c.world_ref,
    // 差し替えは、辞書と版を正本のままにしてパターンだけを替える
    registry: () => (c.registry_override?.length
      ? { ...defaultRegistry(), patterns: buildRegistry({ patterns: c.registry_override }).patterns }
      : null),
  })),
];

// ---------------------------------------------------------------- 統合

const MAY = 18725;
const stat = (person_id: string, name: string, value: number): Intervention =>
  ({ month_index: MAY, kind: 'set_stat', person_id, stat: name, value });
const SCENARIO_A = [stat('oda-nobunaga', 'leadership', 30)];

export const INTEGRATION: { name: string; seed: number; amplitude: number; interventions: Intervention[] }[] = [
  { name: '無介入', seed: 0, amplitude: 0, interventions: [] },
  { name: '信長の統率を下げる', seed: 0, amplitude: 0, interventions: SCENARIO_A },
  { name: '義元の死亡', seed: 0, amplitude: 0, interventions: [{ month_index: MAY, kind: 'kill_person', person_id: 'imagawa-yoshimoto' }] },
  {
    name: '資源の手入れ', seed: 0, amplitude: 0, interventions: [
      { month_index: MAY, kind: 'set_resource', target_type: 'region', target_id: 'owari', field: 'garrison', value: 50 },
      { month_index: MAY + 3, kind: 'set_resource', target_type: 'faction', target_id: 'imagawa', field: 'exhaustion', value: 90 },
    ],
  },
  {
    // 信長の統率を下げて義元を生かすと、不満を持つ氏真が独立する
    name: '氏真の独立', seed: 0, amplitude: 0,
    interventions: [...SCENARIO_A, stat('imagawa-ujizane', 'loyalty', 0), stat('imagawa-ujizane', 'ambition', 100)],
  },
  {
    name: '同盟の手入れ', seed: 0, amplitude: 0, interventions: [
      { month_index: MAY, kind: 'set_relation', between: ['oda', 'imagawa'], relation: 'alliance' },
    ],
  },
  ...[1, 2, 3, 7].map((seed) => ({ name: `seed ${seed}`, seed, amplitude: 100, interventions: [] })),
];

export function integrationOutput(c: (typeof INTEGRATION)[number]) {
  const result = runWithNaming(WORLD, { worldSeed: c.seed, amplitude: c.amplitude, interventions: c.interventions });
  return {
    state_hashes: result.stateHashes,
    state: result.state,
    chronicle: result.chronicle,
    decision_log: result.decisionLog,
    rng_counters: result.rngCounters,
    report: result.namingReport,
    diagnostics: result.diagnostics,
    reference_facts: checkReferenceFacts(result.chronicle, REFERENCE),
    checkpoint_scores: checkpointScores(result.chronicle, result.seriesStates, REFERENCE),
  };
}

// ---------------------------------------------------------------- 一覧

const FORMATS = [true, false].flatMap((ensureAscii) => [false, true].map((compact) => ({ ensureAscii, compact })));

type Cases = [string, () => unknown][];

/** 群ごとの [ケース名, 出力を作る関数]。 */
export const GROUPS = {
  scripted: SCRIPTED.map(([name, c]): Cases[number] => [name, () => scriptedOutput(c)]),
  incident_runs: RUNS.map((c): Cases[number] => [c.name, () => run(c)]),
  incident_stages: STAGES.map((c): Cases[number] => [c.name, () => stage(c)]),
  incident_sweep: SWEEP.map((c): Cases[number] => [`${c.name} seed=${c.seed} amplitude=${c.amplitude}`, () => run(c)]),
  state_hashes: HASHES.map((c): Cases[number] => [c.name, () => canonicalStateHash(c.state)]),
  py_json: HASHES.map((c): Cases[number] => [c.name, () => FORMATS.map((f) => pyJson(c.state, f))]),
  genealogy: GENEALOGY.map((c): Cases[number] => [c.name, () => genealogy(c)]),
  naming: NAMING.map((c): Cases[number] =>
    [c.id, () => new Namer(c.registry()).evaluate(structuredClone(c.incidents), structuredClone(c.world))]),
  integration: INTEGRATION.map((c): Cases[number] => [c.name, () => integrationOutput(c)]),
};

export type GroupName = keyof typeof GROUPS;

export function groupDigests(group: GroupName): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [name, produce] of GROUPS[group]) {
    if (Object.hasOwn(out, name)) throw new Error(`duplicate golden case: ${group} / ${name}`);
    out[name] = digest(produce());
  }
  return out;
}
