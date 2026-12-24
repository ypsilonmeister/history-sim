/**
 * 判断の評価の契約（Issue #211、DESIGN_11 §11-77）: 渡された状態を書き換えず、
 * 戻り値と計測フックに渡す値は状態とオブジェクトを共有しない。
 * stepMonth は状態を複製せずに渡すので、この2つが崩れると世界の状態が評価の外から変わる。
 */
import { describe, expect, it } from 'vitest';
import nationalWorld from '@data/national/world_1560.json';
import { faction, person, region, START, twoSides } from '../../test-fixtures/twoSides.ts';
import { build, firstMonth, RUNS } from '../golden/incidentRuns.ts';
import {
  IncidentConfig, IncidentEngine, PurposeRNG, type AnyIntent, type ConfigValues, type ScheduleEntry, type State,
} from './index.ts';
import { evaluateDecisions } from './processes.ts';

interface Case {
  state: State;
  config: IncidentConfig;
  month: number;
  seed?: number;
  amplitude?: number;
  counters?: Record<string, number>;
}

function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === 'object') {
    Object.values(value).forEach(deepFreeze);
    Object.freeze(value);
  }
  return value;
}

/** 計測フックを全部付けて評価し、フックに渡った値も集める。 */
function evaluate(state: State, { config, month, seed = 0, amplitude = 0, counters }: Case) {
  const rng = new PurposeRNG(seed, counters);
  const probed: unknown[] = [];
  const record = (...args: unknown[]) => { probed.push(...args); };
  const result = evaluateDecisions(state, config, rng, amplitude, month,
    (candidate) => { record(candidate); return candidate.score; }, record, record, undefined, record, record,
    record, record);
  return { result, probed, counters: rng.counters };
}

/** values の中にある、状態と同一のオブジェクトの位置。 */
function sharedWith(state: State, values: unknown): string[] {
  const owned = new Set<object>();
  const collect = (value: unknown) => {
    if (value === null || typeof value !== 'object') return;
    owned.add(value);
    Object.values(value).forEach(collect);
  };
  collect(state);
  const found: string[] = [];
  const visit = (value: unknown, path: string) => {
    if (value === null || typeof value !== 'object') return;
    if (owned.has(value)) { found.push(path); return; }
    for (const [key, child] of Object.entries(value)) visit(child, `${path}.${key}`);
  };
  visit(values, '$');
  return found;
}

/** 凍結した状態でも結果が変わらず、何も共有しないことを確かめて、その評価を返す。 */
function check(c: Case) {
  const plain = evaluate(structuredClone(c.state), c);
  const frozen = deepFreeze(structuredClone(c.state));
  const run = evaluate(frozen, c);
  expect(run.result).toEqual(plain.result);
  expect(run.counters).toEqual(plain.counters);
  expect(sharedWith(frozen, [run.result, run.probed])).toEqual([]);
  const [intents, , goals] = run.result;
  return { intents, goals, probed: run.probed };
}

const EXPERIMENTS: Partial<ConfigValues> = { STRATEGIC_GOAL_ENABLED: 1, INVASION_MEMORY_MONTHS: 12 };

/** 走行させながら、翌月の判断を毎回（every か月おきに）確かめる。 */
function checkAlong(engine: IncidentEngine, months: number, every = 1) {
  const start = firstMonth(engine);
  for (let month = start; month < start + months; month++) {
    engine.stepMonth(month);
    if ((month - start) % every) continue;
    check({
      state: engine.state, config: engine.config, month: month + 1, seed: engine.worldSeed,
      amplitude: engine.amplitude, counters: engine.rngCounters,
    });
  }
}

describe('実データと golden の世界', () => {
  it.each([['既定', {}], ['実験機構', EXPERIMENTS]] as const)('golden の RUNS（%s）', (_, overrides) => {
    let checked = 0;
    for (const c of RUNS) {
      try {
        const engine = build({ ...c, config: { ...c.config, ...overrides } });
        checkAlong(engine, Math.min(12, c.end - firstMonth(engine) + 1));
        checked += 1;
      } catch (error) {
        // 例外を確かめるための世界は対象外。assert の失敗は握りつぶさない
        if (!c.name.startsWith('例外')) throw error;
      }
    }
    expect(checked).toBeGreaterThan(0);
  }, 120_000);

  it.each([['既定', {}], ['実験機構', EXPERIMENTS]] as const)('全国版（%s）', (_, overrides) => {
    const engine = new IncidentEngine(structuredClone(nationalWorld as unknown as State),
      { config: new IncidentConfig(overrides), amplitude: 20, worldSeed: 3 });
    checkAlong(engine, 25, 6);
  }, 120_000);
});

