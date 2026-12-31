/** 決定論的パラメーターフィッティング（DESIGN.md §10・§11-5・§11-12）。AI も外部ライブラリも使わない。 */
import { canonicalStateHash, IncidentConfig, type State } from '../incident/index.ts';
import { compareStr } from '../incident/pycompat.ts';
import { defaultRegistry, type PatternRegistry } from '../naming/index.ts';
import { unverifiedReference } from './gates.ts';
import { floatRepr, pySum, signed4 } from './pyformat.ts';
import { FINAL_RATES, finalStateAlignment, scoringState, seriesAlignment, validateReference, type Reference } from './referenceFacts.ts';
import { namingRates, runWithNaming, UNVERIFIED_SCOPE, type IntegrationResult } from './runner.ts';
import { defaultTraceTargets, exactPatternIds, type TraceTargets } from './trace.ts';

export type Params = Record<string, number>;
export type SearchSpace = Record<string, number[]>;

export const DEFAULT_SEARCH_SPACE: SearchSpace = {
  INVASION_THRESHOLD: [100, 120, 140],
  BASE_LOSS_PERMILLE: [200, 250, 300],
  COMMANDER_DEATH_RISK: [650, 700, 750],
  BATTLE_DECISIVE_RATIO_PERCENT: [105, 110, 120],
};
// 誰にでも同じ形で効く汎用パラメータだけを許す（§11-12）
export const ALLOWED_PARAMETERS: readonly string[] = [
  ...Object.keys(DEFAULT_SEARCH_SPACE),
  'LEADER_WEIGHT_AMBITION', 'LEADER_WEIGHT_LEADERSHIP', 'LEADER_WEIGHT_INTELLECT',
  // 指揮の掌握限度（#51）。誰にでも同じ式で効く
  'COMMAND_TROOPS_PER_LEADERSHIP', 'COMMAND_EXCESS_PERCENT', 'COMMAND_DEFENDER_PERCENT',
];
export const DEFAULT_WEIGHTS = { series: 0.4, state: 0.4, diversity: 0.2, naming: 0 };
export type Weights = typeof DEFAULT_WEIGHTS;
const MIN_PATTERNS_FOR_NAMING_OBJECTIVE = 3;
export const METRICS = [
  'score', 'series_alignment_score', 'final_state_alignment_score', 'branch_diversity_score', 'naming_rate_score',
] as const;
type Metric = (typeof METRICS)[number];
const EPSILON = 1e-12;

export type Evaluation = Record<Metric, number | null> & {
  disqualified: boolean;
  disqualification_reason: string | null;
  invariant_violation_count: number;
  final_state_breakdown?: Record<string, number | null>;
  naming?: ReturnType<typeof namingRates>;
  contributions?: Record<string, number>;
  by_amplitude?: Record<string, Record<string, number | null>>;
};

function validateSpace(space: SearchSpace): void {
  for (const [name, values] of Object.entries(space)) {
    if (!ALLOWED_PARAMETERS.includes(name)) throw new Error(`not a general parameter: ${name}`);
    if (!values.length || values.some((v) => !Number.isSafeInteger(v) || v < 0)) {
      throw new Error(`${name}: candidates must be non-negative integers`);
    }
  }
}

function signature(result: IntegrationResult): string {
  const battles = result.chronicle.filter((i) => i.kind === 'battle').map((i) =>
    [i.month_index, i.region_id, i.roles.attacker, i.roles.defender, i.outcome.battle_outcome ?? null]);
  const successions = result.chronicle.filter((i) => i.kind === 'succession' || i.kind === 'faction_extinct')
    .map((i) => [i.month_index, i.roles.faction, i.roles.successor ?? null]);
  return JSON.stringify([battles, successions]);
}

