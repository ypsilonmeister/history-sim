/**
 * 手段の比較・排他化と失敗補正（Issue #248、DESIGN_11 §11-76）。人工世界のみ。
 * 振幅0は乱数を引かないので1回の走行で調べる（Issue #162）。
 */
import {
  describe, expect, it } from 'vitest'; import { goalEndScene, repulseScene, successionScene, waitScene, type StrategyScene } from '../../test-fixtures/strategyScenes.ts'; import { faction, person, region, START, twoSides } from '../../test-fixtures/twoSides.ts'; import {   anonymizedWorld, restoreIds, restoreMonths, stripDisplay, timeShiftedWorld, } from '../integration/transforms.ts'; import {   canonicalStateHash, IncidentConfig, IncidentEngine, IncidentValueError, InvariantViolationError, PurposeRNG, validateInvariants, type ConfigValues, type Intervention, type Snapshot, type State, } from './index.ts'; import {   offerValue, rankOffers, type MeansOffer, type Valued,
} from './meansChoice.ts';
import { expireMeansFailures, recordMeansFailure, remainingPoints } from './meansFailures.ts';
import { evaluateDecisions } from './processes.ts';
import { Context } from './context.ts';
import type { DecisionProbeEvent, InvasionEvaluation, StrategyProbeEvent } from './probes.ts';
import { resolveAlliances, resolveInfiltrations, resolveIntrigues } from './repertoire.ts';
import type { AllianceProposalIntent, MeansFailure } from './types.ts';

const M = 40;
const MEANS: Partial<ConfigValues> = { MEANS_COMPARISON_ENABLED: 1, MEANS_FAILURE_POINTS: 50 };
const BOTH: Partial<ConfigValues> = { ...MEANS, STRATEGIC_GOAL_ENABLED: 1 };

function context(state: State, overrides: Partial<ConfigValues> = MEANS, month = M): Context {
  const ctx = new Context(state, new IncidentConfig(overrides), new PurposeRNG(0), 0, []);
  ctx.month_index = month;
  return ctx;
}

const failure = (extra: Partial<MeansFailure> = {}): MeansFailure => ({
  faction: 'a', means: 'invasion', target_kind: 'region', target: 'r2', against: 'b', cause: 'defense',
  month_index: M, points: 50, ...extra,
});

function decide(state: State, overrides: Partial<ConfigValues>, amplitude = 0, month = M) {
  const rng = new PurposeRNG(0);
  const events: StrategyProbeEvent[] = [];
  const means: DecisionProbeEvent[] = [];
  const invasions: InvasionEvaluation[] = [];
  const [intents, trace, goals] = evaluateDecisions(state, new IncidentConfig(overrides), rng, amplitude, month,
    undefined, (e) => invasions.push(e), undefined, undefined, (e) => means.push(e), undefined, undefined,
    (e) => events.push(e));
  return {
    intents, goals, rng, means, invasions,
    event: events.find((e) => e.faction === 'a')!,
    entry: trace.find((t) => t.faction === 'a')!,
    ofA: intents.filter((i) => 'attacker_id' in i ? i.attacker_id === 'a'
      : 'actor_id' in i ? i.actor_id === 'a' : 'proposer_id' in i && i.proposer_id === 'a'),
  };
}

function play(scene: StrategyScene, config: Partial<ConfigValues>, probe = true) {
  const engine = new IncidentEngine(scene.state,
    { interventions: scene.interventions, config: new IncidentConfig(config) });
  const events: StrategyProbeEvent[] = [];
  const means: DecisionProbeEvent[] = [];
  const invasions: InvasionEvaluation[] = [];
  if (probe) {
    engine.ctx.decisionProbe = (e) => { means.push(e); };
    engine.ctx.invasionDecisionProbe = (e) => { invasions.push(e); };
    engine.ctx.strategyProbe = (e) => { events.push(e); };
  }
  const saved: string[] = [];
  const { start, end } = engine.state.period;
  for (let m = start as number; m <= (end as number); m++) {
    engine.stepMonth(m);
    saved.push(JSON.stringify(engine.toSnapshot()));
  }
  return { engine, events, ofA: events.filter((e) => e.faction === 'a'), means, invasions, saved };
}

