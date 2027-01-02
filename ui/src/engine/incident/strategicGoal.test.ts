/**
 * 攻略目標の維持と判断イベント（Issue #238、§11-75）。人工世界のみ。
 * 振幅0は乱数を引かないので1回の走行で調べる（Issue #162）。
 */
import { describe, expect, it } from 'vitest';
import { goalEndScene, repulseScene, successionScene, waitScene, type StrategyScene } from '../../test-fixtures/strategyScenes.ts';
import { faction, person, region, START, twoSides } from '../../test-fixtures/twoSides.ts';
import {
  anonymizedWorld, restoreIds, restoreMonths, stripDisplay, timeShiftedWorld,
} from '../integration/transforms.ts';
import {
  canonicalStateHash, IncidentConfig, IncidentEngine, IncidentValueError, InvariantViolationError, PurposeRNG,
  validateInvariants, type ConfigValues, type Intervention, type Snapshot, type State,
} from './index.ts';
import { evaluateDecisions } from './processes.ts';
import type { DecisionProbeEvent, InvasionEvaluation, StrategyProbeEvent } from './probes.ts';

const M = 40;
const ON: Partial<ConfigValues> = { STRATEGIC_GOAL_ENABLED: 1 };
const BOTH: Partial<ConfigValues> = { ...ON, INVASION_MEMORY_MONTHS: 12 };
const LOW: Partial<ConfigValues> = { INVASION_THRESHOLD: -999 };

/** a の隣に、b の r2（薄い）と r3（厚い）がある世界。 */
function forked(): State {
  const s = twoSides({ r1: { mobilizable_troops: 800, supply_stock: 300, neighbors: ['r2', 'r3'] } });
  s.period = { start: [1, 1], end: [9, 12] };
  s.relations = [];
  s.factions.a.maintainable_troops = 3000;
  s.regions.r2 = region('b', ['r1'], { garrison: 100 });
  s.regions.r3 = region('b', ['r1'], { garrison: 900 });
  return s;
}

const goalOf = (target: string, decided_by = 'head_a') => ({ faction: 'a', target, decided_by, since_month: M - 3 });

function decide(state: State, overrides: Partial<ConfigValues> = {}, amplitude = 0) {
  const cfg = new IncidentConfig(overrides);
  const rng = new PurposeRNG(0);
  const evaluations: InvasionEvaluation[] = [];
  const events: StrategyProbeEvent[] = [];
  const [intents, trace, goals] = evaluateDecisions(state, cfg, rng, amplitude, M, undefined,
    (c) => { if (c.attacker === 'a') evaluations.push(c); },
    undefined, undefined, undefined, undefined, undefined, (e) => events.push(e));
  return {
    goal: goals?.find((g) => g.faction === 'a'),
    invasion: intents.find((i) => i.kind === 'invasion' || 'attacker_id' in i && i.attacker_id === 'a') as
      { target_region: string; origin_region: string } | undefined,
    entry: trace.find((t) => t.faction === 'a')!,
    event: events.find((e) => e.faction === 'a')!,
    evaluations, events, rng,
  };
}

describe('設定と不変条件', () => {
  it('既定は0で、0/1 以外は拒否する', () => {
    expect(new IncidentConfig().STRATEGIC_GOAL_ENABLED).toBe(0);
    for (const value of [-1, 2, 0.5]) {
      expect(() => new IncidentConfig({ STRATEGIC_GOAL_ENABLED: value })).toThrow(IncidentValueError);
    }
  });

  it('未知の勢力・地域・人物、整数でない月、勢力の重複を拒否する', () => {
    const invalid = [
      [{ ...goalOf('r2'), faction: 'z' }], [goalOf('z')], [goalOf('r2', 'z')],
      [{ ...goalOf('r2'), since_month: 1.5 }], [goalOf('r2'), goalOf('r3')],
    ];
    for (const strategic_goals of invalid) {
      expect(() => validateInvariants({ ...forked(), strategic_goals })).toThrow(InvariantViolationError);
    }
    expect(() => validateInvariants({ ...forked(), strategic_goals: [goalOf('r2')] })).not.toThrow();
  });

  it('目標入りの保存を無効で再開すると、最初の月より前にキーが消え、元は変わらない', () => {
    const state = { ...forked(), strategic_goals: [goalOf('r2')] };
    const engine = new IncidentEngine(state);
    expect(engine.state).not.toHaveProperty('strategic_goals');
    expect(state.strategic_goals).toHaveLength(1);
    const snapshot = new IncidentEngine(state, { config: new IncidentConfig(ON) }).toSnapshot();
    expect(snapshot.state.strategic_goals).toHaveLength(1);
    snapshot.config = { ...new IncidentConfig() };
    expect(IncidentEngine.fromSnapshot(snapshot).state).not.toHaveProperty('strategic_goals');
    expect(snapshot.state.strategic_goals).toHaveLength(1);
  });
});