/** 状態の中のオブジェクトを持ちうる項目ごとの人工世界。偶然の出現に頼らない。 */
describe('共有しうる項目', () => {
  const LOW: Partial<ConfigValues> = { INVASION_THRESHOLD: -999 };
  const at = (state: State, config: Partial<ConfigValues> = {}) =>
    check({ state, config: new IncidentConfig(config), month: START });
  /** a が r1 から b の r2 へ侵攻できる世界。 */
  const front = (): State => {
    const state = twoSides({ r1: { mobilizable_troops: 1000, supply_stock: 300 } });
    state.factions.a.maintainable_troops = 1000;
    return state;
  };
  const withCause = (): State => {
    const state = front();
    state.factions.a.nominal_cause = { against: 'b', incident_id: 'cause', expires_month: START + 6 };
    return state;
  };
  const invasions = (intents: AnyIntent[]) => intents.filter((i) => 'attacker_id' in i);

  it('仮勢力の当月の予定（出兵・撤収・関係）', () => {
    const schedule: ScheduleEntry[] = [
      { id: 'go', month_index: START, action: 'invade', origin: 's1', target: 'r1' },
      { id: 'back', month_index: START, action: 'withdraw', target: 'r1' },
      { id: 'rel', month_index: START, action: 'relation', with: 'a', relation: 'hostile' },
    ];
    const state = front();
    state.factions.s = { ...faction('head_s'), stub: { replace_with: 'test', schedule } };
    state.persons.head_s = person('s');
    state.regions.s1 = region('s', ['r1']);
    const scheduled = at(state).intents.filter((i) => 'kind' in i && i.kind === 'scheduled');
    expect(scheduled).toHaveLength(3);
  });

  it('名分を持つ勢力の侵攻', () => {
    const [invasion] = invasions(at(withCause(), LOW).intents);
    expect(invasion).toHaveProperty('nominal_cause');
  });

  it('名分を持つ勢力の浸透', () => {
    const state = withCause();
    state.factions.a.treasury_supply = 1000;
    state.persons.agent = { ...person('a'), role: 'retainer' };
    state.persons.agent.stats.intellect = 90;
    const found = at(state, { INFILTRATION_THRESHOLD: -999 }).intents
      .filter((i) => 'kind' in i && i.kind === 'infiltration');
    expect(found).toHaveLength(1);
    expect(found[0]).toHaveProperty('nominal_cause');
  });

  it.each([['侵攻を評価する月', 0], ['門で止まる月', 100]])('持ち越す攻略目標: %s', (_, exhaustion) => {
    const goal = { faction: 'a', target: 'r2', decided_by: 'head_a', since_month: START - 1 };
    const state: State = { ...front(), strategic_goals: [goal] };
    state.factions.a.exhaustion = exhaustion;
    expect(at(state, { ...LOW, STRATEGIC_GOAL_ENABLED: 1 }).goals).toEqual([goal]);
  });

  it('同盟を破る侵攻（§11-79）', () => {
    const state: State = { ...front(), relations: [{ between: ['a', 'b'], kind: 'alliance' }] };
    const [invasion] = invasions(at(state, { ...LOW, ALLIANCE_BREAK_ENABLED: 1 }).intents);
    expect(invasion).toHaveProperty('breaks_alliance.with', 'b');
  });

  it('同盟の拒否の記憶を持つ世界', () => {
    const state: State = {
      ...front(), relations: [],
      alliance_refusals: [{
        proposer: 'a', target: 'b', target_head: 'head_b',
        common_enemy: false, adjacent_threat: false, hostile: false,
      }],
    };
    const { probed } = at(state, { ALLIANCE_REFUSAL_MEMORY: 1 });
    expect(probed).toContainEqual(expect.objectContaining({ excluded: { no_motive: 0, refused: 0 } }));
  });

  it('守備の観測が残る相手への侵攻の評価', () => {
    const state: State = {
      ...front(),
      defense_observations: [{
        attacker: 'a', target: 'r2', defender: 'b', month_index: START - 1, commander: null, modifier: 100,
        deployed: 100, levyAvailable: 200,
      }],
    };
    const { probed } = at(state, { ...LOW, INVASION_MEMORY_MONTHS: 12 });
    expect(probed).toContainEqual(expect.objectContaining({
      estimate: expect.objectContaining({ observation: state.defense_observations![0] }),
    }));
  });
});