const SCENES: Record<string, () => StrategyScene> = {
  repulseIntrigue: () => repulseScene('intrigue'),
  repulseAlliance: () => repulseScene('alliance'),
  conquered: () => goalEndScene('conquered'),
  friendly: () => goalEndScene('friendly'),
  cutOff: () => goalEndScene('cut_off'),
  succession: successionScene,
  wait: waitScene,
};
const NAMES = Object.keys(SCENES);

/** エンジンを通さず評価するための場面の世界（維持できる兵数はエンジンが計算する値の代わり）。 */
function ready(means: 'intrigue' | 'alliance' = 'intrigue'): State {
  const { state } = repulseScene(means);
  state.factions.a.maintainable_troops = 3000;
  return state;
}

describe('設定', () => {
  it('既定は無効で、範囲外を拒否する', () => {
    expect(new IncidentConfig()).toMatchObject({
      MEANS_COMPARISON_ENABLED: 0, MEANS_FAILURE_POINTS: 0, MEANS_FAILURE_MONTHS: 12, MEANS_ALLIANCE_CONTRIBUTION: 25,
    });
    const invalid: Partial<ConfigValues>[] = [
      { MEANS_COMPARISON_ENABLED: 2 }, { MEANS_FAILURE_POINTS: -1 }, { MEANS_FAILURE_POINTS: 101 },
      { MEANS_FAILURE_POINTS: 0.5 }, { MEANS_FAILURE_MONTHS: 0 }, { MEANS_ALLIANCE_CONTRIBUTION: 101 },
    ];
    for (const config of invalid) expect(() => new IncidentConfig(config)).toThrow(IncidentValueError);
  });

  it.each(NAMES)('%s: 比較が無効なら、失敗点があっても現行と一致する', (name) => {
    const off = play(SCENES[name](), {});
    const on = play(SCENES[name](), { MEANS_FAILURE_POINTS: 50 });
    expect(on.engine.chronicle).toEqual(off.engine.chronicle);
    expect(on.engine.state).toEqual(off.engine.state);
    expect(on.events).toEqual(off.events);
    expect(on.means).toEqual(off.means);
  });
});