describe('選択と継続', () => {
  it.each([['閾値を通る月', LOW], ['全候補が閾値未満の月', { INVASION_THRESHOLD: 9999 }]] as const)(
    '%s: 選んだ目標と侵攻は、無効時の首位と一致する', (_, threshold) => {
      const off = decide(forked(), threshold);
      const on = decide(forked(), { ...threshold, ...ON });
      expect(off.event).toMatchObject({ status: 'disabled', goal: null, leader: { target: 'r2' } });
      expect(on.event).toMatchObject({ status: 'selected', goal: { target: 'r2', since_month: M } });
      expect(on.invasion).toEqual(off.invasion);
      expect(on.entry).toEqual(off.entry);
    });

  it('他方の順位が上がっても替えず、他方は not_goal になる', () => {
    const state = { ...forked(), strategic_goals: [goalOf('r3')] };
    const run = decide(state, { ...LOW, ...ON });
    expect(run.event).toMatchObject({ status: 'continued', goal: { target: 'r3', since_month: M - 3 } });
    expect(run.event.leader!.target).toBe('r2');
    expect(run.invasion!.target_region).toBe('r3');
    expect(run.evaluations.find((e) => e.target === 'r2')!.reason).toBe('not_goal');
  });

  it('解除した月に選び直す。占領中は達成にしない', () => {
    const own = { ...forked(), strategic_goals: [goalOf('r3')] };
    own.regions.r3.controller = 'a';
    expect(decide(own, ON).event).toMatchObject({
      ended: { target: 'r3', reason: 'achieved' }, status: 'selected', goal: { target: 'r2' },
    });
    const occupying = { ...forked(), strategic_goals: [goalOf('r3')] };
    occupying.regions.r3.occupier = 'a';
    expect(decide(occupying, ON).event).toMatchObject({
      ended: null, status: 'continued', goal: { target: 'r3' }, blocked: ['self_occupied'],
    });
  });

  it('門で評価に入れない月は目標を保ち、選びも計算し直しもしない', () => {
    const state = { ...forked(), strategic_goals: [goalOf('r3', 'head_b')] };
    state.factions.a.exhaustion = 100;
    const run = decide(state, ON);
    expect(run.goal).toEqual(goalOf('r3', 'head_b'));
    expect(run.event).toMatchObject({ recalculated: false, priority: null, blocked: ['exhausted'] });
    expect(run.event.means.invasion).toEqual({ state: 'gated', gate: 'exhausted' });
    expect(decide({ ...state, strategic_goals: [] }, ON).goal).toBeUndefined();
  });

  it('占領された自領の奪回は、目標が別でも選べる', () => {
    const state = { ...forked(), strategic_goals: [goalOf('r3')] };
    state.regions.r1.neighbors.push('r4');
    state.regions.r4 = region('a', ['r1'], { occupier: 'b', garrison: 0 });
    state.regions.r3.garrison = 5000;
    const run = decide(state, { ...LOW, ...ON });
    expect(run.invasion!.target_region).toBe('r4');
    expect(run.goal!.target).toBe('r3');
  });
});

describe('判断者の交替', () => {
  const changed = (target: string) => ({ ...forked(), strategic_goals: [goalOf(target, 'head_b')] });

  it('首位が別なら替え、同じなら月数だけ数え直す', () => {
    expect(decide(changed('r3'), ON).event).toMatchObject({
      recalculated: true, status: 'selected', ended: { target: 'r3', reason: 'maker_changed' },
      goal: { target: 'r2', decided_by: 'head_a', since_month: M },
    });
    expect(decide(changed('r2'), ON).event).toMatchObject({
      recalculated: true, status: 'continued', ended: null,
      goal: { target: 'r2', decided_by: 'head_a', since_month: M },
    });
  });

  it('自分の占領中と候補0件の月は何も変えず、計算できる月に行う', () => {
    const occupied = changed('r3');
    occupied.regions.r3.occupier = 'a';
    expect(decide(occupied, ON).goal).toEqual(goalOf('r3', 'head_b'));
    const none = decide(changed('r3'), { ...ON, RELATION_GATE: 1 });
    expect(none.goal).toEqual(goalOf('r3', 'head_b'));
    expect(none.event).toMatchObject({ recalculated: false, priority: null, blocked: ['relation_gate'] });
    expect(decide({ ...forked(), strategic_goals: [none.goal!] }, ON).event.recalculated).toBe(true);
  });
});

