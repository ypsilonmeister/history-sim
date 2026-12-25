/** 求心力（直轄比率）と遠征に出せる兵の上限（§11-85、Issue #63）。人工世界だけを使う。 */
import { describe, expect, it } from 'vitest';
import {
  IncidentConfig, IncidentEngine, IncidentValueError, PurposeRNG,
  type ConfigValues, type InvasionIntent, type Person, type Region, type State,
} from './index.ts';
import { houseCohesion, vassalPercent } from './authority.ts';
import { concentrationShares, evaluateDecisions, resolveConflictsAndLaunch } from './processes.ts';

const START = 12; // 1年1月
const W = (percent: number, extra: Partial<ConfigValues> = {}) =>
  // 後方からの合力（既定で有効、§11-98）は切り、起点の編成だけを見る
  new IncidentConfig({ VASSAL_LEVY_WITHHELD_PERCENT: percent, REAR_LEVY_ENABLED: 0, ...extra });

const person = (faction: string, role = 'lord', stats: Record<string, number> = {}): Person => ({
  alive: true, faction, role, active_campaign_id: null,
  stats: { ambition: 50, leadership: 50, valor: 50, intellect: 50, politics: 50, loyalty: 80, ...stats },
});
const region = (controller: string, neighbors: string[], extra: Partial<Region> = {}): Region => ({
  controller, occupier: null, occupying_campaign_id: null, occupation_months: 0, neighbors, terrain: 'plain',
  population: 10000, kokudaka: 3000, devastation: 0, garrison: 400, mobilizable_troops: 400, supply_stock: 500,
  ...extra,
});
const faction = (head: string) => ({
  exists: true, status: 'active', head, heir_status: 'unknown', treasury_supply: 500, maintainable_troops: 5000,
  exhaustion: 0,
});

/** 勢力 a（起点 r1 に家臣の拠点2つ、r3 は記録なし）と、守りの薄い勢力 b（r2）。 */
function world(): State {
  return {
    period: { start: [1, 1], end: [3, 12] },
    factions: { a: faction('head_a'), b: faction('head_b') },
    persons: {
      head_a: person('a', 'head', { ambition: 90, leadership: 80 }),
      v1: person('a'), v2: person('a'),
      head_b: person('b', 'head', { ambition: 0, leadership: 0, intellect: 0 }),
    },
    regions: {
      r1: region('a', ['r2', 'r3'], { resource_bases: ['v1', 'v2'] }),
      r2: region('b', ['r1'], { garrison: 50, mobilizable_troops: 0 }),
      r3: region('a', ['r1']),
    },
    relations: [{ between: ['a', 'b'], kind: 'war' }],
    campaigns: {},
  };
}

const intent = (troops: number): InvasionIntent => ({
  kind: 'invasion', attacker_id: 'a', deciding_head_id: 'head_a', commander_id: 'head_a',
  origin_region: 'r1', target_region: 'r2', troops_requested: troops, supply_requested: 100, priority_score: 100,
});

const launch = (state: State, config: IncidentConfig, troops: number) => {
  const engine = new IncidentEngine(state, { config });
  engine.ctx.month_index = START;
  resolveConflictsAndLaunch(engine.ctx, [intent(troops)]);
  return engine;
};
const troopsOf = (engine: IncidentEngine) => engine.chronicle
  .filter((i) => i.kind === 'invasion_launched').map((i) => i.outcome.troops);
const decide = (state: State, config: IncidentConfig) =>
  evaluateDecisions(state, config, new PurposeRNG(0), 0, START);