describe('評価点', () => {
  const offer = (extra: Partial<MeansOffer>): MeansOffer =>
    ({ means: 'invasion', kind: 'region', target: 'r2', score: 0, agent: 'r1', ...extra });
  const value = (state: State, config: Partial<ConfigValues>, o: MeansOffer) =>
    offerValue(state, new IncidentConfig({ ...MEANS, ...config }), M, 'a', o);

  const WAR: Partial<ConfigValues> = {
    BATTLE_DECISIVE_RATIO_PERCENT: 150, CAMPAIGN_END_EXHAUSTION: 10, DEFEAT_EXHAUSTION_GAIN: 20,
    SUPPLY_PER_100_TROOPS: 10, CONSOLIDATION_MONTHS: 6,
  };
  const invasion = (effVisible: number) => offer({ force: { troops: 300, attack: 300, effVisible } });

  it('侵攻: 手計算の値、成功線で50、守備0で100、兵糧0でも費用は100まで', () => {
    const state = twoSides({ r1: { supply_stock: 260 } });
    expect(value(state, WAR, invasion(200)))
      .toMatchObject({ contribution: 100, prospect: 50, cost: 60, risk: 10, failure: 0, value: -20 });
    expect(value(state, WAR, invasion(0))).toMatchObject({ prospect: 100, risk: 0, value: 40 });
    state.regions.r1.supply_stock = 0;
    state.factions.a.treasury_supply = 0;
    expect(value(state, WAR, invasion(200)).cost).toBe(100);
  });

  it('侵攻の維持費は、経路が無効でも有効でも占領の維持と同じ式', () => {
    const state = twoSides({ r1: { supply_stock: 260 } });
    const trail = { obstacle: 'none' as const, route: 'trail' as const };
    state.regions.r1.crossings = { r2: trail };
    state.regions.r2.crossings = { r1: trail };
    const routes = {
      ...WAR, ROUTE_SUPPLY_PERCENT: { highway: 100, mountain_road: 100, trail: 100, unknown: 100 },
      ROUTE_HOLD_PERCENT: { highway: 100, mountain_road: 100, trail: 200, unknown: 100 },
    };
    expect(value(state, routes, invasion(200)).cost).toBe(60);
    expect(value(state, { ...routes, ROUTE_PASSAGE_ENABLED: 1 }, invasion(200)).cost).toBe(100);
  });

  it('浸透: 月数分を掛ける。毎月の見込みは掛ける前に100に収め、進み0は見込み0', () => {
    const state = twoSides();
    state.persons.agent = { ...person('a'), role: 'retainer' };
    const config = {
      INFILTRATION_EXPOSE_THRESHOLD: 20, INFILTRATION_BASE_PROGRESS: 40, INFILTRATION_LAUNCH_SUPPLY: 20,
      INFILTRATION_MONTHLY_SUPPLY: 5,
    };
    const run = (intellect: number, extra: Partial<ConfigValues> = {}) => {
      state.persons.agent.stats.intellect = intellect;
      return value(state, { ...config, ...extra }, offer({ means: 'infiltration', agent: 'agent' }));
    };
    expect(run(70)).toMatchObject({ prospect: 81, cost: 30, risk: 0, value: 51 });
    expect(run(80).prospect).toBe(100);
    expect(run(50, { INFILTRATION_BASE_PROGRESS: 0 })).toMatchObject({ prospect: 0, cost: 100, value: -100 });
  });

  it('調略: 解決式の差から。国庫0の費用は100', () => {
    const state = twoSides();
    state.persons.ret = { ...person('b'), role: 'retainer' };
    Object.assign(state.persons.ret.stats, { loyalty: 60, intellect: 40 });
    const config = {
      INTRIGUE_SUCCESS_MARGIN: 0, INTRIGUE_LOYALTY_DROP: 30, INTRIGUE_SUPPLY_COST: 20,
      INTRIGUE_EXPOSED_EXHAUSTION_GAIN: 10,
    };
    const o = offer({ means: 'intrigue', kind: 'person', target: 'ret', agent: '' });
    expect(value(state, config, o)).toMatchObject({ contribution: 30, prospect: 50, cost: 20, risk: 5, value: -10 });
    state.factions.a.treasury_supply = 0;
    expect(value(state, config, o).cost).toBe(100);
  });

  it.each([
    ['2つとも', true, true, 53, 3], ['共通の敵のみ', true, false, 33, 0],
    ['隣接の脅威のみ', false, true, 13, 0], ['なし', false, false, 0, 0],
  ] as const)('同盟（%s）: 公に見える動機と関係だけから見込みを出す', (_, common, adjacent, plain, hostile) => {
    const state = twoSides();
    state.regions = {
      r1: region('a', []), r2: region('b', adjacent ? ['r3'] : []),
      r3: region('e', adjacent ? ['r2'] : [], { mobilizable_troops: 5000 }),
    };
    state.factions.e = faction('head_e');
    state.persons.head_e = person('e');
    state.relations = [
      ...(common || adjacent ? [{ between: ['b', 'e'], kind: 'war' }] : []),
      ...(common ? [{ between: ['a', 'e'], kind: 'war' }] : []),
    ];
    const config = { REGENCY_DEFAULT_STAT: 30, ALLIANCE_ACCEPT_THRESHOLD: 80 };
    const o = offer({ means: 'alliance', kind: 'faction', target: 'b', agent: '' });
    expect(value(state, config, o)).toMatchObject({ prospect: plain, cost: 0, risk: 0, contribution: 25 });
    // 相手の能力は読まない
    state.persons.head_b.stats.politics = 100;
    expect(value(state, config, o).prospect).toBe(plain);
    state.relations.push({ between: ['a', 'b'], kind: 'hostile' });
    expect(value(state, config, o).prospect).toBe(hostile);
  });

  it('同点は 手段 → 既存の点 → 対象の種類 → 対象ID → 出発地か工作員', () => {
    const valued = (means: MeansOffer['means'], kind: MeansOffer['kind'], target: string, score: number,
      agent = '', v = 5): Valued => ({
      means, kind, target, score, agent,
      detail: { contribution: 0, prospect: 0, cost: 0, risk: 0, failure: 0, excused: 0, value: v },
    });
    const expected = [
      valued('alliance', 'faction', 'z', 0, '', 6),
      valued('invasion', 'region', 'r', 1),
      valued('infiltration', 'region', 'r', 1),
      valued('intrigue', 'person', 'p', 9),
      valued('intrigue', 'person', 'p', 1),
      valued('intrigue', 'person', 'q', 1),
      valued('intrigue', 'region', 'a', 1),
      valued('alliance', 'faction', 'a', 100),
    ];
    expect(rankOffers([...expected].reverse())).toEqual(expected);
  });
});

