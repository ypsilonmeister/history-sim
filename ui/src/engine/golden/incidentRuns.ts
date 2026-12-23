/** fixtures.json の入力を発生器で実行する。golden テストと update-golden が同じ手順を使う。 */
import fixtures from '../incident/fixtures.json';
import {
  applyGenealogy, canonicalStateHash, IncidentConfig, IncidentEngine, IncidentValueError, InvariantViolationError,
  MissingKeyError,
  monthIndex, PurposeRNG, RNG_SALT, RULE_VERSION, validateInvariants,
  type AnyIntent, type ConfigValues, type GenealogyDoc, type Intervention, type State,
} from '../incident/index.ts';
import * as context from '../incident/context.ts';
import * as succession from '../incident/succession.ts';
import * as processes from '../incident/processes.ts';
import * as reconcile from '../incident/reconcile.ts';
import * as repertoire from '../incident/repertoire.ts';

export interface RunCase {
  name: string;
  group: string;
  sweep: boolean;
  seed: number;
  amplitude: number;
  end: number;
  config: Partial<ConfigValues>;
  interventions: Intervention[];
  state: State;
}

interface Op {
  op: string;
  person?: string;
  intents?: AnyIntent[];
  path?: [string, string, string];
  value?: unknown;
}

export type StageCase = Omit<RunCase, 'group' | 'sweep' | 'end'> & { month: number; rng: string | null; ops: Op[] };

export const RUNS = fixtures.runs as unknown as RunCase[];
export const STAGES = fixtures.stages as unknown as StageCase[];
export const GENEALOGY = fixtures.genealogy as unknown as { name: string; state: State; doc: GenealogyDoc }[];
export const HASHES = fixtures.hashes as unknown as { name: string; state: State }[];
export const SWEEP = RUNS.filter((c) => c.sweep).flatMap((c) => Array.from({ length: 20 }, (_, seed) => seed)
  .flatMap((seed) => [0, 100, 500, 1000].map((amplitude) => ({ ...c, seed, amplitude }))));

export function errorOf(error: unknown, month: number | null = null) {
  const kind = error instanceof IncidentValueError ? 'ValueError'
    : error instanceof InvariantViolationError ? 'InvariantViolationError'
      : error instanceof MissingKeyError ? 'KeyError' : null;
  if (kind === null) throw error;
  return { kind, month };
}

export const build = (c: Pick<RunCase, 'state' | 'seed' | 'amplitude' | 'interventions' | 'config'>) =>
  new IncidentEngine(structuredClone(c.state), {
    worldSeed: c.seed, amplitude: c.amplitude, interventions: c.interventions, config: new IncidentConfig(c.config),
  });

export const firstMonth = (engine: IncidentEngine): number => {
  const start = engine.state.period.start;
  return typeof start === 'number' ? start : monthIndex(start[0], start[1]);
};

export function stepThrough(engine: IncidentEngine, end: number) {
  const months: object[] = [];
  let idx = engine.currentMonth !== null ? engine.currentMonth + 1 : firstMonth(engine);
  for (; idx <= end; idx++) {
    try {
      engine.stepMonth(idx);
    } catch (error) {
      return { months, error: errorOf(error, idx) };
    }
    months.push({ month: idx, state: structuredClone(engine.state), hash: canonicalStateHash(engine.state) });
  }
  return { months, error: null };
}

export function run(c: RunCase): any {
  let engine: IncidentEngine;
  try {
    engine = build(c);
  } catch (error) {
    return { months: [], error: errorOf(error) };
  }
  return {
    ...stepThrough(engine, c.end),
    chronicle: engine.chronicle,
    decision_log: engine.decisionLog,
    rng_counters: engine.rngCounters,
    next_incident_seq: engine.ctx.next_incident_seq,
    snapshot: engine.toSnapshot(),
  };
}