describe('兵・兵糧が不足する候補', () => {
  /** r1 の隣は r2 だけ。 */
  const single = () => {
    const s = forked();
    delete s.regions.r3;
    s.regions.r1.neighbors = ['r2'];
    return s;
  };
  const cases = [
    ['出発地の兵', 'insufficient_troops', (s: State) => { s.regions.r1.mobilizable_troops = 100; }],
    ['出発地の兵糧', 'insufficient_supply', (s: State) => { s.regions.r1.supply_stock = 0; }],
  ] as const;

  it.each(cases)('%s: ほかに候補がなければ目標になり、出兵しない', (_, why, shrink) => {
    const state = single();
    shrink(state);
    const run = decide(state, { ...LOW, ...ON, REGION_SCALE_INCOME: 0 });
    expect(run.goal!.target).toBe('r2');
    expect(run.invasion).toBeUndefined();
    expect(run.event.priority).toMatchObject({ short: true, passes: false });
    expect(run.event.blocked).toEqual([why]);
    expect(run.event.means.invasion).toEqual({ state: 'no_candidates' });
  });

  // 最小兵数を下回る経路上限は閉鎖と同じ扱いで、兵糧は在庫が足りれば最小量まで積む。
  // このため「経路の上限を掛けた後だけ不足する」組は現行の規則では生じない
  it('最小兵数を下回る経路上限は閉鎖で、目標にならない', () => {
    const state = single();
    state.regions.r1.crossings = { r2: { obstacle: 'none', route: 'mountain_road' } };
    state.regions.r2.crossings = { r1: { obstacle: 'none', route: 'mountain_road' } };
    const run = decide(state, {
      ...LOW, ...ON, ROUTE_PASSAGE_ENABLED: 1,
      ROUTE_TROOP_CAP: { highway: null, mountain_road: 100, trail: 100, no_route: 0, unknown: null },
    });
    expect(run.goal).toBeUndefined();
    expect(run.event.leader).toBeNull();
  });

  it('不足のない候補があれば、点が低くてもそちらを選ぶ', () => {
    const state = forked();
    state.regions.r1.neighbors = ['r3'];
    state.regions.r3.garrison = 5000;
    state.regions.r0 = region('a', ['r2'], { supply_stock: 0, mobilizable_troops: 800 });
    state.regions.r2.neighbors = ['r0'];
    const run = decide(state, { INVASION_THRESHOLD: 9999, ...ON });
    expect(run.goal!.target).toBe('r3');
    expect(run.event.leader!.target).toBe('r3');
  });

  it('同じ地域に両方の出発地があれば、不足のない方を priority に使う', () => {
    const state = single();
    state.regions.r0 = region('a', ['r2'], { supply_stock: 0, mobilizable_troops: 5000 });
    state.regions.r2.neighbors = ['r0', 'r1'];
    expect(decide(state, ON).event.priority).toMatchObject({ origin: 'r1', short: false });
  });

  it('振幅ありでも、不足の採点は乱数を引かない', () => {
    const state = forked();
    state.regions.r0 = region('a', ['r2'], { supply_stock: 0, mobilizable_troops: 800 });
    state.regions.r4 = region('b', ['r0']);
    state.regions.r0.neighbors.push('r4');
    expect(decide(state, ON, 20).rng.counters).toEqual(decide(state, {}, 20).rng.counters);
  });
});

