/** Python 参照実装（engine/incident、無変更）との一致を、テストのたびに Python を実行して確かめる。 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import fixtures from './fixtures.json';
import { diffLabel, incidentTitle, KIND_LABELS } from '../integration/text';
import {
  applyGenealogy, canonicalStateHash, IncidentConfig, IncidentEngine, IncidentValueError, InvariantViolationError,
  MissingKeyError, monthIndex, PurposeRNG, RNG_SALT, RULE_VERSION, validateInvariants,
  type AnyIntent, type ConfigValues, type GenealogyDoc, type Intervention, type State,
} from './index';
import * as processes from './processes';
import * as repertoire from './repertoire';
import { compareStr, floorDiv, pyJson, safeInt } from './pycompat';

interface RunCase {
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

type StageCase = Omit<RunCase, 'group' | 'sweep' | 'end'> & { month: number; rng: string | null; ops: Op[] };

const RUNS = fixtures.runs as unknown as RunCase[];
const STAGES = fixtures.stages as unknown as StageCase[];
const GENEALOGY = fixtures.genealogy as unknown as { name: string; state: State; doc: GenealogyDoc }[];
const HASHES = fixtures.hashes as unknown as { name: string; state: State }[];

const script = (name: string) => fileURLToPath(new URL(`../../../scripts/${name}`, import.meta.url));

function oracle(requests: object[]): any[] {
  return JSON.parse(execFileSync('python3', [script('incident_oracle.py')], {
    input: JSON.stringify(requests), encoding: 'utf-8', maxBuffer: 512 * 1024 * 1024,
  }));
}

function errorOf(error: unknown, month: number | null = null) {
  const kind = error instanceof IncidentValueError ? 'ValueError'
    : error instanceof InvariantViolationError ? 'InvariantViolationError'
      : error instanceof MissingKeyError ? 'KeyError' : null;
  if (kind === null) throw error;
  return { kind, month };
}

const build = (c: Pick<RunCase, 'state' | 'seed' | 'amplitude' | 'interventions' | 'config'>) =>
  new IncidentEngine(structuredClone(c.state), {
    worldSeed: c.seed, amplitude: c.amplitude, interventions: c.interventions, config: new IncidentConfig(c.config),
  });

function stepThrough(engine: IncidentEngine, end: number) {
  const months: object[] = [];
  const first = engine.state.period.start;
  let idx = engine.currentMonth !== null ? engine.currentMonth + 1
    : typeof first === 'number' ? first : monthIndex(first[0], first[1]);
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

const finish = (engine: IncidentEngine, stepped: ReturnType<typeof stepThrough>) => ({
  ...stepped,
  chronicle: engine.chronicle,
  decision_log: engine.decisionLog,
  rng_counters: engine.rngCounters,
  next_incident_seq: engine.ctx.next_incident_seq,
  snapshot: engine.toSnapshot(),
});

function run(c: RunCase) {
  let engine: IncidentEngine;
  try {
    engine = build(c);
  } catch (error) {
    return { months: [], error: errorOf(error) };
  }
  return finish(engine, stepThrough(engine, c.end));
}

/** 戦闘の振れを0、指揮官の死亡判定を必ず成立させる。 */
const fixedRng = (): processes.Rng => ({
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
    kill: () => processes.killPerson(ctx, op.person!, null, 'intervention'),
    deaths: () => processes.resolveDeathsAndSuccession(ctx),
    births: () => processes.resolveBirthsAndRegencies(ctx),
    launch: () => processes.resolveConflictsAndLaunch(ctx, op.intents!),
    fight: () => processes.resolveCampaignsAndBattles(ctx),
    infiltration_upkeep: () => repertoire.advanceInfiltrationUpkeep(ctx),
    reconcile_infiltrations: () => repertoire.reconcileInfiltrations(ctx),
    patch: () => {
      const [section, key, field] = op.path!;
      (engine.state as any)[section][key][field] = op.value;
    },
    validate: () => validateInvariants(engine.state),
  };
  ops[op.op]();
}

