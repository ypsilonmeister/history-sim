/** 発生器を回し、結果の写しを命名器へ渡す読み取り専用の接続（engine/integration/runner.py の移植）。 */
import {
  canonicalStateHash, IncidentConfig, IncidentEngine, InvariantViolationError, loyaltyOf, monthIndex,
  type DecisionLogEntry, type EngineOptions, type Incident, type Intervention, type State, type When,
} from '../incident/index.ts';
import { compareTuple } from '../incident/pycompat.ts';
import { Namer, type HistoryPattern, type NamingReport, type PatternMatch, type PatternRegistry } from '../naming/index.ts';
import { KeyframeTimeline } from './keyframe.ts';

export const UNVERIFIED_SCOPE = [
  '初期資源・能力値は人工の仮値（史実の推定値ではない）',
  '原史料の直接照合は未実施',
];

const RESOLUTION_RANK = { accepted: 0, contested: 1, deferred: 2, superseded: 3, not_applicable: 4 };
const STATUS_RANK = { exact: 0, partial: 1, indeterminate: 2, non_match: 3 };

export interface FailedPredicate {
  predicate_id: string;
  category: string;
  verdict: string;
  expected: unknown;
  observed: unknown;
  detail: string;
  missing_fields: string[];
}

export interface PatternDiagnostic {
  pattern_id: string;
  best_status: string | null;
  best_resolution_state: string | null;
  best_match_id: string | null;
  primary_incident_id: string | null;
  candidate_count: number;
  failed_predicates: FailedPredicate[];
  note: string;
}

/** 参照系列の照合に使う項目だけを抜いた月末状態（全スナップショットは持たない）。 */
export interface SeriesState {
  regions: Record<string, { controller: string | null }>;
  factions: Record<string, { head: string | null }>;
  /** loyalty は当主に対する月末の忠誠（忠誠の時系列）。 */
  persons: Record<string, { alive: boolean; loyalty?: number }>;
}

export interface IntegrationResult {
  state: State;
  chronicle: Incident[];
  decisionLog: DecisionLogEntry[];
  stateHashes: string[];
  rngCounters: Record<string, number>;
  namingReport: NamingReport | null;
  diagnostics: Record<string, PatternDiagnostic>;
  invariantViolations: { seed: number; amplitude: number; month: number; error: string }[];
  abortedOnInvariantViolation: boolean;
  unverifiedScope: string[];
  seriesStates: Record<number, SeriesState>;
  timeline: KeyframeTimeline;
  /** 実行した最初と最後の月番号。 */
  first: number;
  last: number;
}

export interface RunOptions {
  worldSeed?: number;
  amplitude?: number;
  interventions?: Intervention[];
  config?: IncidentConfig;
  registry?: PatternRegistry | null;
  enableNaming?: boolean;
  start?: When;
  end?: When;
  catchInvariantErrors?: boolean;
  /** 任意の月次ドライバー。stepMonth は core の月次処理と追加処理をともに完了する。 */
  createDriver?: (initialState: State, options: EngineOptions) => { core: IncidentEngine; stepMonth(idx: number): void };
  /** 計測用。判断を変更する実験では月末状態を毎月保存する。 */
  configureEngine?: (engine: IncidentEngine) => void;
  captureEveryMonth?: boolean;
  captureStateHashes?: boolean;
}

export const toIndex = (when: When): number => (typeof when === 'number' ? when : monthIndex(when[0], when[1]));

function bestKey(m: PatternMatch): (number | string)[] {
  const satisfied = m.evidence.filter((r) => r.verdict === 'satisfied');
  return [RESOLUTION_RANK[m.resolution_state], STATUS_RANK[m.status],
    -satisfied.filter((r) => r.partial_core).length, -m.match_confidence, -satisfied.length,
    m.primary_incident_id, m.match_id];
}

/** 時期窓が複数あるパターンでは、partial_core の広い窓を代表にする。 */
export function coreTimeWindow(pattern?: HistoryPattern): [number, number] | null {
  const windows = (pattern?.predicates ?? []).filter((p) => p.category === 'time_window');
  const chosen = windows.find((p) => p.partial_core) ?? windows[0];
  return chosen ? [chosen.params.start_month_index, chosen.params.end_month_index] : null;
}