describe('手段と待機の記録', () => {
  it('閾値未満は waited、相手がなければ no_candidates、全部が門なら gated', () => {
    expect(decide(forked(), { INVASION_THRESHOLD: 9999, ALLIANCE_PROPOSE_THRESHOLD: 9999 }).event)
      .toMatchObject({ chosen: [], idle: 'waited', means: { invasion: { state: 'declined' } } });
    const alone = forked();
    alone.regions.r1.neighbors = [];
    expect(decide(alone).event).toMatchObject({
      idle: 'no_candidates', means: { invasion: { state: 'no_candidates' } },
    });
    const stopped = forked();
    Object.assign(stopped.factions.a, { exhaustion: 100, treasury_supply: 0, independent_since_month: M });
    expect(decide(stopped).event).toMatchObject({ idle: 'gated', chosen: [] });
  });

  it('当主が幼少で実権者が成人なら侵攻だけを評価し、ほかは cannot_act', () => {
    const state = forked();
    state.persons.head_a.minor = true;
    state.persons.regent = { ...person('a'), role: 'de_facto_leader' };
    state.factions.a.de_facto_leader = 'regent';
    const { event } = decide(state, LOW);
    expect(event).toMatchObject({ maker: 'regent', chosen: ['invasion'], idle: null });
    for (const kind of ['alliance', 'intrigue', 'infiltration'] as const) {
      expect(event.means[kind]).toEqual({ state: 'gated', gate: 'cannot_act' });
    }
  });

  it('従属の自立は手段に数えない', () => {
    const state = forked();
    state.factions.a.overlord = 'c';
    state.factions.c = faction('head_c');
    state.persons.head_c = person('c');
    const { event } = decide(state, LOW);
    expect(Object.keys(event.means).sort()).toEqual(['alliance', 'infiltration', 'intrigue', 'invasion']);
    expect(event.chosen.every((kind) => kind in event.means)).toBe(true);
  });
});

const SCENES = {
  repulseIntrigue: () => repulseScene('intrigue'),
  repulseAlliance: () => repulseScene('alliance'),
  conquered: () => goalEndScene('conquered'),
  friendly: () => goalEndScene('friendly'),
  cutOff: () => goalEndScene('cut_off'),
  succession: successionScene,
  wait: waitScene,
} satisfies Record<string, () => StrategyScene>;
type SceneName = keyof typeof SCENES;
const NAMES = Object.keys(SCENES) as SceneName[];

function play(state: State, interventions: Intervention[], config: Partial<ConfigValues>, probe: boolean) {
  // 場面は守る側の援軍（§11-99）の無い盤面で組んである。目標維持だけを見るため切る
  const engine = new IncidentEngine(state, { interventions, config: new IncidentConfig({ DEFENSE_RELIEF_ENABLED: 0, ...config }) });
  const events: StrategyProbeEvent[] = [];
  const means: DecisionProbeEvent[] = [];
  const invasions: InvasionEvaluation[] = [];
  engine.ctx.decisionProbe = (e) => { means.push(e); };
  engine.ctx.invasionDecisionProbe = (e) => { invasions.push(e); };
  if (probe) engine.ctx.strategyProbe = (e) => { events.push(e); };
  const saved: string[] = [];
  const { start, end } = engine.state.period;
  for (let m = start as number; m <= (end as number); m++) {
    engine.stepMonth(m);
    saved.push(JSON.stringify(engine.toSnapshot()));
  }
  return { engine, events, means, invasions, saved };
}

const sceneRun = (name: SceneName, config: Partial<ConfigValues> = BOTH, probe = true) => {
  const { state, interventions } = SCENES[name]();
  return play(state, interventions, config, probe);
};
const ofA = (name: SceneName) => sceneRun(name).events.filter((e) => e.faction === 'a');
const targets = (events: StrategyProbeEvent[]) => events.map((e) => e.goal?.target ?? null);
const reasons = (events: StrategyProbeEvent[]) => events.map((e) => e.ended?.reason ?? null);