function stage(c: StageCase) {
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

const runOracle = oracle(RUNS.map((c) => ({ type: 'run', ...c })));
const stageOracle = oracle(STAGES.map((c) => ({ type: 'stage', ...c })));

describe('版', () => {
  it('Python・TS・fixture の版が一致し、fixture が最新である', () => {
    const [meta] = oracle([{ type: 'meta' }]);
    expect({ rule_version: RULE_VERSION, rng_salt: RNG_SALT }).toStrictEqual(meta);
    expect({ rule_version: fixtures.rule_version, rng_salt: fixtures.rng_salt }).toStrictEqual(meta);
    execFileSync('python3', [script('gen_incident_fixtures.py'), '--check']);
  });

  it('版の違うスナップショットは拒否する', () => {
    const engine = build(RUNS[0]);
    expect(() => IncidentEngine.fromSnapshot({ ...engine.toSnapshot(), rule_version: 'e1-0.1' }))
      .toThrow(IncidentValueError);
  });
});

describe('乱数', () => {
  it('見本のキーと値が一致する', () => {
    const sources = new Map<number, PurposeRNG>();
    for (const s of fixtures.rng_samples) {
      if (!sources.has(s.seed)) sources.set(s.seed, new PurposeRNG(s.seed));
      const [value, trace] = sources.get(s.seed)!.roll(s.purpose, s.scope_id);
      expect([value, trace.seq]).toStrictEqual([s.value, s.seq]);
      expect(s.key).toBe(`${RNG_SALT}:${s.seed}:${s.purpose}:${s.scope_id}:${s.seq}`);
      expect(Number(createHash('sha256').update(s.key).digest().readBigUInt64BE(0) % 1000n)).toBe(value);
    }
  });
});

describe('月次実行のパリティ（全月末の状態・年代記・判断ログ・乱数・スナップショット）', () => {
  it.each(RUNS.map((c, i) => [c.name, i] as const))('%s', (_name, i) => {
    expect(run(RUNS[i])).toStrictEqual(runOracle[i]);
  });

  it('例外群は実際に例外になる', () => {
    RUNS.forEach((c, i) => {
      expect([c.name, runOracle[i].error !== null]).toStrictEqual([c.name, c.group === 'error']);
    });
  });

  it('run() は月ごとの実行と同じ結果になる', () => {
    RUNS.forEach((c, i) => {
      if (c.group === 'error') return;
      const engine = build(c);
      engine.run(null, c.end);
      expect(engine.toSnapshot()).toStrictEqual(runOracle[i].snapshot);
    });
  });

  it('処理済みの月・飛ばした月は拒否する', () => {
    const engine = build(RUNS[0]);
    engine.stepMonth(13);
    expect(() => engine.stepMonth(13)).toThrow(IncidentValueError);
    expect(() => engine.stepMonth(15)).toThrow(IncidentValueError);
  });
});

describe('段階単位のパリティ', () => {
  it.each(STAGES.map((c, i) => [c.name, i] as const))('%s', (_name, i) => {
    expect(stageOracle[i].error).toBeNull();
    expect(stage(STAGES[i])).toStrictEqual(stageOracle[i]);
  });

  it('戦死ステージの生死と乱数消費を Python 側出力で直接検証する', () => {
    // ケース名ごとの期待: 戦闘死（person_died, reason === 'battle'）する人物 ID の一覧
    const expectedBattleDeaths: Record<string, string[]> = {
      戦闘中に守備側断絶: ['per_b1'],
      戦闘中に攻撃側指揮官も戦死: ['per_a1'],
      戦闘死の連鎖継承: ['per_b1'],
      戦闘中断絶で攻撃側が吸収: ['per_b1'],
      戦闘中断絶で友好勢力が吸収: ['per_b1'],
      '戦死: 自領の敗戦は生存': [],
      '戦死: 他領の丘陵で戦死': ['per_a1'],
      '戦死: 他領・丘陵（閾値ちょうど）': ['per_a1'],
      '戦死: 他領・山（閾値ちょうど）': ['per_a1'],
      '戦死: 他領・城（閾値ちょうど）': ['per_a1'],
      '戦死: 退路なし（隣が他勢力）': ['per_b1'],
      '戦死: 退路なし（隣接自領が占領中）': ['per_b1'],
      '戦死: 閾値境界 R で戦死': ['per_a1'],
      '戦死: 閾値境界 R+1 で生存': [],
      '戦死: 占領軍が守備側で戦死': ['per_a2'],
      '戦死: 負の揺らぎは床除算で生存': [],
      '戦死: 振幅0の敗戦は乱数を引かない': ['per_a1'],
      '戦死: 独立勢力の指揮官が敗死': ['per_b2'],
    };
    const byName = new Map(STAGES.map((c, i) => [c.name, stageOracle[i]]));
    for (const [name, expected] of Object.entries(expectedBattleDeaths)) {
      const out = byName.get(name);
      expect(out, `stage case missing: ${name}`).toBeDefined();
      const died = (out.chronicle as any[])
        .filter((inc) => inc.kind === 'person_died' && inc.outcome.reason === 'battle')
        .map((inc) => inc.roles.person);
      expect(died, name).toStrictEqual(expected);
    }
    const zeroAmp = byName.get('戦死: 振幅0の敗戦は乱数を引かない')!;
    const traces = (zeroAmp.chronicle as any[]).flatMap((inc) => inc.rng_traces ?? []);
    expect(traces.some((t: any) => t.purpose === 'battle_casualty')).toBe(false);
    expect(Object.keys(zeroAmp.rng_counters).some((k) => k.startsWith('battle_casualty:'))).toBe(false);
  });
});

describe('被覆', () => {
  it.each([
    ['Python', () => [...runOracle, ...stageOracle]],
    ['TS', () => [...RUNS.map(run), ...STAGES.map(stage)] as any[]],
  ])('インシデントと各種の理由がすべて %s 出力に現れる', (_side, produce) => {
    const outputs: any[] = produce();
    const incidents: any[] = outputs.flatMap((o) => o.chronicle ?? []);
    const decisions: any[] = outputs.flatMap((o) => (o.decision_log ?? []).flatMap((m: any) => m.factions));
    const seen = (values: unknown[]) => [...new Set(values.filter((v) => v !== undefined && v !== null))].sort();
    const outcomes = (kind: string, key: string) =>
      seen(incidents.filter((i) => i.kind === kind).map((i) => i.outcome[key]));

    expect(seen(incidents.map((i) => i.kind))).toStrictEqual([
      'alliance_formed', 'alliance_rejected', 'battle', 'birth_cancelled', 'conflict_resolved', 'control_changed',
      'defection_failed', 'defection_succeeded', 'faction_extinct', 'infiltration_aborted', 'infiltration_completed',
      'infiltration_exposed', 'infiltration_progressed', 'infiltration_retargeted', 'infiltration_stalled',
      'infiltration_started', 'intent_rejected', 'intervention', 'intrigue_exposed', 'intrigue_failed',
      'intrigue_succeeded', 'invasion_launched', 'person_born', 'person_died', 'retreat', 'succession',
      'succession_pending_birth', 'succession_unknown', 'supply_exhausted',
    ]);
    expect(seen(incidents.map((i) => i.outcome.objective_outcome))).toStrictEqual([
      'aborted_alliance_formed', 'aborted_ally_occupied', 'aborted_commander_defected', 'aborted_commander_died',
      'aborted_control_changed', 'failed_garrison_held', 'failed_insufficient_force_or_supply', 'liberated',
      'occupied', 'repulsed', 'stalemate_withdrawal',
    ]);
    expect(outcomes('alliance_rejected', 'reason')).toStrictEqual([
      'at_war', 'conflicting_hostile_action', 'proposer_incapacitated', 'target_incapacitated', 'target_refused',
    ]);
    expect(outcomes('infiltration_aborted', 'reason')).toStrictEqual([
      'actor_extinct', 'agent_became_head', 'agent_dead', 'agent_defected', 'agent_unavailable', 'allied_with_target',
      'insufficient_supply', 'not_adjacent', 'occupied_by_ally', 'target_owned',
    ]);
    expect(outcomes('birth_cancelled', 'reason'))
      .toStrictEqual(['house_extinct', 'parent_dead', 'union_ended', 'window_closed']);
    expect(seen(incidents.flatMap((i) => (i.outcome.candidates ?? []).map((c: any) => c.reason))))
      .toStrictEqual(['dead', 'head_elsewhere', 'not_in_house', 'other_faction']);
    const rejected = (kind: string | undefined) =>
      seen(incidents.filter((i) => i.kind === 'intent_rejected' && i.outcome.kind === kind).map((i) => i.outcome.reason));
    expect(rejected(undefined)).toStrictEqual([
      'commander_defected', 'commander_minor', 'duplicate_campaign', 'head_or_commander_dead', 'insufficient_resources',
      'no_available_commander', 'origin_unavailable', 'target_already_friendly_or_owned',
    ]);
    expect(rejected('defection')).toStrictEqual(['independence_unavailable', 'person_unavailable', 'target_unavailable']);
    expect(rejected('intrigue')).toStrictEqual(['actor_unavailable', 'insufficient_supply', 'target_unavailable']);
    expect(rejected('infiltration')).toStrictEqual([
      'actor_unavailable', 'agent_unavailable', 'duplicate_infiltration', 'insufficient_supply', 'not_adjacent',
      'target_friendly', 'target_occupied', 'target_owned',
    ]);
    expect(seen(decisions.map((d) => d.reason))).toStrictEqual([
      'below_threshold', 'cannot_maintain_army', 'exhausted', 'extinct', 'invade', 'minor_head',
      'no_available_commander', 'no_candidate', 'no_living_head', 'regency',
    ]);
  });
});

describe('表示（全種別の出力を年代記の表記に通す）', () => {
  it('生キーの種別名・独立勢力の内部 ID・[object Object] が出ない', () => {
    const kinds = new Set<string>();
    for (const out of [...RUNS.map(run), ...STAGES.map(stage)] as any[]) {
      const state = (out.snapshot?.state ?? out.steps?.at(-1)?.state) as State | undefined;
      for (const incident of out.chronicle ?? []) {
        kinds.add(incident.kind);
        const lines = [incidentTitle(incident, state!), ...incident.state_diffs.map((d: any) => diffLabel(d, state!))];
        for (const line of lines) expect(line).not.toMatch(/fac_ind_|house_ind_|\[object|undefined|NaN/);
        expect(lines[0]).not.toContain(incident.kind);
      }
    }
    expect([...kinds].filter((k) => !(k in KIND_LABELS))).toStrictEqual([]);
  });
});

describe('差分スイープ（seed 0〜19 × amplitude 0/100/500/1000）', () => {
  const cases = RUNS.filter((c) => c.sweep).flatMap((c) => Array.from({ length: 20 }, (_, seed) => seed)
    .flatMap((seed) => [0, 100, 500, 1000].map((amplitude) => ({ ...c, seed, amplitude }))));

  it(`${cases.length} 実行の出力全体が一致する`, () => {
    const expected = oracle(cases.map((c) => ({ type: 'digest', ...c })));
    const mismatches = cases.filter((c, i) => {
      const text = pyJson(run(c), { compact: true, ensureAscii: false });
      return createHash('sha256').update(text).digest('hex') !== expected[i];
    }).map((c) => `${c.name} seed=${c.seed} amplitude=${c.amplitude}`);
    expect(cases.length).toBeGreaterThan(500);
    expect(mismatches).toStrictEqual([]);
  }, 300_000);
});

describe('言語間の途中再開', () => {
  const cases = RUNS.filter((c) => c.sweep).flatMap((c) => [0, 500].flatMap((amplitude) => {
    const start = build(c).state.period.start;
    const first = typeof start === 'number' ? start : monthIndex(start[0], start[1]);
    return [first + 1, first + 4, c.end - 2].map((cut) => ({ ...c, seed: 19, amplitude, cut }));
  }));
  const full = oracle(cases.map((c) => ({ type: 'run', ...c })));

  it('Python の途中スナップショットを TS で再開する', () => {
    const partial = oracle(cases.map((c) => ({ type: 'run', ...c, end: c.cut })));
    cases.forEach((c, i) => {
      const engine = IncidentEngine.fromSnapshot(partial[i].snapshot);
      expect(stepThrough(engine, c.end).error).toBeNull();
      expect(engine.toSnapshot()).toStrictEqual(full[i].snapshot);
    });
  });

  it('TS の途中スナップショットを Python で再開する', () => {
    const requests = cases.map((c) => {
      const engine = build(c);
      engine.run(null, c.cut);
      return { type: 'resume', end: c.end, snapshot: engine.toSnapshot() };
    });
    oracle(requests).forEach((resumed, i) => expect(resumed.snapshot).toStrictEqual(full[i].snapshot));
  });
});

describe('直列化と系譜合成', () => {
  it('正規化ハッシュが一致する', () => {
    const expected = oracle(HASHES.map((c) => ({ type: 'hash', ...c })));
    expect(HASHES.map((c) => canonicalStateHash(c.state))).toStrictEqual(expected);
  });

  it('json.dumps の4形式と一致する', () => {
    const values = HASHES.map((c) => c.state);
    const expected = oracle(values.map((value) => ({ type: 'json', value })));
    const formats = [true, false].flatMap((ensureAscii) => [false, true].map((compact) => ({ ensureAscii, compact })));
    expect(values.map((v) => formats.map((f) => pyJson(v, f)))).toStrictEqual(expected);
  });

  it('applyGenealogy の結果とエラーが一致し、入力を書き換えない', () => {
    const expected = oracle(GENEALOGY.map((c) => ({ type: 'genealogy', ...c })));
    GENEALOGY.forEach((c, i) => {
      const input = structuredClone(c.state);
      let actual;
      try {
        actual = { state: applyGenealogy(input, c.doc), error: null };
      } catch (error) {
        actual = { state: null, error: errorOf(error) };
      }
      expect([c.name, actual]).toStrictEqual([c.name, expected[i]]);
      expect([c.name, expected[i].error !== null]).toStrictEqual([c.name, c.name.startsWith('例外')]);
      expect(input).toStrictEqual(c.state);
    });
  });
});

describe('数値境界と言語差（TS 単体）', () => {
  const MAX = Number.MAX_SAFE_INTEGER;
  const MIN = Number.MIN_SAFE_INTEGER;

  it('floorDiv', () => {
    expect(floorDiv(MIN, 3)).toBe(-3002399751580331);
    expect(floorDiv(MAX - 1, MAX)).toBe(0);
    expect(Object.is(floorDiv(-0, 5), 0)).toBe(true);
    expect(floorDiv(-7, 2)).toBe(-4);
    for (const [a, b] of [[1, 0], [1, -1], [MAX + 1, 1], [1, MAX + 1], [1.5, 1], [NaN, 1]]) {
      expect(() => floorDiv(a, b)).toThrow(RangeError);
    }
  });

  it('safeInt', () => {
    expect([safeInt(MAX), safeInt(MIN)]).toStrictEqual([MAX, MIN]);
    expect(Object.is(safeInt(-0), 0)).toBe(true);
    for (const x of [MAX + 1, MIN - 1, 0.5, NaN, Infinity]) expect(() => safeInt(x)).toThrow(RangeError);
  });

  it('安全整数を超える状態計算は黙って丸めない', () => {
    const c = structuredClone(RUNS[0]);
    c.state.regions.reg_1.kokudaka = MAX;
    expect(() => build(c).stepMonth(13)).toThrow(RangeError);
  });

  it('worldSeed と amplitude は安全整数だけを受ける', () => {
    for (const seed of [1n, '1', 1.5, 2 ** 53, true]) {
      expect(() => new PurposeRNG(seed as number)).toThrow(IncidentValueError);
      expect(() => new IncidentEngine(RUNS[0].state, { worldSeed: seed as number })).toThrow(IncidentValueError);
    }
    for (const amplitude of [-1, 1.5, true]) {
      expect(() => new IncidentEngine(RUNS[0].state, { amplitude: amplitude as number })).toThrow(IncidentValueError);
    }
  });

  it('compareStr はコードポイント順（UTF-16 順ではない）', () => {
    expect(['\u{1F600}', '～', 'a', 'ab'].sort(compareStr)).toStrictEqual(['a', 'ab', '～', '\u{1F600}']);
  });
});
