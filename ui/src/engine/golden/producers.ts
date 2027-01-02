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
import { REFERENCE } from '../integration/okehazamaReference.ts';
import { WORLD } from '../integration/world.ts';
import namingCases from '../naming/cases.json';
import { buildRegistry, defaultRegistry, Namer } from '../naming/index.ts';
import { sha256 } from '../sha256.ts';
import { GENEALOGY, genealogy, HASHES, run, RUNS, stage, STAGES, SWEEP } from './incidentRuns.ts';

/** キーをコードポイント順にした JSON。命名器の確度などの float も扱う。 */
export function canonicalJson(value: unknown): string {
  const dump = (v: unknown): string => {
    if (v === null) return 'null';
    const type = typeof v;
    if (type === 'boolean') return v ? 'true' : 'false';
    if (type === 'number') {
      if (!Number.isFinite(v)) throw new RangeError(`non-finite number: ${v}`);
      return String(v);
    }
    if (type === 'string') return JSON.stringify(v);
    if (Array.isArray(v)) {
      let out = '[';
      for (let i = 0; i < v.length; i++) {
        if (i > 0) out += ',';
        const el = v[i];
        const et = typeof el;
        out += el === undefined || et === 'function' || et === 'symbol' ? 'null' : dump(el);
      }
      return `${out}]`;
    }
    if (type === 'object') {
      const o = v as Record<string, unknown>;
      const keys = Object.keys(o).sort(compareStr);
      let out = '{';
      let first = true;
      for (let i = 0; i < keys.length; i++) {
        const k = keys[i];
        const val = o[k];
        const vt = typeof val;
        if (val === undefined || vt === 'function' || vt === 'symbol') continue;
        if (!first) out += ',';
        first = false;
        out += `${JSON.stringify(k)}:${dump(val)}`;
      }
      return `${out}}`;
    }
    throw new TypeError(`unsupported value type: ${type}`);
  };
  return dump(value);
}

export const digest = (value: unknown): string =>
  [...sha256(canonicalJson(value))].map((b) => b.toString(16).padStart(2, '0')).join('');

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
const SCENARIO_A = [stat('oda-nobunaga', 'leadership', 0)];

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
    interventions: [
      stat('oda-nobunaga', 'leadership', 30), stat('imagawa-ujizane', 'loyalty', 0), stat('imagawa-ujizane', 'ambition', 100),
    ],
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