/** 撃退の場面（調略）に、目標と無関係で忠誠の低い第三勢力の家臣を足す。 */
function withBystander(means: 'intrigue' | 'alliance' = 'intrigue'): StrategyScene {
  const scene = repulseScene(means);
  scene.state.factions.c = faction('head_c');
  scene.state.persons.head_c = person('c');
  scene.state.persons.ret_c = { ...person('c'), role: 'retainer' };
  Object.assign(scene.state.persons.ret_c.stats, { loyalty: 40, intellect: 10, ambition: 30 });
  scene.state.regions.r9 = region('c', []);
  scene.state.relations.push({ between: ['a', 'c'], kind: 'hostile' });
  return scene;
}

describe('選択と排他の範囲', () => {
  it.each(['intrigue', 'alliance'] as const)('撃退の場面（%s）: M0 は侵攻だけ、M1 は別の手段', (means) => {
    for (const config of [MEANS, BOTH]) {
      const [m0, m1] = play(repulseScene(means), config).ofA;
      expect(m0).toMatchObject({ chosen: ['invasion'], selected: { means: 'invasion', target: 'r2' } });
      expect(m1.chosen).toEqual([means]);
    }
  });

  it('関係しない調略は並行して残り、関係する候補が勝った月は出さない', () => {
    // 調略済みの人物を対象に残し、関係しない首位が M1 にも立つようにする
    const run = play(withBystander(), { ...BOTH, INTRIGUE_SUBVERTED_EXCLUSION: 0 });
    const [m0, m1] = run.ofA;
    // M0: 侵攻が勝ち、負けた調略は関係しない候補を出す
    expect(m0).toMatchObject({
      chosen: ['invasion', 'intrigue'], idle: null,
      means: { intrigue: { state: 'chosen', target: 'ret_c', comparison: { result: 'outbid' } } },
    });
    // M1: 関係する調略が勝ち、関係しない首位は出さない。侵攻は0以下
    expect(m1).toMatchObject({
      chosen: ['intrigue'], selected: { means: 'intrigue' }, displaced: [{ means: 'intrigue', target: 'ret_c' }],
      means: {
        invasion: { state: 'not_worth', comparison: { result: 'not_worth', failure: 45 } },
        intrigue: { state: 'chosen', comparison: { result: 'won' } },
      },
    });
    for (const e of run.ofA) expect(new Set(e.chosen).size).toBe(e.chosen.length);
    const probed = run.means.filter((e) => e.actor === 'a' && e.month === m1.month);
    expect(probed.map((e) => e.kind)).toEqual(['alliance', 'intrigue', 'infiltration']);
    expect(probed[1]).toMatchObject({ selected: true, target: m1.means.intrigue.target });
    expect(run.engine.decisionLog[1].factions.find((f) => f.faction === 'a')!.reason).toBe('not_worth');
    expect(run.invasions.find((e) => e.attacker === 'a' && e.month === m1.month)!.reason).toBe('not_worth');
  });

  it('関係する候補がない手段は比較せず、そのまま出す', () => {
    const [m0] = play(withBystander('alliance'), BOTH).ofA;
    expect(m0.means.intrigue).toMatchObject({ state: 'chosen', target: 'ret_c' });
    expect(m0.means.intrigue).not.toHaveProperty('comparison');
  });

  it('負けて出すものがない手段は outbid になり、decisionProbe に理由が付く', () => {
    const run = play(repulseScene('intrigue'), MEANS);
    const [m0] = run.ofA;
    expect(m0.means.intrigue).toMatchObject({ state: 'outbid', comparison: { result: 'outbid' } });
    expect(run.means.find((e) => e.actor === 'a' && e.kind === 'intrigue'))
      .toMatchObject({ selected: false, compared: 'outbid' });
  });

  it('閾値未満の候補は、評価点が高くても選ばれない', () => {
    const run = decide(ready(), { ...BOTH, INVASION_THRESHOLD: 9999 }, 0, START);
    expect(run.event.means.invasion.state).toBe('declined');
    expect(run.event.selected).toMatchObject({ means: 'intrigue' });
  });

  it('占領された自領の奪回は比較の外', () => {
    const state = ready();
    state.regions.r0 = region('a', ['r1'], { occupier: 'b', garrison: 10 });
    state.regions.r1.neighbors.push('r0');
    const run = decide({ ...state, strategic_goals: [{ faction: 'a', target: 'r2', decided_by: 'head_a', since_month: M }] },
      { ...BOTH, INVASION_THRESHOLD: -999 });
    expect(run.ofA.map((i) => ('target_region' in i ? i.target_region : i.kind))).toContain('r0');
    expect(run.event.means.invasion).not.toHaveProperty('comparison');
    expect(run.event.selected).toMatchObject({ means: 'intrigue' });
  });
});