/** 戦闘の振れを0、指揮官の死亡判定を必ず成立させる。 */
const fixedRng = (): context.Rng => ({
  counters: {},
  roll(purpose, scopeId) {
    const value = purpose === 'battle' ? 500 : 0;
    return [value, { purpose, scope_id: scopeId, seq: 0, value }];
  },
});

function applyOp(engine: IncidentEngine, op: Op): void {
  const ctx = engine.ctx;
  const ops: Record<string, () => void> = {
    economy: () => processes.advanceEconomyAndSupply(ctx),
    interventions: () => processes.applyInterventions(ctx, engine.interventions),
    kill: () => succession.killPerson(ctx, op.person!, null, 'intervention'),
    deaths: () => succession.resolveDeathsAndSuccession(ctx),
    births: () => processes.resolveBirthsAndRegencies(ctx),
    launch: () => processes.resolveConflictsAndLaunch(ctx, op.intents!),
    fight: () => processes.resolveCampaignsAndBattles(ctx),
    infiltration_upkeep: () => repertoire.advanceInfiltrationUpkeep(ctx),
    reconcile_infiltrations: () => reconcile.reconcileInfiltrations(ctx),
    patch: () => {
      const [section, key, field] = op.path!;
      (engine.state as any)[section][key][field] = op.value;
    },
    validate: () => validateInvariants(engine.state),
  };
  ops[op.op]();
}

export function stage(c: StageCase): any {
  const engine = build(c);
  engine.ctx.month_index = c.month;
  if (c.rng === 'fixed') engine.ctx.rng = fixedRng();
  const steps: object[] = [];
  let error = null;
  for (const op of c.ops) {
    try {
      applyOp(engine, op);
    } catch (caught) {
      error = errorOf(caught, c.month);
      break;
    }
    steps.push({
      state: structuredClone(engine.state),
      hash: canonicalStateHash(engine.state),
      incidents: engine.chronicle.length,
    });
  }
  return {
    steps, error, chronicle: engine.chronicle, rng_counters: engine.rngCounters,
    next_incident_seq: engine.ctx.next_incident_seq,
  };
}

export function genealogy(c: (typeof GENEALOGY)[number], input = structuredClone(c.state)) {
  try {
    return { state: applyGenealogy(input, c.doc), error: null };
  } catch (error) {
    return { state: null, error: errorOf(error) };
  }
}

/**
 * fixtures.json のうちエンジンから導く行（版・乱数見本・ブラウザ用の最終ハッシュ）を作り直した全文。
 * 入力（runs など）の行は触らない。
 */
export function refreshFixtures(text: string): string {
  const sources = new Map<number, PurposeRNG>();
  const samples = fixtures.rng_samples.map(({ seed, purpose, scope_id }) => {
    if (!sources.has(seed)) sources.set(seed, new PurposeRNG(seed));
    const [value, trace] = sources.get(seed)!.roll(purpose, scope_id);
    return { seed, purpose, scope_id, seq: trace.seq, key: `${RNG_SALT}:${seed}:${purpose}:${scope_id}:${trace.seq}`, value };
  });
  const spec = RUNS.find((c) => c.name === fixtures.browser.case)!;
  const engine = build(spec);
  engine.run();
  const browser = { case: spec.name, final_hash: canonicalStateHash(engine.state) };
  const replace = (source: string, pattern: RegExp, value: string) => {
    if (!pattern.test(source)) throw new Error(`fixtures.json: line not found: ${pattern}`);
    return source.replace(pattern, () => value);
  };
  let out = replace(text, /^"rule_version":.*$/m, `"rule_version":${JSON.stringify(RULE_VERSION)},`);
  out = replace(out, /^"rng_salt":.*$/m, `"rng_salt":${JSON.stringify(RNG_SALT)},`);
  out = replace(out, /^"rng_samples":\[\n[\s\S]*?\n\],$/m,
    `"rng_samples":[\n${samples.map((s) => JSON.stringify(s)).join(',\n')}\n],`);
  return replace(out, /^"browser":.*$/m, `"browser":${JSON.stringify(browser)},`);
}