/** パターンの時期窓にある意思決定の要約。窓が無ければ全期間。 */
function decisionSummary(log: DecisionLogEntry[], pattern?: HistoryPattern): string {
  const window = coreTimeWindow(pattern);
  const parts: string[] = [];
  for (const entry of log) {
    const month = entry.month_index;
    if (window && !(window[0] <= month && month <= window[1])) continue;
    const factions = entry.factions.map((item) => {
      const extra = (['target', 'score'] as const).filter((k) => item[k] !== undefined).map((k) => `${k}=${item[k]}`);
      return `${item.faction}:${item.reason}${extra.length ? `(${extra.join(', ')})` : ''}`;
    });
    parts.push(`month ${month}: ${factions.join('; ')}`);
  }
  return parts.length ? parts.join(' / ') : '対象の月窓に意思決定の記録なし';
}

/** 最も近い候補を決定論的に選び、満たされなかった述語を返す。 */
export function explainPatternMatches(
  report: NamingReport, patternId: string, log: DecisionLogEntry[], pattern?: HistoryPattern,
): PatternDiagnostic {
  const matches = report.matches.filter((m) => m.pattern_id === patternId);
  if (!matches.length) {
    return {
      pattern_id: patternId, best_status: null, best_resolution_state: null, best_match_id: null,
      primary_incident_id: null, candidate_count: 0, failed_predicates: [],
      note: `候補なし。${decisionSummary(log, pattern)}`,
    };
  }
  const best = matches.reduce((a, b) => (compareTuple(bestKey(b), bestKey(a)) < 0 ? b : a));
  return {
    pattern_id: patternId,
    best_status: best.status,
    best_resolution_state: best.resolution_state,
    best_match_id: best.match_id,
    primary_incident_id: best.primary_incident_id,
    candidate_count: matches.length,
    failed_predicates: best.evidence.filter((r) => r.verdict !== 'satisfied').map((r) => ({
      predicate_id: r.predicate_id, category: r.category, verdict: r.verdict, expected: r.expected,
      observed: r.observed, detail: r.detail, missing_fields: [...r.missing_fields],
    })),
    note: matches.every((m) => m.status === 'non_match') ? `全候補が non_match。${decisionSummary(log, pattern)}` : '',
  };
}

const seriesState = (state: State): SeriesState => ({
  regions: Object.fromEntries(Object.entries(state.regions).map(([k, r]) => [k, { controller: r.controller }])),
  factions: Object.fromEntries(Object.entries(state.factions).map(([k, f]) => [k, { head: f.head }])),
  persons: Object.fromEntries(Object.entries(state.persons).map(([k, p]) => [k, { alive: p.alive, loyalty: loyaltyOf(p) }])),
});

const personAliveSnapshot = (persons: State['persons']): Record<string, { alive: boolean }> => {
  const out: Record<string, { alive: boolean }> = {};
  for (const pid of Object.keys(persons)) out[pid] = { alive: persons[pid].alive };
  return out;
};

const relationKindSnapshot = (relations: State['relations']) =>
  relations.map((r) => ({ between: [...r.between], kind: r.kind }));

/** 月ごとに分けて進める実行。全期間を終えた結果は runWithNaming と同じ。 */
export interface RunSteps {
  first: number;
  last: number;
  /** 計算を終えた最後の月。まだなら first - 1。 */
  through(): number;
  /** 1か月進める。進める月が残っていなければ何もせず false。 */
  step(): boolean;
  /**
   * 途中経過。state はエンジンの生きた状態、年代記は呼んだ時点の写し。診断は空。
   * naming を立てると、計算済みの月までを観測期間として命名する（後の月で判定が変わることがある）。
   */
  partial(options?: { naming?: boolean }): IntegrationResult;
  /** 残りを進め、命名して返す。 */
  finish(): IntegrationResult;
}

export function runWithNaming(initialState: State, options: RunOptions = {}): IntegrationResult {
  return startRun(initialState, options).finish();
}