describe('目標の出どころ', () => {
  const at = (state: State, config: Partial<ConfigValues>) => decide(state, config, 0, START).event;

  it('保持した目標、その月だけの目標、目標なし', () => {
    const state = ready();
    expect(at(state, BOTH)).toMatchObject({ goalSource: 'held', comparisonGoal: 'r2' });
    const monthly = decide(state, MEANS, 0, START);
    expect(monthly.event).toMatchObject({ goalSource: 'monthly', comparisonGoal: 'r2', goal: null });
    expect(monthly.goals).toBeUndefined();
    state.regions.r1.neighbors = [];
    expect(at(state, MEANS)).toMatchObject({ goalSource: 'none', comparisonGoal: null, selected: null });
  });

  it('侵攻が門で止まった月は、保持している目標があるときだけ比べる', () => {
    const state = ready();
    state.factions.a.exhaustion = 70;
    const held = { ...state, strategic_goals: [{ faction: 'a', target: 'r2', decided_by: 'head_a', since_month: M }] };
    const config = { MAX_EXHAUSTION_FOR_INVASION: 50, MAX_EXHAUSTION_FOR_COVERT: 90 };
    expect(decide(held, { ...BOTH, ...config }).event)
      .toMatchObject({ goalSource: 'held', selected: { means: 'intrigue' } });
    expect(decide(held, { ...MEANS, ...config }).event).toMatchObject({ goalSource: 'none' });
  });

  it('無主の地域が目標なら、侵攻と浸透だけが関係する', () => {
    const state = ready();
    state.regions.r2.controller = null;
    const event = at(state, { ...BOTH, INVASION_THRESHOLD: -999 });
    expect(event.comparisonGoal).toBe('r2');
    expect(event.means.intrigue).not.toHaveProperty('comparison');
  });

  it('兵が足りない候補しかない月は、その首位が目標になる', () => {
    const state = ready();
    state.regions.r1.mobilizable_troops = 100;
    expect(at(state, MEANS)).toMatchObject({ goalSource: 'monthly', comparisonGoal: 'r2' });
  });
});

