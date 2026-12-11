/** 4軸合格ゲート（DESIGN.md §11-3）。軸ごとに独立に数値を出し、単一の命名率で合否を決めない。 */
import { canonicalStateHash, type IncidentConfig, type State } from '../incident/index.ts';
import { compareStr, compareTuple, deepEqual, pyJson, req } from '../incident/pycompat.ts';
import { buildRegistry, defaultRegistry, Namer, type PatternRegistry } from '../naming/index.ts';
import { evaluateClassification, type Label } from '../naming/metrics.ts';
import { mean } from './pyformat.ts';
import {
  checkpointScores, checkReferenceFacts, FINAL_RATES, finalStateAlignment, scoringState, seriesAlignment, validateReference,
  type CounterfactualSpec, type Reference,
} from './referenceFacts.ts';
import { namingRates, runWithNaming, UNVERIFIED_SCOPE, type IntegrationResult, type RunOptions } from './runner.ts';
import { defaultTraceTargets, exactPatternIds, traceReport, type TraceTargets } from './trace.ts';
import { anonymizedWorld, restoreIds, restoreMonths, stripDisplay, timeShiftedWorld } from './transforms.ts';

const CATEGORIES = ['positive', 'near_negative', 'partial', 'missing_data'];

type Rec = Record<string, any>;
export type Runs = Map<number, IntegrationResult[]>;

/** 評価ケースの読込検査。by_month のキーは整数だけを受け付ける。入力は変更しない。 */
export function parseNamingEvalCases(data: unknown): Rec[] {
  const cases = structuredClone(req(data as { cases: Rec[] }, 'cases'));
  for (const c of cases) {
    if (!CATEGORIES.includes(c.category)) throw new Error(`${c.id}: unknown category ${c.category}`);
    for (const name of ['pre_state_snapshots', 'post_state_snapshots']) {
      const snapshots = c.world_ref[name] || {};
      if (!('by_month' in snapshots)) continue;
      snapshots.by_month = Object.fromEntries(Object.entries(snapshots.by_month).map(([key, value]) => {
        if (!/^\s*[+-]?\d+\s*$/.test(key)) {
          throw new Error(`${c.id}.${name}: by_month key must be an integer, got '${key}'`);
        }
        return [Number(key), value];
      }));
    }
  }
  return cases;
}

/** 追加の評価ケースを足す。id の重複はエラー。入力は変更しない。 */
export function mergeEvalCases(base: unknown, extra: unknown): { cases: Rec[] } {
  const cases = [...req(base as { cases: Rec[] }, 'cases'), ...req(extra as { cases: Rec[] }, 'cases')];
  const ids = cases.map((c) => c.id);
  const duplicate = ids.find((id, i) => ids.indexOf(id) !== i);
  if (duplicate !== undefined) throw new Error(`duplicate eval case id: ${duplicate}`);
  return { cases };
}

function classification(cases: Rec[], registry: PatternRegistry) {
  const labels: Label[] = [];
  const resolutionMismatches: string[] = [];
  for (const c of cases) {
    const used = c.registry_override?.length
      ? { ...registry, patterns: buildRegistry({ patterns: c.registry_override }).patterns }
      : registry;
    const report = new Namer(used).evaluate(structuredClone(c.incidents), structuredClone(c.world_ref));
    const actual = new Map(report.matches.map((m) => [JSON.stringify([m.pattern_id, m.primary_incident_id]), m]));
    for (const expected of c.expected) {
      const key = JSON.stringify([expected.pattern_id, expected.primary_incident_id]);
      const match = actual.get(key);
      actual.delete(key);
      const label = `${c.id}:${expected.pattern_id}:${expected.primary_incident_id}`;
      labels.push([label, expected.status, match ? match.status : 'non_match']);
      if (!match || match.resolution_state !== expected.resolution_state) resolutionMismatches.push(label);
    }
    // 期待にない照合は non_match であるべきもの
    const rest = [...actual.values()].sort((a, b) =>
      compareTuple([a.pattern_id, a.primary_incident_id], [b.pattern_id, b.primary_incident_id]));
    for (const m of rest) labels.push([`${c.id}:${m.pattern_id}:${m.primary_incident_id}`, 'non_match', m.status]);
  }
  const metrics = evaluateClassification(labels);
  return {
    case_count: cases.length,
    categories: Object.fromEntries(CATEGORIES.map((k) => [k, cases.filter((c) => c.category === k).length])),
    total: metrics.total,
    exact: metrics.exact,
    confusion: metrics.confusion,
    misclassified: metrics.misclassified.length,
    misclassified_cases: metrics.misclassified.map((row) => [...row]),
    resolution_mismatches: resolutionMismatches,
  };
}