export function startRun(initialState: State, options: RunOptions = {}): RunSteps {
  const {
    worldSeed = 0, amplitude = 0, interventions, config, registry = null, enableNaming = true,
    catchInvariantErrors = false,
  } = options;
  const engineOptions = { worldSeed, amplitude, interventions, config };
  const driver = options.createDriver?.(initialState, engineOptions);
  const engine = driver?.core ?? new IncidentEngine(initialState, engineOptions);
  options.configureEngine?.(engine);
  const period = engine.state.period;
  const first = toIndex(options.start ?? period.start);
  const last = toIndex(options.end ?? period.end);

  const preByMonth: Record<number, unknown> = {};
  const postByMonth: Record<number, unknown> = {};
  const seriesStates: Record<number, SeriesState> = {};
  const stateHashes: string[] = [];
  const violations: IntegrationResult['invariantViolations'] = [];
  const timeline = new KeyframeTimeline(engine, first, last, options.captureEveryMonth || driver ? 1 : undefined);
  let next = first;
  const step = (): boolean => {
    if (next > last || violations.length) return false;
    const idx = next++;
    // 月ごとの写しは命名の照合だけが使う（predicates.ts が参照する項目のみ保存）。命名しない実行では取らない
    if (enableNaming) {
      const { persons, relations } = engine.state;
      preByMonth[idx] = { persons: personAliveSnapshot(persons), relations: relationKindSnapshot(relations) };
    }
    try {
      (driver ?? engine).stepMonth(idx);
    } catch (error) {
      if (!(error instanceof InvariantViolationError) || !catchInvariantErrors) throw error;
      violations.push({ seed: worldSeed, amplitude, month: idx, error: error.message });
      return false;
    }
    if (enableNaming) postByMonth[idx] = { persons: personAliveSnapshot(engine.state.persons) };
    seriesStates[idx] = seriesState(engine.state);
    if (options.captureStateHashes !== false) stateHashes.push(canonicalStateHash(engine.state));
    timeline.capture(engine);
    return true;
  };

  const result = (report: NamingReport | null, diagnostics: Record<string, PatternDiagnostic>): IntegrationResult => ({
    state: engine.state,
    chronicle: engine.chronicle,
    decisionLog: engine.decisionLog,
    stateHashes,
    rngCounters: { ...engine.rngCounters },
    namingReport: report,
    diagnostics,
    invariantViolations: violations,
    abortedOnInvariantViolation: violations.length > 0,
    unverifiedScope: [...UNVERIFIED_SCOPE],
    seriesStates,
    timeline,
    first,
    last,
  });

  const evaluateNaming = () => {
    // 月ごとの写しは命名の中だけで使い、結果には残さない
    const worldRef = {
      regions: structuredClone(engine.state.regions),
      persons: structuredClone(engine.state.persons),
      relations: structuredClone(engine.state.relations),
      pre_state_snapshots: { by_month: preByMonth },
      post_state_snapshots: { by_month: postByMonth },
      observation: {
        observed_through_month: engine.currentMonth, death_records_complete: true, succession_records_complete: true,
      },
    };
    const namer = new Namer(registry);
    return { report: namer.evaluate(structuredClone(engine.chronicle), worldRef), patterns: namer.registry.patterns };
  };

  const finish = (): IntegrationResult => {
    while (step());
    let report: NamingReport | null = null;
    const diagnostics: Record<string, PatternDiagnostic> = {};
    // 途中終了した年代記には解決途中の月が残るので、命名評価をしない
    if (enableNaming && !violations.length) {
      const named = evaluateNaming();
      report = named.report;
      for (const p of named.patterns) {
        diagnostics[p.pattern_id] = explainPatternMatches(report, p.pattern_id, engine.decisionLog, p);
      }
    }

    return result(report, diagnostics);
  };

  return {
    first,
    last,
    through: () => engine.currentMonth ?? first - 1,
    step,
    // 年代記は読み手が持ち続けるので写しを渡す（エンジンは同じ配列へ追記する）
    partial: ({ naming = false } = {}) => ({
      ...result(naming && enableNaming && engine.currentMonth !== null && !violations.length ? evaluateNaming().report : null, {}),
      chronicle: [...engine.chronicle],
    }),
    finish,
  };
}

/** run × pattern 単位の命名率。accepted のみを数え、contested は別に数える。 */
export function namingRates(results: IntegrationResult[], patternIds: string[]) {
  let exact = 0;
  let partial = 0;
  let contested = 0;
  for (const result of results) {
    for (const pid of patternIds) {
      const matches = result.namingReport!.matches.filter((m) => m.pattern_id === pid);
      const accepted = new Set(matches.filter((m) => m.resolution_state === 'accepted').map((m) => m.status));
      if (accepted.has('exact')) exact += 1;
      else if (accepted.has('partial')) partial += 1;
      if (matches.some((m) => m.resolution_state === 'contested')) contested += 1;
    }
  }
  const total = results.length * patternIds.length;
  const rate = (n: number) => (total ? n / total : 0);
  return {
    exact_rate: rate(exact), partial_rate: rate(partial), contested_rate: rate(contested),
    naming_rate_score: rate(exact + 0.5 * partial),
  };
}