describe('失敗の記録', () => {
  it('翌月45、6か月後25、12か月後0。同じキーは残りに積み、上限100', () => {
    const cfg = new IncidentConfig(MEANS);
    expect([1, 6, 12, 20].map((d) => remainingPoints(failure(), cfg, M + d))).toEqual([45, 25, 0, 0]);
    const ctx = context(repulseScene('intrigue').state);
    const add = () => recordMeansFailure(ctx, {
      faction: 'a', means: 'invasion', target_kind: 'region', target: 'r2', against: 'b', cause: 'defense',
    });
    add();
    ctx.month_index = M + 6;
    add();
    expect(ctx.state.means_failures).toEqual([failure({ month_index: M + 6, points: 75 })]);
    add();
    expect(ctx.state.means_failures![0].points).toBe(100);
  });

  it('失敗点0と仮勢力は記録せず、キーも作らない', () => {
    const none = context(repulseScene('intrigue').state, { MEANS_COMPARISON_ENABLED: 1 });
    recordMeansFailure(none, { faction: 'a', means: 'invasion', target_kind: 'region', target: 'r2', against: 'b', cause: 'defense' });
    expect(none.state).not.toHaveProperty('means_failures');
    const stub = context(repulseScene('alliance').state);
    recordMeansFailure(stub, { faction: 'b', means: 'invasion', target_kind: 'region', target: 'r1', against: 'a', cause: 'defense' });
    expect(stub.state).not.toHaveProperty('means_failures');
  });

  const value = (state: State, month = M + 1, o: Partial<MeansOffer> = {}) => offerValue(state,
    new IncidentConfig(MEANS), month, 'a', {
      means: 'invasion', kind: 'region', target: 'r2', score: 0, agent: 'r1',
      force: { troops: 300, attack: 300, effVisible: 200 }, ...o,
    });

  it('cause をまたいで足して上限100。相手・対象・手段が違えば効かない', () => {
    const { state } = repulseScene('intrigue');
    state.means_failures = [failure({ points: 80 }), failure({ cause: 'other', points: 80 })];
    expect(value(state).failure).toBe(100);
    state.means_failures = [failure({ against: 'a' }), failure({ target: 'r1' }),
      failure({ means: 'infiltration', cause: 'other' })];
    expect(value(state).failure).toBe(0);
  });

  it('無主の守備隊への失敗も記録され、効く', () => {
    const { state } = repulseScene('intrigue');
    state.regions.r2.controller = null;
    state.means_failures = [failure({ against: null })];
    expect(() => validateInvariants(state)).not.toThrow();
    expect(value(state).failure).toBe(45);
    expireMeansFailures(context(state, MEANS, M + 1));
    expect(state.means_failures).toHaveLength(1);
  });

  it('守備の観測が有効な間は defense を引かず、観測が消えれば残りが戻る', () => {
    const { state } = repulseScene('intrigue');
    state.means_failures = [failure(), failure({ cause: 'other', points: 20 })];
    state.defense_observations = [{
      attacker: 'a', target: 'r2', defender: 'b', month_index: M, commander: null, modifier: 100,
      deployed: 0, levyAvailable: 0,
    }];
    const cfg = (months: number) => new IncidentConfig({ ...MEANS, INVASION_MEMORY_MONTHS: months });
    const offer: MeansOffer = { means: 'invasion', kind: 'region', target: 'r2', score: 0, agent: 'r1',
      force: { troops: 300, attack: 300, effVisible: 200 } };
    expect(offerValue(state, cfg(12), M + 1, 'a', offer)).toMatchObject({ failure: 18, excused: 45 });
    expect(offerValue(state, cfg(0), M + 1, 'a', offer)).toMatchObject({ failure: 63, excused: 0 });
  });

  it('撃退は1作戦1件の defense になる', () => {
    const run = play(repulseScene('intrigue'), MEANS);
    const first = JSON.parse(run.saved[0]) as Snapshot;
    expect(first.state.means_failures).toEqual([failure({ month_index: START })]);
  });

  it('撃退と同じ戦闘で先客の占領が解けたら残らない', () => {
    const { state } = repulseScene('intrigue');
    state.factions.c = faction('head_c');
    state.persons.head_c = person('c');
    state.persons.cmd_c = { ...person('c'), role: 'retainer', active_campaign_id: 'cmp-occ' };
    state.regions.r9 = region('c', ['r2']);
    state.regions.r2.neighbors.push('r9');
    Object.assign(state.regions.r2, { occupier: 'c', occupying_campaign_id: 'cmp-occ', occupation_months: 1 });
    // 見込みは地形を見ないので出兵し、実際の守りで撃退される。占領軍は損耗で最低兵数を割る
    state.regions.r1.supply_stock = 5000;
    state.regions.r2.terrain = 'fort';
    state.campaigns['cmp-occ'] = {
      attacker: 'c', commander: 'cmd_c', origin: 'r9', target: 'r2', troops_active: 200, supply_carried: 500,
      supply_line_ok: true, phase: 'occupying', contested: false, objective_outcome: 'occupied',
      launch_month: START - 1, last_incident_id: null,
    };
    const engine = new IncidentEngine(state, {
      config: new IncidentConfig({
        ...MEANS, REGION_SCALE_INCOME: 0, INVASION_THRESHOLD: -999, MIN_OCCUPATION_GARRISON: 200, CONSOLIDATION_MONTHS: 12, COMMANDER_DEATH_RISK: 100000,
        TERRAIN_DEFENSE: { plain: 0, hill: 15, mountain: 30, fort: 900 },
      }),
    });
    engine.stepMonth(START);
    expect(engine.chronicle.some((i) => i.outcome.objective_outcome === 'repulsed')).toBe(true);
    expect(engine.state.regions.r2.occupier).toBeNull();
    expect((engine.state.means_failures ?? []).filter((f) => f.against === 'c')).toEqual([]);
  });

  it('調略の失敗と露見、浸透の露見を1件ずつ記録する', () => {
    const { state } = repulseScene('intrigue');
    state.persons.head_a.stats.intellect = 0;
    const ctx = context(state);
    resolveIntrigues(ctx, [{
      kind: 'intrigue', actor_id: 'a', deciding_head_id: 'head_a', target_kind: 'person', target_id: 'ret_b1',
      priority_score: 1,
    }]);
    state.persons.agent = { ...person('a'), role: 'retainer' };
    state.persons.agent.stats.intellect = 0;
    state.persons.head_b.stats.intellect = 100;
    state.infiltrations = {
      'inf-x': {
        actor: 'a', target_region: 'r2', target_faction: 'b', agent: 'agent', progress: 0, phase: 'active',
        start_month: M - 1, months_active: 0, last_incident_id: 'inc-x',
      },
    };
    resolveInfiltrations(ctx, []);
    expect(state.means_failures).toEqual([
      failure({ means: 'intrigue', target_kind: 'person', target: 'ret_b1', cause: 'other' }),
      failure({ means: 'infiltration', cause: 'other' }),
    ]);
  });

  const proposal = (from: string, to: string, extra: Partial<AllianceProposalIntent> = {}): AllianceProposalIntent => ({
    kind: 'alliance', proposer_id: from, deciding_head_id: `head_${from}`, target_id: to, priority_score: 1, ...extra,
  });

  it.each([
    ['片方', [proposal('a', 'b')], ['a>b']],
    ['双方', [proposal('a', 'b'), proposal('b', 'a')], ['a>b', 'b>a']],
    ['予定の打診', [proposal('a', 'b', { scheduled: 's' })], []],
    ['予定と通常の重なり', [proposal('b', 'a', { scheduled: 's' }), proposal('a', 'b')], ['a>b']],
  ] as const)('同盟の拒否（%s）は提案ごとに記録する', (_, proposals, expected) => {
    const state = twoSides();
    state.relations = [];
    // 拒否の記憶（既定で有効、§11-93）は同じ拒否を失敗補正に入れないので、ここでは切る
    const ctx = context(state, { ...MEANS, ALLIANCE_REFUSAL_MEMORY: 0, ALLIANCE_ACCEPT_THRESHOLD: 999 });
    resolveAlliances(ctx, [...proposals], new Set());
    expect((state.means_failures ?? []).map((f) => `${f.faction}>${f.target}`).sort()).toEqual([...expected]);
  });
});