function generation(
  runs: Runs, reference: Reference, registry: PatternRegistry, targets: TraceTargets, zero: IntegrationResult,
) {
  const patternIds = registry.patterns.map((p) => p.pattern_id);
  const byAmplitude: Record<string, Rec> = {};
  for (const [amplitude, results] of runs) {
    const ok = results.filter((r) => !r.abortedOnInvariantViolation);
    const entry: Rec = { runs: results.length, scored_runs: ok.length };
    if (ok.length) {
      const checked = ok.map((r) => checkReferenceFacts(r.chronicle, reference, (month) => r.timeline.getStateAtMonth(month)));
      const finals = ok.map((r) => finalStateAlignment(scoringState(r, reference), reference));
      const points = ok.map((r) => checkpointScores(r.chronicle, r.seriesStates, reference));
      const keys = [...new Set(points.flatMap((p) => Object.keys(p)))].sort(compareStr);
      Object.assign(entry, {
        reference_fact_rates: Object.fromEntries(reference.reference_facts.map((f) =>
          [f.id, mean(checked.map((c) => c[f.id]))])),
        series_alignment_score: mean(ok.map((r) => seriesAlignment(r.chronicle, r.seriesStates, reference))),
        checkpoint_rates: Object.fromEntries(keys.map((k) =>
          [k, mean(points.filter((p) => Object.hasOwn(p, k)).map((p) => p[k]))])),
        final_state_alignment_score: mean(finals.map((f) => f.score)),
        final_state_breakdown: Object.fromEntries(FINAL_RATES.map((k) =>
          [k, mean(finals.map((f) => f[k]).filter((v) => v !== null))])),
        naming: namingRates(ok, patternIds),
      });
    }
    byAmplitude[String(amplitude)] = entry;
  }

  const patterns = Object.fromEntries(exactPatternIds(registry, targets).map((pid) => {
    const diagnostic = Object.hasOwn(zero.diagnostics, pid) ? zero.diagnostics[pid] : null;
    return [pid, {
      passed: diagnostic?.best_status === 'exact' && diagnostic.best_resolution_state === 'accepted',
      best_status: diagnostic ? diagnostic.best_status : null,
      failed_predicates: diagnostic ? [...diagnostic.failed_predicates] : [],
      note: diagnostic ? diagnostic.note : '不変条件違反のため命名評価なし',
    }];
  }));
  const entries = Object.entries(patterns);
  const passed = entries.length > 0 && entries.every(([, p]) => p.passed);
  const reasons = entries.filter(([, p]) => !p.passed).map(([pid, p]) =>
    `${pid}: ${p.best_status ?? 'None'}（`
    + `${p.failed_predicates.map((d) => `${d.predicate_id}=${d.verdict}`).join(', ') || p.note}）`);
  return {
    by_amplitude: byAmplitude,
    amplitude_zero_exact_gate: {
      passed,
      reason: passed ? '振幅0で exact 対象の全パターンが exact'
        : entries.length ? `振幅0で exact に未達: ${reasons.join('; ')}` : 'exact 対象のパターンがない',
      patterns,
    },
    trace: traceReport(runs, zero, targets),
  };
}

interface Diff {
  path: string;
  baseline: unknown;
  intervened: unknown;
}

function diff(base: Rec, other: Rec, section: string, fields: string[]): Diff[] {
  const out: Diff[] = [];
  const keys = [...new Set([...Object.keys(base[section]), ...Object.keys(other[section])])].sort(compareStr);
  for (const key of keys) {
    for (const field of fields) {
      const a = base[section][key]?.[field] ?? null;
      const b = other[section][key]?.[field] ?? null;
      if (!deepEqual(a, b)) out.push({ path: `${section}.${key}.${field}`, baseline: a, intervened: b });
    }
  }
  return out;
}

const relations = (state: Rec): string[] => state.relations
  .map((r: Rec) => pyJson({ ...r, between: [...r.between].sort(compareStr) }))
  .sort(compareStr);