describe('遠征に出せる兵の上限（§11-85）', () => {
  it('既定は0で、編成プールは帰属記録の有無によらない', () => {
    const cfg = new IncidentConfig({ CONCENTRATION: 1 });
    expect(cfg.VASSAL_LEVY_WITHHELD_PERCENT).toBe(0);
    const bare = world();
    delete bare.regions.r1.resource_bases;
    expect(concentrationShares(world(), cfg, 'a', 'r1')).toStrictEqual(concentrationShares(bare, cfg, 'a', 'r1'));
    expect(concentrationShares(world(), cfg, 'a', 'r1')).toStrictEqual([['r1', 300], ['r3', 300]]);
  });

  it('拠点の家臣の分だけ寄せ分が減る', () => {
    expect(concentrationShares(world(), W(100), 'a', 'r1')).toStrictEqual([['r1', 210]]);
    expect(concentrationShares(world(), W(50), 'a', 'r1')).toStrictEqual([['r1', 255]]);
  });

  it('家臣の resource_holder の地域は不参加100で0、当主のものは不変', () => {
    const s = world();
    s.regions.r1.resource_holder = { kind: 'person', person: 'v1' };
    expect(concentrationShares(s, W(100), 'a', 'r1')).toStrictEqual([['r1', 0]]);
    s.regions.r1.resource_holder = { kind: 'head' };
    expect(concentrationShares(s, W(100), 'a', 'r1')).toStrictEqual([['r1', 300]]);
  });

  it('記録の無い地域と、侵攻の判断者自身の拠点は引かない', () => {
    expect(concentrationShares(world(), W(100), 'a', 'r3')).toStrictEqual([['r3', 300]]);
    const s = world();
    s.regions.r1.resource_bases = ['head_a', 'v1'];
    expect(concentrationShares(s, W(100), 'a', 'r1')).toStrictEqual([['r1', 255]]);
  });

  it('houseCohesion は帰属不明を両側に寄せた両端を返し、全量既知なら一致し、総兵0は null', () => {
    const s = world();
    delete (s.regions as Record<string, Region>).r3;
    s.regions.r1.neighbors = ['r2'];
    const cfg = new IncidentConfig();
    expect(houseCohesion(s, cfg, 'a')).toEqual({ lower: 0, upper: 70 });
    s.regions.r1.resource_holder = { kind: 'head' };
    expect(houseCohesion(s, cfg, 'a')).toEqual({ lower: 100, upper: 100 });
    Object.assign(s.regions.r1, { garrison: 0, mobilizable_troops: 0 });
    expect(houseCohesion(s, cfg, 'a')).toBeNull();
  });

  it('上限で最低兵数200を割る起点からは出兵の候補が出ない', () => {
    const s = world();
    s.regions.r1.mobilizable_troops = 300; // floor(225 * 70%) = 157
    s.regions.r3.neighbors = [];
    const chosen = (percent: number) => decide(s, W(percent))[1].find((e) => e.faction === 'a')!.reason;
    expect(chosen(0)).toBe('invade');
    expect(chosen(100)).toBe('no_candidate');
  });

  it('守備側の兵数と戦闘結果は設定によらない', () => {
    const s = world();
    s.factions.a.exhaustion = 100; // a は攻めない
    Object.assign(s.persons.head_b.stats, { ambition: 100, leadership: 90 });
    Object.assign(s.regions.r1, { garrison: 100 });
    Object.assign(s.regions.r2, { garrison: 500, mobilizable_troops: 2000, supply_stock: 900 });
    const run = (percent: number) => {
      const engine = new IncidentEngine(s, { config: W(percent) });
      for (let m = START; m < START + 3; m++) engine.stepMonth(m);
      return engine.chronicle;
    };
    const battles = run(0).filter((i) => i.kind === 'battle');
    expect(battles.length).toBeGreaterThan(0);
    expect(run(100)).toStrictEqual(run(0));
  });

  it('CONCENTRATION=1 では起点と隣接に別々の割合が掛かり、引き落としの合計が出兵数になる', () => {
    const s = world();
    s.regions.r3.resource_bases = ['v1'];
    const cfg = W(100, { CONCENTRATION: 1 });
    expect(concentrationShares(s, cfg, 'a', 'r1')).toStrictEqual([['r1', 210], ['r3', 255]]);
    const engine = launch(s, cfg, 465);
    expect(troopsOf(engine)).toStrictEqual([465]);
    expect([engine.state.regions.r1.mobilizable_troops, engine.state.regions.r3.mobilizable_troops])
      .toStrictEqual([190, 145]);
  });

  it('範囲外・非整数の設定を拒否する', () => {
    for (const bad of [-1, 101, 50.5]) expect(() => W(bad)).toThrow(/VASSAL_LEVY_WITHHELD_PERCENT/);
    expect(() => W(0)).not.toThrow();
    expect(() => W(100)).not.toThrow();
  });

  it.each([
    [250, [], 250], // 上限 floor(250 * 70%) = 175 < 200。兵は動かない
    [320, [210], 110], // 上限224。要求どおり
  ])('判断の後に兵が %i へ減ると、出兵時の兵から上限を計算し直す', (troops, launched, left) => {
    const engine = new IncidentEngine(world(), {
      // 徴募と守備の補充を止め、判断時の出撃可能兵を400に固定する
      config: W(100, { MAX_MONTHLY_RECRUIT: 0, MAX_MONTHLY_GARRISON_REINFORCE: 0 }),
      interventions: [{
        month_index: START, kind: 'set_resource', target_type: 'region', target_id: 'r1',
        field: 'mobilizable_troops', value: troops,
      }],
    });
    engine.stepMonth(START);
    expect(troopsOf(engine)).toStrictEqual(launched);
    // 出兵の後に予備兵の補充があるので、引き落としは年代記で確かめる
    const record = engine.chronicle.find((i) => i.kind === (launched.length ? 'invasion_launched' : 'intent_rejected'))!;
    if (launched.length) {
      const diff = record.state_diffs.find((d) => d.path === 'regions.r1.mobilizable_troops')!;
      expect(diff.after).toBe(left);
    } else {
      expect(record.outcome.reason).toBe('insufficient_resources');
      expect(record.state_diffs).toStrictEqual([]);
    }
  });

  it('帰属記録の無い地域では、出兵割合を掛けた寄せ分を出兵時の上限にしない', () => {
    const s = world();
    delete s.regions.r1.resource_bases;
    s.regions.r1.mobilizable_troops = 350;
    expect(troopsOf(launch(s, W(100), 300))).toStrictEqual([300]);
  });

  it('判断者がいなければ割合は0、拠点の合計が100を超える入力は例外', () => {
    const r1 = world().regions.r1;
    expect(vassalPercent('r1', r1, null, new IncidentConfig())).toBe(0);
    expect(vassalPercent('r1', r1, 'head_a', new IncidentConfig())).toBe(30);
    expect(() => vassalPercent('r1', r1, 'head_a', new IncidentConfig({ ATTESTED_BASE_PERCENT: 60 })))
      .toThrow(IncidentValueError);
  });

  it('仮勢力の予定の出兵は、拠点の記録があっても変わらない', () => {
    const s = world();
    s.factions.a = {
      ...s.factions.a, maintainable_troops: 0, name: '試験',
      stub: {
        replace_with: '本データのバッチ',
        schedule: [{ id: 'e1', month_index: START, action: 'invade', origin: 'r1', target: 'r2' }],
      },
    } as State['factions'][string];
    const run = (percent: number) => {
      const engine = new IncidentEngine(s, { config: W(percent) });
      engine.stepMonth(START);
      return troopsOf(engine);
    };
    expect(run(0).length).toBe(1);
    expect(run(100)).toStrictEqual(run(0));
  });

  it('cohesion は候補を評価した記録にだけ付き、既定ではキーが無い', () => {
    const entryOf = (s: State, percent: number, fid = 'a') => decide(s, W(percent))[1].find((e) => e.faction === fid)!;
    expect(entryOf(world(), 100).cohesion).toEqual(houseCohesion(world(), new IncidentConfig(), 'a'));
    expect(entryOf(world(), 0)).not.toHaveProperty('cohesion');

    const none = world();
    none.regions.r1.neighbors = [];
    none.regions.r3.neighbors = [];
    expect(entryOf(none, 100).reason).toBe('no_candidate');
    expect(entryOf(none, 100).cohesion).toBeDefined();

    const early = world();
    early.factions.a.exhaustion = 100;
    expect(entryOf(early, 100).reason).toBe('exhausted');
    expect(entryOf(early, 100)).not.toHaveProperty('cohesion');

    const empty = world();
    for (const r of Object.values(empty.regions)) {
      if (r.controller === 'a') Object.assign(r, { garrison: 0, mobilizable_troops: 0 });
    }
    expect(entryOf(empty, 100).reason).toBe('no_candidate');
    expect(entryOf(empty, 100)).not.toHaveProperty('cohesion');
  });
});