describe('失敗の消去と不変条件', () => {
  it('支配・占領の交替でその場で消え、当主の交替では残る', () => {
    for (const field of ['controller', 'occupier']) {
      const { state } = repulseScene('intrigue');
      state.means_failures = [failure()];
      const ctx = context(state);
      ctx.set(null, 'factions', 'a', 'head', 'ret_b1');
      expect(state.means_failures).toHaveLength(1);
      ctx.set(null, 'regions', 'r2', field, 'a');
      expect(state.means_failures).toEqual([]);
    }
  });

  it('月初に、断絶・所属の変更・相手の交替・残り0を消す。月中は読むときに効かない', () => {
    const run = (edit: (s: State) => void, month = M + 1) => {
      const { state } = repulseScene('intrigue');
      state.means_failures = [failure(),
        failure({ means: 'intrigue', target_kind: 'person', target: 'ret_b1', cause: 'other' })];
      edit(state);
      // 死亡・断絶・交替の直後は、掃除前でも不変条件を満たす
      expect(() => validateInvariants({ ...repulseScene('intrigue').state, means_failures: state.means_failures }))
        .not.toThrow();
      expireMeansFailures(context(state, MEANS, month));
      return state.means_failures!.map((f) => f.means);
    };
    expect(run(() => {})).toEqual(['invasion', 'intrigue']);
    expect(run(() => {}, M + 12)).toEqual([]);
    expect(run((s) => { s.factions.b.exists = false; })).toEqual([]);
    expect(run((s) => { s.persons.ret_b1.alive = false; })).toEqual(['invasion']);
    expect(run((s) => { s.persons.ret_b1.faction = 'a'; })).toEqual(['invasion']);
    expect(run((s) => { s.regions.r2.controller = 'a'; })).toEqual(['intrigue']);
  });

  it('壊れた構造を拒否する', () => {
    const invalid: Partial<MeansFailure>[][] = [
      [{ faction: 'z' }], [{ target: 'z' }], [{ against: 'z' }], [{ means: 'intrigue' }],
      [{ means: 'infiltration' }], [{ points: 0 }], [{ points: 101 }], [{ month_index: 1.5 }],
      [{ means: 'intrigue', target_kind: 'person', target: 'head_b', cause: 'other', against: null }],
      [{}, {}],
    ];
    for (const list of invalid) {
      const { state } = repulseScene('intrigue');
      state.means_failures = list.map((extra) => failure(extra));
      expect(() => validateInvariants(state)).toThrow(InvariantViolationError);
    }
  });

  it('比較が無効か失敗点0で再開すると、キーが消える', () => {
    const state = { ...repulseScene('intrigue').state, means_failures: [failure()] };
    for (const config of [{}, { MEANS_COMPARISON_ENABLED: 1 }]) {
      expect(new IncidentEngine(state, { config: new IncidentConfig(config) }).state)
        .not.toHaveProperty('means_failures');
    }
    expect(new IncidentEngine(state, { config: new IncidentConfig(MEANS) }).state.means_failures).toHaveLength(1);
  });
});