/** T02: 直後の実状態差と、数か月後の二次効果を別々に判定する。 */
function counterfactual(world: State, spec: CounterfactualSpec, config?: IncidentConfig) {
  if (spec.secondary_month <= spec.immediate_month) throw new Error('secondary_month must be after immediate_month');
  const options: RunOptions = {
    worldSeed: spec.seed, amplitude: spec.amplitude, config, enableNaming: false, end: spec.secondary_month,
    catchInvariantErrors: true,
  };
  const base = runWithNaming(world, options);
  const other = runWithNaming(world, { ...options, interventions: spec.interventions });
  if (base.abortedOnInvariantViolation || other.abortedOnInvariantViolation) {
    return {
      immediate_state_diff_ok: false, immediate_diffs: [] as Diff[], secondary_effect_ok: false,
      secondary_effect_categories: [] as string[], secondary_diffs: [] as Diff[], passed: false,
    };
  }
  let a: Rec = base.timeline.getStateAtMonth(spec.immediate_month);
  let b: Rec = other.timeline.getStateAtMonth(spec.immediate_month);
  const immediate = [
    ...diff(a, b, 'regions', ['garrison', 'mobilizable_troops', 'devastation', 'occupier', 'occupation_months']),
    ...diff(a, b, 'factions', ['treasury_supply', 'exhaustion']),
    ...diff(a, b, 'campaigns', ['troops_active']),
  ];
  a = base.timeline.getStateAtMonth(spec.secondary_month);
  b = other.timeline.getStateAtMonth(spec.secondary_month);
  const [ra, rb] = [relations(a), relations(b)];
  const categories: Record<string, Diff[]> = {
    control: diff(a, b, 'regions', ['controller', 'occupier']),
    mobilization: [
      ...diff(a, b, 'regions', ['mobilizable_troops']),
      ...diff(a, b, 'factions', ['maintainable_troops', 'treasury_supply', 'exhaustion']),
    ],
    succession: diff(a, b, 'factions', ['head', 'status', 'exists']),
    diplomacy: deepEqual(ra, rb) ? [] : [{ path: 'relations', baseline: ra, intervened: rb }],
  };
  const secondary = Object.values(categories).flat();
  return {
    immediate_state_diff_ok: immediate.length > 0,
    immediate_diffs: immediate,
    secondary_effect_ok: secondary.length > 0,
    secondary_effect_categories: Object.keys(categories).filter((k) => categories[k].length),
    secondary_diffs: secondary,
    passed: immediate.length > 0 && secondary.length > 0,
  };
}

const sameRun = (a: IntegrationResult, b: IntegrationResult): boolean =>
  deepEqual([a.stateHashes, a.chronicle, a.rngCounters], [b.stateHashes, b.chronicle, b.rngCounters]);

function eventRates(results: IntegrationResult[]) {
  const battles = results.flatMap((r) => r.chronicle.filter((i) => i.kind === 'battle'));
  const any = (kind: string) => mean(results.map((r) => r.chronicle.some((i) => i.kind === kind)))!;
  return {
    invasion_rate: any('invasion_launched'),
    attacker_win_rate: mean(battles.map((i) => i.outcome.battle_outcome === 'attacker_victory')) ?? 0,
    battle_death_rate: any('person_died'),
  };
}

/** T12: 振幅0は厳密一致、振幅>0 は乱数キーが ID と月を含むため分布差のみ。 */
function controls(world: State, seeds: number[], amplitudes: number[], runs: Runs, config?: IncidentConfig) {
  const { world: anonymous, maps } = anonymizedWorld(world);
  const { world: shifted } = timeShiftedWorld(world);
  const options: RunOptions = {
    worldSeed: seeds[0], amplitude: 0, config, enableNaming: false, catchInvariantErrors: true,
  };
  const base = runWithNaming(world, options);
  const anon = runWithNaming(anonymous, options);
  const moved = runWithNaming(shifted, options);
  const withoutMeta = (state: unknown) => {
    const { meta: _meta, ...rest } = state as Rec;
    return rest;
  };
  const expected = withoutMeta(stripDisplay(base.state));
  const restored = (state: State, restore: (s: unknown) => unknown) => withoutMeta(restore(stripDisplay(state)));
  const anonOk = !(base.abortedOnInvariantViolation || anon.abortedOnInvariantViolation)
    && deepEqual(restoreIds(anon.chronicle, maps), base.chronicle)
    && deepEqual(restored(anon.state, (s) => restoreIds(s, maps)), expected);
  const shiftOk = !(base.abortedOnInvariantViolation || moved.abortedOnInvariantViolation)
    && deepEqual(restoreMonths(moved.chronicle), base.chronicle)
    && deepEqual(restored(moved.state, (s) => restoreMonths(s)), expected);

  const differences: Record<string, number> = {};
  for (const amplitude of amplitudes.filter((a) => a > 0)) {
    const original = runs.get(amplitude)!.filter((r) => !r.abortedOnInvariantViolation);
    for (const [name, variant] of [['anonymous', anonymous], ['time_shift', shifted]] as const) {
      const others = seeds.map((s) => runWithNaming(variant, {
        worldSeed: s, amplitude, config, enableNaming: false, catchInvariantErrors: true,
      })).filter((r) => !r.abortedOnInvariantViolation);
      if (!original.length || !others.length) continue; // 比較できる run がない項目は出さない
      const left = eventRates(original);
      const right = eventRates(others);
      for (const key of Object.keys(left) as (keyof typeof left)[]) {
        const label = `${name}.${key}`;
        differences[label] = Math.max(differences[label] ?? 0, Math.abs(left[key] - right[key]));
      }
    }
  }
  return {
    anonymous_control_amp0_identical: anonOk,
    time_shift_amp0_identical: shiftOk,
    anonymous_control_amp_gt0_note: {
      note: '乱数キーが ID と月を含むため、振幅>0 の個別シード一致は対象外（参考: 発生率の最大絶対差）',
      max_abs_rate_differences: differences,
    },
  };
}