describe('段階2の場面（併用）', () => {
  it.each(['repulseIntrigue', 'repulseAlliance'] as const)('%s: r2 を保ち、撃退の翌月は侵攻しない', (name) => {
    const [m0, m1] = ofA(name);
    expect(m0).toMatchObject({ status: 'selected', goal: { target: 'r2' }, means: { invasion: { state: 'chosen' } } });
    expect(m1).toMatchObject({ status: 'continued', goal: { target: 'r2' }, means: { invasion: { state: 'declined' } } });
    if (name === 'repulseIntrigue') expect(m1.chosen).toEqual(['intrigue']);
    else expect(m1.idle).toBe('waited');
  });

  it('conquered: 占領中は r2 のまま、M2 に達成して同じ月に r3 を選ぶ', () => {
    const events = ofA('conquered');
    expect(targets(events).slice(0, 4)).toEqual(['r2', 'r2', 'r3', 'r3']);
    expect(reasons(events).slice(0, 4)).toEqual([null, null, 'achieved', null]);
    for (const e of events.slice(2, 4)) expect(e.blocked).toContain('insufficient_troops');
    expect(events.slice(2, 4).flatMap((e) => e.chosen)).not.toContain('invasion');
  });

  it('friendly: M2 に友好化で解除し、目標なし', () => {
    const events = ofA('friendly');
    expect(targets(events)).toEqual(['r2', 'r2', null, null]);
    expect(reasons(events)).toEqual([null, null, 'friendly', null]);
  });

  it('cut_off: M2 に隣接喪失で解除し、M3 に r1', () => {
    const events = ofA('cutOff');
    expect(targets(events)).toEqual(['r2', 'r2', null, 'r1']);
    expect(reasons(events)).toEqual([null, null, 'adjacency_lost', null]);
  });

  it('succession: M3 に heir_a が計算し直し、r2 のまま数え直す', () => {
    const events = ofA('succession');
    expect(events[2]).toMatchObject({ maker: 'head_a', goal: { since_month: START } });
    expect(events[3]).toMatchObject({
      maker: 'heir_a', recalculated: true, goal: { target: 'r2', decided_by: 'heir_a', since_month: START + 3 },
    });
  });

  it('wait: 全期間 r2 のまま待機し、M4 に計算し直す', () => {
    const events = ofA('wait');
    expect(targets(events)).toEqual(Array(6).fill('r2'));
    expect(events.map((e) => e.recalculated)).toEqual([false, false, false, false, true, false]);
    for (const e of events) expect(e.chosen).toEqual([]);
  });
});

describe('読み取り専用と再現性', () => {
  it.each(NAMES)('%s: プローブの有無で結果と既存の記録が変わらず、勢力・月ごとに1件', (name) => {
    for (const config of [{}, BOTH]) {
      const off = sceneRun(name, config, false);
      const on = sceneRun(name, config, true);
      expect(canonicalStateHash(on.engine.state)).toBe(canonicalStateHash(off.engine.state));
      expect(on.engine.chronicle).toEqual(off.engine.chronicle);
      expect(on.engine.rngCounters).toEqual(off.engine.rngCounters);
      expect(on.engine.decisionLog).toEqual(off.engine.decisionLog);
      expect(on.means).toEqual(off.means);
      expect(on.invasions).toEqual(off.invasions);
      const keys = on.events.map((e) => `${e.month}:${e.faction}`);
      expect(new Set(keys).size).toBe(keys.length);
      expect(keys).toEqual([...keys].sort());
    }
  });

  it.each(NAMES)('%s: どの月末の保存から再開しても一致する', (name) => {
    const { engine, saved } = sceneRun(name);
    for (const text of saved) {
      const resumed = IncidentEngine.fromSnapshot(JSON.parse(text) as Snapshot);
      if (resumed.currentMonth !== engine.currentMonth) resumed.run();
      expect(resumed.state).toEqual(engine.state);
      expect(resumed.chronicle).toEqual(engine.chronicle);
    }
  });

  it.each(NAMES)('%s: 匿名化と時期移動を戻すと一致する', (name) => {
    const { state, interventions } = SCENES[name]();
    const base = play(state, interventions, BOTH, false).engine;
    const anon = anonymizedWorld(state, interventions);
    // anonymizedWorld は set_relation の相手を写さないので、ここで写す
    const renamedSteps = anon.interventions.map((iv) => (iv.kind === 'set_relation'
      ? { ...iv, between: (iv.between as string[]).map((f) => anon.maps.factions[f]) } : iv));
    const renamed = play(anon.world, renamedSteps, BOTH, false).engine;
    const restored = restoreIds({ state: renamed.state, events: renamed.chronicle }, anon.maps);
    expect(stripDisplay(restored.events)).toEqual(stripDisplay(base.chronicle));
    expect(restored.state.strategic_goals).toEqual(base.state.strategic_goals);

    // 時期移動は [年, 月] 形式の期間を持つ世界に適用する
    const dated: State = { ...state, period: { start: [1, 1], end: [1, (state.period.end as number) - START + 1] } };
    const moved = timeShiftedWorld(dated, 100, interventions);
    const plain = play0(dated, interventions);
    const shifted = play0(moved.world, moved.interventions);
    expect(restoreMonths(shifted)).toEqual(plain);
  });
});

/** [年, 月] 形式の期間で走らせる。 */
function play0(state: State, interventions: Intervention[]) {
  const engine = new IncidentEngine(state, { interventions, config: new IncidentConfig(BOTH) });
  engine.run();
  return { goals: engine.state.strategic_goals, events: engine.chronicle };
}