describe('決定性と非干渉', () => {
  it('振幅ありでも、比較の有無で採点の乱数の消費は変わらない', () => {
    const { state } = withBystander();
    for (const config of [MEANS, BOTH]) {
      const goals = config.STRATEGIC_GOAL_ENABLED ?? 0;
      expect(decide(state, config, 20).rng.counters)
        .toEqual(decide(state, { STRATEGIC_GOAL_ENABLED: goals }, 20).rng.counters);
    }
  });

  /** 不足した候補しかない月を含む世界。 */
  const short = (): StrategyScene => {
    const scene = repulseScene('intrigue');
    scene.state.regions.r1.mobilizable_troops = 100;
    return scene;
  };

  it.each([...NAMES, 'short'])('%s: プローブの有無で年代記・判断ログ・最終状態が一致する', (name) => {
    for (const config of [MEANS, BOTH]) {
      const make = SCENES[name] ?? short;
      const off = play(make(), config, false);
      const on = play(make(), config, true);
      expect(canonicalStateHash(on.engine.state)).toBe(canonicalStateHash(off.engine.state));
      expect(on.engine.chronicle).toEqual(off.engine.chronicle);
      expect(on.engine.decisionLog).toEqual(off.engine.decisionLog);
      expect(on.engine.rngCounters).toEqual(off.engine.rngCounters);
    }
  });

  it.each(NAMES)('%s: どの月末の保存から再開しても一致する', (name) => {
    const { engine, saved } = play(SCENES[name](), BOTH);
    for (const text of saved) {
      const resumed = IncidentEngine.fromSnapshot(JSON.parse(text) as Snapshot);
      if (resumed.currentMonth !== engine.currentMonth) resumed.run();
      expect(resumed.state).toEqual(engine.state);
      expect(resumed.chronicle).toEqual(engine.chronicle);
    }
  });

  it.each(NAMES)('%s: 匿名化と時期移動を戻すと一致する', (name) => {
    const run = (state: State, interventions: Intervention[]) => {
      const engine = new IncidentEngine(state, { interventions, config: new IncidentConfig(BOTH) });
      engine.run();
      return { failures: engine.state.means_failures, state: engine.state, events: engine.chronicle };
    };
    const { state, interventions } = SCENES[name]();
    const base = run(state, interventions);
    const anon = anonymizedWorld(state, interventions);
    const renamed = run(anon.world, anon.interventions.map((iv) => (iv.kind === 'set_relation'
      ? { ...iv, between: (iv.between as string[]).map((f) => anon.maps.factions[f]) } : iv)));
    const restored = restoreIds({ failures: renamed.failures, events: renamed.events }, anon.maps);
    expect(stripDisplay(restored.events)).toEqual(stripDisplay(base.events));
    expect(restored.failures).toEqual(base.failures);

    const dated: State = { ...state, period: { start: [1, 1], end: [1, (state.period.end as number) - START + 1] } };
    const moved = timeShiftedWorld(dated, 100, interventions);
    const plain = run(dated, interventions);
    const shifted = run(moved.world, moved.interventions);
    expect(restoreMonths({ failures: shifted.failures, events: shifted.events }))
      .toEqual({ failures: plain.failures, events: plain.events });
  });
});