/** 意味を持たない順序（dict のキー、relations、neighbors、系譜の列）を逆にする。 */
function shuffled(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(shuffled);
  if (typeof value !== 'object' || value === null) return value;
  return Object.fromEntries(Object.entries(value).reverse().map(([key, v]) => {
    const item = shuffled(v);
    return [key, ['relations', 'neighbors', 'memberships', 'unions', 'schedule'].includes(key)
      ? [...(item as unknown[])].reverse() : item];
  }));
}

function determinism(
  world: State, registry: PatternRegistry, seeds: number[], amplitudes: number[], runs: Runs,
  config?: IncidentConfig,
) {
  let deterministic = true;
  let reproducible = true;
  let nonInterference = true;
  const renamed: PatternRegistry = {
    ...registry,
    patterns: registry.patterns.map((p) => ({ ...p, display_name: '別名', partial_display_template: '別名相当' })),
  };
  const empty: PatternRegistry = { patterns: [], dictionaries: registry.dictionaries, registry_version: 'empty' };
  for (const amplitude of amplitudes) {
    const base = runs.get(amplitude)![0];
    const options: RunOptions = { worldSeed: seeds[0], amplitude, config, catchInvariantErrors: true };
    for (const variant of [world, shuffled(world) as State]) {
      deterministic = sameRun(base, runWithNaming(variant, { ...options, registry })) && deterministic;
    }
    for (const extra of [{ enableNaming: false }, { registry: empty }, { registry: renamed }]) {
      nonInterference = sameRun(base, runWithNaming(world, { ...options, ...extra })) && nonInterference;
    }
  }
  // 振幅0はシードにも依らない
  const [first, ...others] = [seeds[0], seeds[0], seeds.at(-1)! + 1].map((s) => runWithNaming(world, {
    worldSeed: s, amplitude: 0, config, enableNaming: false, catchInvariantErrors: true,
  }));
  for (const other of others) {
    reproducible = sameRun(first, other)
      && canonicalStateHash(first.state) === canonicalStateHash(other.state) && reproducible;
  }
  return {
    determinism_ok: deterministic, amplitude_zero_reproducible: reproducible,
    t01_non_interference_ok: nonInterference,
  };
}

export function unverifiedReference(reference: Reference): string[] {
  return [
    ...reference.historical_series.filter((i) => !i.verified)
      .map((i) => `参照データ未検証（採点除外）: ${i.id}（${i.source_note}）`),
    ...(reference.meta.unverified_items ?? []),
  ];
}

export interface GateOptions {
  registry?: PatternRegistry;
  classificationCases?: Rec[];
  seeds?: number[];
  amplitudes?: number[];
  config?: IncidentConfig;
  traceTargets?: TraceTargets;
  /** 4軸の集計に使った run を、追加の集計へ渡す。 */
  onRuns?: (runs: Runs) => void;
}

export function evaluateFourAxes(world: State, reference: Reference, options: GateOptions = {}) {
  validateReference(reference);
  const {
    registry = defaultRegistry(), classificationCases = [], seeds = [...Array(20).keys()],
    amplitudes = [0, 10, 20, 40, 80], config, onRuns, traceTargets = defaultTraceTargets(),
  } = options;
  if (!seeds.length || !amplitudes.length) throw new Error('seeds and amplitudes must not be empty');
  const run = (worldSeed: number, amplitude: number) =>
    runWithNaming(world, { worldSeed, amplitude, config, registry, catchInvariantErrors: true });
  const runs: Runs = new Map();
  for (const a of amplitudes) runs.set(a, seeds.map((s) => run(s, a)));
  onRuns?.(runs);
  const zero = runs.get(0)?.[0] ?? run(seeds[0], 0);
  const violations = [...runs.values()].flatMap((results) => results.flatMap((r) => r.invariantViolations));
  return {
    seeds,
    amplitudes,
    generation: generation(runs, reference, registry, traceTargets, zero),
    classification: classification(classificationCases, registry),
    world: {
      invariant_violation_count: violations.length,
      invariant_violations: violations,
      counterfactual: counterfactual(world, reference.counterfactual_check, config),
      ...controls(world, seeds, amplitudes, runs, config),
    },
    determinism: determinism(world, registry, seeds, amplitudes, runs, config),
    unverified_scope: [...UNVERIFIED_SCOPE, ...unverifiedReference(reference)],
  };
}

export type GateReport = ReturnType<typeof evaluateFourAxes>;
