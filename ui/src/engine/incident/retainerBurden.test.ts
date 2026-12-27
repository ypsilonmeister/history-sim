/** 家臣団の負担による生前の家督継承（§11-84、Issue #103）を人工世界で調べる。 */
import { describe, expect, it } from 'vitest';
import { anonymizedWorld, restoreIds, restoreMonths, timeShiftedWorld } from '../integration/transforms';
import { IncidentConfig, IncidentEngine, type ConfigValues, type State } from './index';
import * as processes from './processes';
import { expeditionTroops } from './authority';
import { retainerBurden } from './reconcile';
import * as succession from './succession';
import { invasionDecisionMaker } from './state';
import { person, region, START, twoSides } from '../../test-fixtures/twoSides.ts';

const ON = { RETAINER_BURDEN_ENABLED: 1 };

/** a の全所領が荒廃100で帰属の記録がない（負担50、月の積算は +45）。後継は当主より指揮官補正が高い。 */
function burdenWorld(devastation = 100): State {
  const state = twoSides({ r1: { devastation } });
  state.relations = [{ between: ['a', 'b'], kind: 'alliance' }];
  state.factions.a = { ...state.factions.a, heirs: ['heir'], heir_status: 'known' };
  state.persons.heir = { ...person('a'), role: 'retainer', stats: { ...person('a').stats, leadership: 60 } };
  return state;
}

const engineOf = (state: State, options: Partial<ConfigValues> = ON) =>
  new IncidentEngine(state, { config: new IncidentConfig(options) });

function months(engine: IncidentEngine, count: number, from = START) {
  for (let m = from; m < from + count; m++) {
    engine.ctx.month_index = m;
    processes.resolveAbdications(engine.ctx);
  }
  return engine;
}

const load = (engine: IncidentEngine) => engine.state.factions.a.retainer_burden_progress?.load ?? 0;
const abdications = (engine: IncidentEngine) => engine.chronicle.filter((i) => i.kind === 'abdication');

/** 当主と後継の組を支持する家臣2人（個人支持型の条件）。 */
function addSupporters(state: State) {
  for (const id of ['one', 'two']) {
    state.persons[id] = {
      ...person('a'), role: 'retainer',
      retainer_pressure_profile: {
        faction: 'a', independent_authority: true, support: { head: 'head_a', successor: 'heir' },
      },
    };
  }
}