function branchDiversity(results: IntegrationResult[]): number {
  const n = results.length;
  const unique = new Set(results.map((r) => canonicalStateHash(r.state))).size / n;
  let entropy = 0;
  if (n > 1) {
    const counts = new Map<string, number>();
    for (const result of results) {
      const key = signature(result);
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    entropy = -pySum([...counts.values()].map((c) => (c / n) * Math.log(c / n))) / Math.log(n);
  }
  return 0.5 * unique + 0.5 * Math.max(0, entropy);
}

const average = (values: number[]) => pySum(values) / values.length;

function evaluator(
  world: State, reference: Reference, registry: PatternRegistry, patternIds: string[], amplitudes: number[],
  weights: Weights,
) {
  const cache = new Map<string, Evaluation>();
  const evaluate = (config: IncidentConfig, seeds: number[]): Evaluation => {
    const byAmplitude = new Map<number, IntegrationResult[]>();
    let violations = 0;
    for (const amplitude of amplitudes) {
      const results: IntegrationResult[] = [];
      for (const worldSeed of seeds) {
        const result = runWithNaming(world, {
          worldSeed, amplitude, config, registry, catchInvariantErrors: true,
        });
        violations += result.invariantViolations.length;
        if (!result.abortedOnInvariantViolation) results.push(result);
      }
      byAmplitude.set(amplitude, results);
    }
    if (violations) {
      return {
        disqualified: true, disqualification_reason: 'invariant_violation', invariant_violation_count: violations,
        ...(Object.fromEntries(METRICS.map((m) => [m, null])) as Record<Metric, null>),
      };
    }

    const runs = [...byAmplitude.values()].flat();
    const alignment = (r: IntegrationResult) => seriesAlignment(r.chronicle, r.seriesStates, reference);
    const finals = runs.map((r) => finalStateAlignment(scoringState(r, reference), reference));
    const diversity = [...byAmplitude].filter(([a]) => a > 0).map(([, rs]) => branchDiversity(rs));
    const naming = namingRates(runs, patternIds);
    const values: Weights = {
      series: average(runs.map(alignment)),
      state: average(finals.map((f) => f.score)),
      diversity: diversity.length ? average(diversity) : 0,
      naming: naming.naming_rate_score,
    };
    const contributions = Object.fromEntries(Object.entries(values)
      .map(([k, v]) => [k, weights[k as keyof Weights] * v]));
    const breakdown = Object.fromEntries(FINAL_RATES.map((name) => {
      const items = finals.map((f) => f[name]).filter((v) => v !== null);
      return [name, items.length ? average(items) : null];
    }));
    const curve = Object.fromEntries([...byAmplitude].map(([amplitude, results]) => [String(amplitude), {
      ...namingRates(results, patternIds),
      series_alignment_score: average(results.map(alignment)),
      final_state_alignment_score: average(results.map((r) => finalStateAlignment(scoringState(r, reference), reference).score)),
      branch_diversity_score: amplitude > 0 ? branchDiversity(results) : null,
    }]));
    return {
      disqualified: false,
      disqualification_reason: null,
      invariant_violation_count: 0,
      score: pySum(Object.values(contributions)),
      series_alignment_score: values.series,
      final_state_alignment_score: values.state,
      final_state_breakdown: breakdown,
      branch_diversity_score: values.diversity,
      naming_rate_score: values.naming,
      naming,
      contributions,
      by_amplitude: curve,
    };
  };
  return (params: Params, seeds: number[]): Evaluation => {
    const config = new IncidentConfig(params);
    const key = JSON.stringify([ALLOWED_PARAMETERS.map((n) => (config as unknown as Params)[n]), seeds]);
    let found = cache.get(key);
    if (!found) cache.set(key, (found = evaluate(config, seeds)));
    return found;
  };
}

const better = (candidate: Evaluation, current: Evaluation): boolean =>
  !candidate.disqualified && (current.disqualified || candidate.score! > current.score! + EPSILON);

const delta = (a: number | null, b: number | null) => (a === null || b === null ? null : a - b);

function search(
  evaluate: ReturnType<typeof evaluator>, space: SearchSpace, baseline: Params, train: number[],
  mode: string, maxRounds: number,
) {
  const history: { params: Params; score: number | null; disqualified: boolean; disqualification_reason: string | null }[] = [];
  const score = (params: Params) => {
    const result = evaluate(params, train);
    history.push({
      params: { ...params }, score: result.score, disqualified: result.disqualified,
      disqualification_reason: result.disqualification_reason,
    });
    return result;
  };
  if (mode === 'grid') {
    let combos: Params[] = [{}];
    for (const [name, values] of Object.entries(space)) {
      combos = combos.flatMap((c) => values.map((v) => ({ ...c, [name]: v })));
    }
    let best = combos[0];
    let bestResult = score(best);
    for (const params of combos.slice(1)) {
      const result = score(params);
      if (better(result, bestResult)) [best, bestResult] = [params, result];
    }
    return { best, bestResult, history, rounds: 1 };
  }

  let best: Params = Object.fromEntries(Object.entries(space)
    .map(([n, values]) => [n, values.includes(baseline[n]) ? baseline[n] : values[0]]));
  let bestResult = score(best);
  let rounds = 0;
  for (let round = 1; round <= maxRounds; round++) {
    rounds = round;
    let updated = false;
    for (const [name, values] of Object.entries(space)) {
      for (const value of values) {
        if (value === best[name]) continue;
        const params = { ...best, [name]: value };
        const result = score(params);
        if (better(result, bestResult)) [best, bestResult, updated] = [params, result, true];
      }
    }
    if (!updated) break;
  }
  return { best, bestResult, history, rounds };
}

export interface SensitivityRow {
  value: number;
  disqualified: boolean;
  delta: Record<Metric, number | null>;
}

function interpret(
  sensitivity: Record<string, SensitivityRow[]>, best: Params, baseline: Params,
  bestResult: Evaluation, baseResult: Evaluation,
): string[] {
  let largest: { size: number; name: string; value: number; metric: string; d: number } | null = null;
  const inert: string[] = [];
  const unknown: string[] = [];
  for (const [name, rows] of Object.entries(sensitivity)) {
    const known = rows.flatMap((row) => Object.entries(row.delta)
      .filter((e): e is [string, number] => e[1] !== null)
      .map(([metric, d]) => ({ size: Math.abs(d), d, value: row.value, metric })));
    if (rows.some((row) => row.disqualified)) unknown.push(name);
    else if (known.every((item) => item.size <= EPSILON)) inert.push(name);
    for (const item of known) {
      if (item.size > EPSILON && (largest === null || item.size > largest.size)) largest = { ...item, name };
    }
  }
  const lines: string[] = [];
  if (largest) {
    const { name, value, metric, d } = largest;
    lines.push(`影響が最も大きかったのは ${name}: ${best[name]} を ${value} にすると ${metric} が ${signed4(d)} 動いた。`);
    for (const [param, rows] of Object.entries(sensitivity)) {
      const moved = new Map<string, [number, number]>();
      for (const row of rows) {
        for (const [m, x] of Object.entries(row.delta)) {
          if (x !== null && Math.abs(x) > Math.abs(moved.get(m)?.[0] ?? 0) + EPSILON) moved.set(m, [x, row.value]);
        }
      }
      if (moved.size) {
        lines.push(`${param} が動かした指標: `
          + `${[...moved].map(([m, [x, v]]) => `${m} ${signed4(x)}（値 ${v}）`).join(', ')}。`);
      }
    }
  } else lines.push('1変数の変更で動いた指標はなかった。');
  lines.push(`どの指標にも効かなかったパラメータ（全候補で Δ=0）: ${inert.length ? inert.join(', ') : 'なし'}。`);
  if (unknown.length) lines.push(`失格（不変条件違反）の候補を含むパラメータ: ${unknown.join(', ')}。`);
  if (bestResult.disqualified) lines.push('適格な候補がなく、推奨できるパラメータはない。');
  else if (!baseResult.disqualified && bestResult.score! <= baseResult.score! + EPSILON) {
    const tie = Object.keys(best).every((n) => best[n] === baseline[n]) ? '' : '（選ばれた候補は同点）';
    lines.push(`探索した全候補の中でベースラインが最高（または同点）であった${tie}。`);
  } else {
    const changed = Object.entries(best).filter(([n, v]) => v !== baseline[n])
      .map(([n, v]) => `${n}: ${baseline[n]}→${v}`).join(', ');
    lines.push(`ベースラインから ${changed} に変えた候補が train で最高だった。`);
  }
  return lines;
}

export interface FitOptions {
  registry?: PatternRegistry;
  searchSpace?: SearchSpace | null;
  trainSeeds?: number[];
  evalSeeds?: number[];
  amplitudes?: number[];
  mode?: string;
  weights?: Partial<Weights>;
  maxRounds?: number;
  traceTargets?: TraceTargets;
}

export function fitParameters(world: State, reference: Reference, options: FitOptions = {}) {
  validateReference(reference);
  const {
    registry = defaultRegistry(), searchSpace, trainSeeds: train = [...Array(12).keys()],
    evalSeeds: heldOut = [...Array(12).keys()].map((i) => 100 + i), amplitudes = [0, 10, 20, 40, 80],
    mode = 'coordinate', weights: given = {}, maxRounds = 5, traceTargets = defaultTraceTargets(),
  } = options;
  const space: SearchSpace = Object.fromEntries(Object.entries(
    searchSpace && Object.keys(searchSpace).length ? searchSpace : DEFAULT_SEARCH_SPACE,
  ).map(([n, v]) => [n, [...v]]));
  validateSpace(space);
  if (!train.length || !heldOut.length || !amplitudes.length) {
    throw new Error('train_seeds, eval_seeds and amplitudes must not be empty');
  }
  if (train.some((s) => heldOut.includes(s))) throw new Error('train_seeds and eval_seeds must not overlap');
  if (mode !== 'coordinate' && mode !== 'grid') throw new Error(`unknown mode: ${mode}`);
  const unknown = Object.keys(given).filter((k) => !Object.hasOwn(DEFAULT_WEIGHTS, k)).sort(compareStr);
  if (unknown.length) throw new Error(`unknown weights: ${unknown.join(', ')}`);
  const weights: Weights = { ...DEFAULT_WEIGHTS, ...given };
  if (Object.values(weights).some((w) => !Number.isFinite(w) || w < 0)) {
    throw new Error('weights must be finite and non-negative');
  }

  const warnings: string[] = [];
  // 命名率は exact 対象だけで数える。出来事ごとのトレースは目的関数に入れない（§11-12）
  const patternIds = exactPatternIds(registry, traceTargets);
  if (weights.naming > 0 && patternIds.length < MIN_PATTERNS_FOR_NAMING_OBJECTIVE) {
    warnings.push(
      `w_naming=${floatRepr(weights.naming)} だが命名率の対象パターンは ${patternIds.length} 件。命名率の最適化は`
      + '単一の出来事への直接報酬に近く、§11-12（保守側）と緊張する。採否は ゆうや の判断事項。');
  }

  const evaluate = evaluator(world, reference, registry, patternIds, [...new Set(amplitudes)], weights);
  const defaults = new IncidentConfig() as unknown as Params;
  const baseline: Params = Object.fromEntries(Object.keys(space).map((n) => [n, defaults[n]]));
  const { best, bestResult: bestTrain, history, rounds } = search(evaluate, space, baseline, train, mode, maxRounds);
  const baseTrain = evaluate(baseline, train);

  const sensitivity: Record<string, SensitivityRow[]> = Object.fromEntries(Object.entries(space)
    .map(([name, values]) => [name, values.map((value) => {
      const result = evaluate({ ...best, [name]: value }, train);
      return {
        value, disqualified: result.disqualified,
        delta: Object.fromEntries(METRICS.map((m) => [m, delta(result[m], bestTrain[m])])) as
          Record<Metric, number | null>,
      };
    })]));

  const bestEval = evaluate(best, heldOut);
  return {
    mode,
    rounds,
    weights,
    search_space: space,
    amplitudes,
    train_seeds: train,
    eval_seeds: heldOut,
    baseline: { params: baseline, train: baseTrain, eval: evaluate(baseline, heldOut) },
    best: { params: best, train: bestTrain, eval: bestEval },
    overfit_gap: delta(bestTrain.score, bestEval.score),
    history,
    sensitivity,
    interpretation: interpret(sensitivity, best, baseline, bestTrain, baseTrain),
    warnings,
    unverified_scope: [
      ...UNVERIFIED_SCOPE, ...unverifiedReference(reference),
      'train/eval は同一初期世界内のシード分割のみで、単一 fixture 世界への過適合は検出できない',
      ...warnings,
    ],
  };
}

export type FitReport = ReturnType<typeof fitParameters>;
