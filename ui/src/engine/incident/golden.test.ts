/** 発生型エンジンの回帰検出（golden）と、被覆・境界のテスト。 */
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import golden from '../golden/golden.json';
import {
  build, firstMonth, GENEALOGY, genealogy, HASHES, refreshFixtures, run, RUNS, stage, STAGES, stepThrough, SWEEP,
} from '../golden/incidentRuns';
import { digest, GROUPS, type GroupName } from '../golden/producers';
import fixtures from './fixtures.json';
import fixturesText from './fixtures.json?raw';
import { diffLabel, incidentTitle, KIND_LABELS } from '../integration/text';
import {
  canonicalStateHash, IncidentEngine, IncidentValueError, PurposeRNG, RNG_SALT, RULE_VERSION,
  type State,
} from './index';
import { compareStr, floorDiv, safeInt } from './pycompat';

const expected = (group: GroupName) => golden.groups[group] as Record<string, string>;
const runOutputs = RUNS.map(run);
const stageOutputs = STAGES.map(stage);

describe('版', () => {
  it('TS・fixture・golden の版が一致し、fixture の導出行が最新である', () => {
    const meta = { rule_version: RULE_VERSION, rng_salt: RNG_SALT };
    expect({ rule_version: fixtures.rule_version, rng_salt: fixtures.rng_salt }).toStrictEqual(meta);
    expect({ rule_version: golden.rule_version, rng_salt: golden.rng_salt }).toStrictEqual(meta);
    expect(refreshFixtures(fixturesText)).toBe(fixturesText);
  });

  it('版の違うスナップショットは拒否する', () => {
    const engine = build(RUNS[0]);
    expect(() => IncidentEngine.fromSnapshot({ ...engine.toSnapshot(), rule_version: 'e4-0.17' }))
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

describe('月次実行の golden（全月末の状態・年代記・判断ログ・乱数・スナップショット）', () => {
  it.each(RUNS.map((c, i) => [c.name, i] as const))('%s', (name, i) => {
    expect(digest(runOutputs[i])).toBe(expected('incident_runs')[name]);
  });

  it('例外群は実際に例外になる', () => {
    RUNS.forEach((c, i) => {
      expect([c.name, runOutputs[i].error !== null]).toStrictEqual([c.name, c.group === 'error']);
    });
  });

  it('run() は月ごとの実行と同じ結果になる', () => {
    RUNS.forEach((c, i) => {
      if (c.group === 'error') return;
      const engine = build(c);
      engine.run(null, c.end);
      expect(engine.toSnapshot()).toStrictEqual(runOutputs[i].snapshot);
    });
  });

  it('処理済みの月・飛ばした月は拒否する', () => {
    const engine = build(RUNS[0]);
    engine.stepMonth(13);
    expect(() => engine.stepMonth(13)).toThrow(IncidentValueError);
    expect(() => engine.stepMonth(15)).toThrow(IncidentValueError);
  });
});

describe('段階単位の golden', () => {
  it.each(STAGES.map((c, i) => [c.name, i] as const))('%s', (name, i) => {
    expect(stageOutputs[i].error).toBeNull();
    expect(digest(stageOutputs[i])).toBe(expected('incident_stages')[name]);
  });

  it('戦死ステージの生死と乱数消費を出力で直接検証する', () => {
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
    const byName = new Map(STAGES.map((c, i) => [c.name, stageOutputs[i]]));
    for (const [name, expected] of Object.entries(expectedBattleDeaths)) {
      const out = byName.get(name);
      expect(out, `stage case missing: ${name}`).toBeDefined();
      const died = (out.chronicle as any[])
        .filter((inc) => inc.kind === 'person_died' && inc.outcome.reason === 'battle')
        .map((inc) => inc.roles.person);
      expect(died, name).toStrictEqual(expected);
    }
    const occupied = STAGES.find((c) => c.name === '戦死: 退路なし（隣接自領が占領中）')!;
    const openRoute = structuredClone(occupied);
    const { state } = openRoute;
    Object.assign(state.regions.reg_3, { occupier: null, occupying_campaign_id: null, occupation_months: 0 });
    delete state.campaigns.cmp_blk;
    state.persons.per_a2.active_campaign_id = null;
    const withRoute = stage(openRoute);
    expect(withRoute.error).toBeNull();
    expect(withRoute.chronicle.some((inc: any) => inc.kind === 'battle' && inc.outcome.battle_outcome === 'attacker_victory')).toBe(true);
    expect(withRoute.steps.at(-1).state.persons.per_b1.alive).toBe(true);

    const zeroAmp = byName.get('戦死: 振幅0の敗戦は乱数を引かない')!;
    const traces = (zeroAmp.chronicle as any[]).flatMap((inc) => inc.rng_traces ?? []);
    expect(traces.some((t: any) => t.purpose === 'battle_casualty')).toBe(false);
    expect(Object.keys(zeroAmp.rng_counters).some((k) => k.startsWith('battle_casualty:'))).toBe(false);
  });
});

describe('被覆', () => {
  it('インシデントと各種の理由がすべて出力に現れる', () => {
    const outputs: any[] = [...runOutputs, ...stageOutputs];
    const incidents: any[] = outputs.flatMap((o) => o.chronicle ?? []);
    const decisions: any[] = outputs.flatMap((o) => (o.decision_log ?? []).flatMap((m: any) => m.factions));
    const seen = (values: unknown[]) => [...new Set(values.filter((v) => v !== undefined && v !== null))].sort();
    const outcomes = (kind: string, key: string) =>
      seen(incidents.filter((i) => i.kind === kind).map((i) => i.outcome[key]));

    expect(seen(incidents.map((i) => i.kind))).toStrictEqual([
      'alliance_formed', 'alliance_rejected', 'authority_transferred', 'battle', 'birth_cancelled', 'conflict_resolved', 'control_changed',
      'defection_failed', 'defection_succeeded', 'faction_dispersed', 'faction_extinct', 'foraging', 'infiltration_aborted', 'infiltration_completed',
      'infiltration_exposed', 'infiltration_progressed', 'infiltration_retargeted', 'infiltration_stalled',
      'infiltration_started', 'intent_rejected', 'intervention', 'intrigue_exposed', 'intrigue_failed',
      'intrigue_succeeded', 'invasion_launched', 'loyalty_wavered', 'person_born', 'person_died', 'relation_changed', 'retreat',
      'siege_lifted', 'siege_surrendered', 'succession',
      'succession_pending_birth', 'succession_unknown', 'supply_exhausted',
    ]);
    expect(seen(incidents.map((i) => i.outcome.objective_outcome))).toStrictEqual([
      'aborted_alliance_formed', 'aborted_ally_occupied', 'aborted_commander_defected', 'aborted_commander_died',
      'aborted_control_changed', 'besieged', 'failed_garrison_held', 'failed_insufficient_force_or_supply', 'liberated',
      'occupied', 'repulsed', 'siege_lifted', 'stalemate_withdrawal',
    ]);
    expect(outcomes('alliance_rejected', 'reason')).toStrictEqual([
      'at_war', 'collapsed', 'conflicting_hostile_action', 'proposer_incapacitated', 'target_incapacitated', 'target_refused',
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
    for (const out of [...runOutputs, ...stageOutputs]) {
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
  it(`${SWEEP.length} 実行の出力全体が golden と一致する`, () => {
    const golden_ = expected('incident_sweep');
    const mismatches = GROUPS.incident_sweep.filter(([name, produce]) => digest(produce()) !== golden_[name])
      .map(([name]) => name);
    expect(SWEEP.length).toBeGreaterThan(500);
    expect(mismatches).toStrictEqual([]);
  }, 300_000);
});

describe('途中再開', () => {
  const cases = RUNS.filter((c) => c.sweep).flatMap((c) => [0, 500].flatMap((amplitude) => {
    const first = firstMonth(build(c));
    return [first + 1, first + 4, c.end - 2].map((cut) => ({ ...c, seed: 19, amplitude, cut }));
  }));

  it.each(cases)('$name（振幅 $amplitude、$cut 月で保存）を再開して通しの実行と照合する', (c) => {
    const partial = build(c);
    partial.run(null, c.cut);
    const engine = IncidentEngine.fromSnapshot(JSON.parse(JSON.stringify(partial.toSnapshot())));
    expect(stepThrough(engine, c.end).error).toBeNull();
    const full = build(c);
    full.run(null, c.end);
    expect(engine.toSnapshot()).toStrictEqual(full.toSnapshot());
  });
});

describe('直列化と系譜合成', () => {
  it('正規化ハッシュと pyJson の4形式が golden と一致する', () => {
    for (const group of ['state_hashes', 'py_json'] as const) {
      expect(GROUPS[group]).toHaveLength(HASHES.length);
      for (const [name, produce] of GROUPS[group]) expect(digest(produce()), name).toBe(expected(group)[name]);
    }
    expect(HASHES.map((c) => canonicalStateHash(c.state)).every((h) => /^[0-9a-f]{64}$/.test(h))).toBe(true);
  });

  it('applyGenealogy の結果とエラーが一致し、入力を書き換えない', () => {
    GENEALOGY.forEach((c) => {
      const input = structuredClone(c.state);
      const actual = genealogy(c, input);
      expect([c.name, digest(actual)]).toStrictEqual([c.name, expected('genealogy')[c.name]]);
      expect([c.name, actual.error !== null]).toStrictEqual([c.name, c.name.startsWith('例外')]);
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