describe('負担型の生前継承（Issue #103）', () => {
  it('無効なら年代記と状態は割合の設定に依らず、入力の積算を消してキーを作らない', () => {
    const world = burdenWorld();
    world.factions.a.retainer_burden_progress = { head: 'head_a', successor: 'heir', load: 90 };
    const base = engineOf(burdenWorld(), {});
    const off = engineOf(world, { RETAINER_BURDEN_UNATTESTED_PERCENT: 100 });
    for (const e of [base, off]) e.run(START, START + 5);
    expect(off.state).toEqual(base.state);
    expect(off.chronicle).toEqual(base.chronicle);
    expect(off.state.factions.a).not.toHaveProperty('retainer_burden_progress');
  });

  it('手計算した月に1回だけ発動し、家督は後継、実権は存命の前当主', () => {
    const engine = months(engineOf(burdenWorld()), 2);
    expect(load(engine)).toBe(90);
    expect(abdications(engine)).toEqual([]);
    months(engine, 4, START + 2);
    expect(abdications(engine)).toHaveLength(1);
    expect(abdications(engine)[0]).toMatchObject({
      month_index: START + 2,
      outcome: { trigger: 'retainer_burden', load: 135, burden: 50, unattested_percent: 50 },
    });
    expect(engine.state.factions.a).toMatchObject({ head: 'heir', de_facto_leader: 'head_a', retainer_burden_progress: null });
    expect(engine.state.persons.head_a).toMatchObject({ alive: true, faction: 'a', role: 'de_facto_leader' });
    expect(invasionDecisionMaker(engine.state, 'a')).toBe('head_a');
  });

  it('遠征の敗北だけでは積み上がらない', () => {
    const state = burdenWorld(0);
    state.relations = [{ between: ['a', 'b'], kind: 'war' }];
    state.regions.r2.garrison = 5000;
    state.persons.head_a.active_campaign_id = 'c1';
    state.campaigns.c1 = {
      attacker: 'a', commander: 'head_a', origin: 'r1', target: 'r2', troops_active: 300, supply_carried: 100,
      supply_line_ok: true, phase: 'marching', contested: false, objective_outcome: null, launch_month: START,
    };
    const engine = engineOf(state);
    engine.ctx.month_index = START;
    processes.resolveCampaignsAndBattles(engine.ctx);
    expect(engine.chronicle.find((i) => i.kind === 'battle')?.outcome.battle_outcome).toBe('defender_victory');
    months(engine, 6, START + 1);
    expect(load(engine)).toBe(0);
    expect(abdications(engine)).toEqual([]);
  });

  it('全所領が当主の直轄なら、荒廃100でも積み上がらない', () => {
    const state = burdenWorld();
    state.regions.r1.resource_holder = { kind: 'head' };
    const engine = months(engineOf(state), 12);
    expect(load(engine)).toBe(0);
    expect(abdications(engine)).toEqual([]);
  });

  it.each([['未成年', { minor: true }, 60], ['同点', {}, 50], ['当主未満', {}, 40]])(
    '後継が%sなら加算しない', (_, extra, leadership) => {
      const state = burdenWorld();
      Object.assign(state.persons.heir, extra, { stats: { ...state.persons.heir.stats, leadership } });
      const engine = months(engineOf(state), 6);
      expect(load(engine)).toBe(0);
      expect(abdications(engine)).toEqual([]);
    });

  it('所領も兵もなければ負担は0', () => {
    const cfg = new IncidentConfig(ON);
    const landless = burdenWorld();
    landless.regions.r1.controller = 'b';
    expect(retainerBurden(landless, cfg, 'a', 'head_a')).toBe(0);
    const empty = burdenWorld();
    empty.regions.r1.garrison = 0;
    expect(retainerBurden(empty, cfg, 'a', 'head_a')).toBe(0);
  });

  it('実権者自身の拠点は遠征では本人分、当主から見た負担では家臣分。端数は最後に丸める', () => {
    const state = burdenWorld(93);
    state.persons.regent = { ...person('a'), role: 'de_facto_leader' };
    state.factions.a.de_facto_leader = 'regent';
    state.regions.r1.resource_bases = ['regent'];
    const cfg = new IncidentConfig({ ...ON, ATTESTED_BASE_PERCENT: 17,
      RETAINER_BURDEN_UNATTESTED_PERCENT: 43, VASSAL_LEVY_WITHHELD_PERCENT: 100 });
    expect(expeditionTroops(state, cfg, 'a', 'r1', 600)).toBe(600);
    // 93 × (17% + 83% × 43%) = 49.0017。家臣分を先に52%へ切り捨てると48になる。
    expect(retainerBurden(state, cfg, 'a', 'head_a')).toBe(49);
    state.factions.a.de_facto_leader = null;
    state.persons.regent.role = 'retainer';
    expect(expeditionTroops(state, cfg, 'a', 'r1', 600)).toBe(498);
    expect(retainerBurden(state, cfg, 'a', 'head_a')).toBe(49);
  });

  it('所領の持ち主・拠点・記録なしを兵で重み付けし、出兵中の兵は支配中の出発地に数える', () => {
    const state = burdenWorld(40);
    Object.assign(state.regions.r1, { garrison: 100, resource_holder: { kind: 'person', person: 'v' } });
    // 拠点: 家臣1人の15% + 残り70%の半分 = 50%
    state.regions.r3 = region('a', [], { garrison: 200, devastation: 60, resource_bases: ['head_a', 'v'] });
    state.regions.r4 = region('a', [], { garrison: 650, devastation: 10 });
    const campaign = {
      attacker: 'a', commander: 'v', target: 'r2', supply_carried: 0, supply_line_ok: true, phase: 'marching',
      contested: false, objective_outcome: null, launch_month: START,
    };
    state.campaigns.c1 = { ...campaign, origin: 'r1', troops_active: 50 };
    state.campaigns.c2 = { ...campaign, origin: 'r2', troops_active: 999 };
    // (150×100×40 + 200×50×60 + 650×50×10) / (100×1000) = 15.25
    expect(retainerBurden(state, new IncidentConfig(ON), 'a', 'head_a')).toBe(15);
  });

  it('指揮中は積算を保って戻ると再開し、組が変わる・死亡・断絶で消える', () => {
    const engine = months(engineOf(burdenWorld()), 1);
    const { state, ctx } = engine;
    state.persons.head_a.active_campaign_id = 'away';
    months(engine, 3, START + 1);
    expect(load(engine)).toBe(45);
    state.persons.head_a.active_campaign_id = null;
    months(engine, 1, START + 4);
    expect(load(engine)).toBe(90);
    state.persons.other = { ...person('a'), role: 'retainer' };
    state.factions.a.heirs = ['other', 'heir'];
    months(engine, 1, START + 5);
    expect(load(engine)).toBe(0); // other は当主と同点

    for (const dead of [['heir'], ['head_a'], ['head_a', 'heir']]) {
      const run = months(engineOf(burdenWorld()), 1);
      run.ctx.month_index = START + 1;
      for (const pid of dead) succession.killPerson(run.ctx, pid, null, 'intervention');
      succession.resolveDeathsAndSuccession(run.ctx);
      expect(run.state.factions.a.retainer_burden_progress).toBeNull();
    }
    expect(ctx.rng.counters).toEqual({});
  });

  it('個人支持型を先に判定し、その1か月目は負担の積算を保つ', () => {
    const state = burdenWorld();
    addSupporters(state);
    state.factions.a.retainer_burden_progress = { head: 'head_a', successor: 'heir', load: 90 };
    const engine = months(engineOf(state), 1);
    expect(load(engine)).toBe(90);
    expect(abdications(engine)).toEqual([]);
    months(engine, 3, START + 1);
    expect(abdications(engine).map((i) => i.outcome.trigger)).toEqual(['retainer_pressure']);
    expect(engine.state.factions.a.retainer_burden_progress).toBeNull();
  });

  it('負担型と先例型が同じ月に成立すれば負担型の1件だけ', () => {
    const state = burdenWorld();
    const precedent = { basis: 'model', evidence_type: 'unverified', confidence: 'possible', source: 'synthetic' } as const;
    state.factions.a = {
      ...state.factions.a, house: 'house_a',
      retainer_burden_progress: { head: 'head_a', successor: 'heir', load: 90 },
      abdication_progress: { head: 'head_a', successor: 'heir', load: 9999, limit: 10000 },
    };
    state.lineage = {
      houses: { house_a: { prior_split_authority: precedent } },
      memberships: ['head_a', 'heir'].map((pid) => ({ person: pid, house: 'house_a', kind: 'birth' })),
    };
    const engine = months(engineOf(state), 1);
    expect(abdications(engine).map((i) => i.outcome.trigger)).toEqual(['retainer_burden']);
    expect(engine.state.factions.a).toMatchObject({ abdication_progress: null, retainer_burden_progress: null });
  });

  it('保存・再開、匿名化、時間移動、入力順の変更で同じ結果になる', () => {
    const full = engineOf(burdenWorld());
    full.run(START, START + 5);
    expect(abdications(full)).toHaveLength(1);

    const first = engineOf(burdenWorld());
    first.run(START, START + 1);
    expect(load(first)).toBeGreaterThan(0);
    const restored = IncidentEngine.fromSnapshot(first.toSnapshot());
    restored.run(START + 2, START + 5);
    expect(restored.toSnapshot().state).toEqual(full.toSnapshot().state);

    const anon = anonymizedWorld(burdenWorld());
    const renamed = engineOf(anon.world);
    renamed.run(START, START + 5);
    const restoredNames = restoreIds({ state: renamed.state, events: renamed.chronicle }, anon.maps);
    // meta は匿名化そのものが付ける印
    const { meta: _meta, ...names } = restoredNames.state;
    expect({ state: names, events: restoredNames.events }).toEqual({ state: full.state, events: full.chronicle });

    const shifted = engineOf(timeShiftedWorld(burdenWorld()).world);
    shifted.run(START + 1200, START + 1205);
    expect(restoreMonths({ state: shifted.state, events: shifted.chronicle }))
      .toEqual({ state: full.state, events: full.chronicle });

    const world = burdenWorld();
    const reversed = engineOf({
      ...world,
      persons: Object.fromEntries(Object.entries(world.persons).reverse()),
      regions: Object.fromEntries(Object.entries(world.regions).reverse()),
    });
    reversed.run(START, START + 5);
    expect(reversed.chronicle).toEqual(full.chronicle);
  });

  it.each([
    { head: 'head_a', successor: 'heir', load: 0 },
    { head: 'head_a', successor: 'heir', load: 100 },
    { head: 'head_a', successor: 'heir', load: 1.5 },
    { head: 'head_a', successor: 'head_b', load: 10 },
  ])('不正な積算 %o を拒否する', (progress) => {
    const state = burdenWorld();
    state.factions.a.retainer_burden_progress = progress;
    expect(() => engineOf(state)).toThrow(/retainer_burden_progress/);
  });

  it('範囲外と非整数の設定を拒否する', () => {
    for (const options of [
      { RETAINER_BURDEN_ENABLED: 2 }, { RETAINER_BURDEN_ENABLED: 0.5 },
      { RETAINER_BURDEN_UNATTESTED_PERCENT: -1 }, { RETAINER_BURDEN_UNATTESTED_PERCENT: 101 },
      { RETAINER_BURDEN_UNATTESTED_PERCENT: 50.5 },
    ]) expect(() => new IncidentConfig(options)).toThrow(/RETAINER_BURDEN/);
  });
});
