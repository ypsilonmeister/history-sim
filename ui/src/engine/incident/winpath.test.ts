/** 非消耗の勝利経路: 後方からの合力と攻囲（Issue #32、DESIGN_11 §11-90）。人工世界のみ。 */
import { describe, expect, it } from 'vitest';
import {
  IncidentConfig, IncidentEngine, IncidentValueError, validateInvariants, type ConfigValues, type Region, type State,
} from './index.ts';
import { advanceEconomyAndSupply, defenseRelief, reliefLosses, resolveCampaignsAndBattles, resolveConflictsAndLaunch } from './processes.ts';
import { resolveInfiltrations, resolveVassalIndependence } from './repertoire.ts';
import { distributeFaction, retireFaction } from './succession.ts';
import { person, region, START, twoSides } from '../../test-fixtures/twoSides.ts';

/** a は r0（後方）と r1（前線の起点）、b は r2（目標）と r3（その後背）。 */
function world(overrides: Record<string, Partial<Region>> = {}): State {
  const state = twoSides();
  state.regions = {
    r0: region('a', ['r1'], { mobilizable_troops: 400, garrison: 200, ...overrides.r0 }),
    r1: region('a', ['r0', 'r2'], { mobilizable_troops: 400, supply_stock: 500, ...overrides.r1 }),
    r2: region('b', ['r1', 'r3'], { garrison: 500, supply_stock: 300, ...overrides.r2 }),
    r3: region('b', ['r2'], { garrison: 100, ...overrides.r3 }),
  };
  return state;
}

function engineOf(state: State, config: Partial<ConfigValues>) {
  const engine = new IncidentEngine(state, { config: new IncidentConfig(config) });
  engine.ctx.month_index = START;
  return engine;
}

function launch(engine: IncidentEngine, troops = 300) {
  resolveConflictsAndLaunch(engine.ctx, [{
    attacker_id: 'a', deciding_head_id: 'head_a', commander_id: 'head_a', origin_region: 'r1', target_region: 'r2',
    troops_requested: troops, supply_requested: 40, priority_score: 200,
  }]);
  return Object.values(engine.state.campaigns)[0];
}

/** 進軍中の 600 人。守備500人には野戦で勝つが、1戦では占領できない。 */
function besiegeable(overrides: Record<string, Partial<Region>> = {}, troops = 1200): State {
  const state = world(overrides);
  state.persons.head_a.stats.leadership = 100;
  state.campaigns.c1 = {
    attacker: 'a', commander: 'head_a', origin: 'r1', target: 'r2', troops_active: troops, supply_carried: 500,
    supply_line_ok: true, phase: 'marching', contested: false, objective_outcome: null, launch_month: START,
  };
  state.persons.head_a.active_campaign_id = 'c1';
  return state;
}

/** 翌月の兵糧の消費と合戦・攻囲。 */
function step(engine: IncidentEngine) {
  engine.ctx.month_index += 1;
  advanceEconomyAndSupply(engine.ctx);
  resolveCampaignsAndBattles(engine.ctx);
  validateInvariants(engine.state);
}

const kinds = (engine: IncidentEngine) => engine.chronicle.map((i) => i.kind);

describe('設定', () => {
  it('既定は合力・攻囲（最小1・比率75）・籠城の兵糧が有効。不正な値と集中との併用を拒否する', () => {
    expect(new IncidentConfig()).toMatchObject({ REAR_LEVY_ENABLED: 1, SIEGE_MONTHS: 1, SIEGE_GARRISON_RATIO: 75, SIEGE_SUPPLY_ENABLED: 1 });
    expect(new IncidentConfig({ CONCENTRATION: 1 }).REAR_LEVY_ENABLED).toBe(0);
    const ease = new IncidentConfig().REAR_LEVY_EASE_PERCENT;
    const invalid: Partial<ConfigValues>[] = [
      { REAR_LEVY_ENABLED: 2 }, { SIEGE_MONTHS: -1 }, { SIEGE_MONTHS: 0.5 },
      { SIEGE_GARRISON_RATIO: -1 }, { SIEGE_GARRISON_RATIO: 0.5 }, { SIEGE_SUPPLY_ENABLED: 2 },
      { REAR_LEVY_ENABLED: 1, CONCENTRATION: 1 },
      { REAR_LEVY_EASE_PERCENT: { ...ease, hill: 101 } }, { REAR_LEVY_EASE_PERCENT: { ...ease, hill: 0.5 } },
      { REAR_LEVY_EASE_PERCENT: { plain: 100 } },
    ];
    for (const bad of invalid) {
      expect(() => new IncidentConfig(bad)).toThrow(IncidentValueError);
    }
  });
});

describe('後方からの合力', () => {
  const REAR = { REAR_LEVY_ENABLED: 1 };

  it('内地の動員可能兵と守備兵を寄せ、掌握限度で止め、記録する', () => {
    const engine = engineOf(world(), REAR);
    const c = launch(engine);
    // 掌握限度 50×12=600、起点 300。寄せ分は 300+150 だが残りの 300 まで（動員可能兵から）
    expect(c.troops_active).toBe(600);
    expect(c.rear_levy).toStrictEqual({ total: 600, sources: [['r0', 300]] });
    expect(engine.state.regions.r0).toMatchObject({ mobilizable_troops: 100, garrison: 200 });
    expect(engine.state.regions.r1.mobilizable_troops).toBe(100);
  });

  it('上限に余りがあれば守備兵も寄せる', () => {
    const state = world();
    state.persons.head_a.stats.leadership = 100;
    const engine = engineOf(state, REAR);
    expect(launch(engine).troops_active).toBe(750);
    expect(engine.state.regions.r0).toMatchObject({ mobilizable_troops: 100, garrison: 50 });
  });

  it.each([
    ['敵に接する', { r0: { neighbors: ['r1', 'r3'] } }],
    ['寄せ元が私領', { r0: { resource_holder: { kind: 'person', person: 'vassal_a' } as const } }],
    ['起点が私領', { r1: { resource_holder: { kind: 'person', person: 'vassal_a' } as const } }],
  ])('%s地域からは寄せない', (_, overrides) => {
    const state = world(overrides);
    state.persons.vassal_a = { ...person('a'), role: 'retainer' };
    const c = launch(engineOf(state, REAR));
    expect(c.troops_active).toBe(300);
    expect(c.rear_levy).toBeUndefined();
  });

  it('無効なら寄せない', () => {
    expect(launch(engineOf(world(), { REAR_LEVY_ENABLED: 0 })).troops_active).toBe(300);
  });

  // 寄せ元 r0 は動員400・守備200、COMMIT_RATIO 75%。平地なら 300+150=450
  it.each<[string, Partial<Region>, Partial<Region>, number]>([
    ['平地どうし', {}, {}, 450],
    ['街道', { crossings: { r1: { obstacle: 'none', route: 'highway' } } }, {}, 450],
    ['寄せ元が丘陵', { terrain: 'hill' }, {}, 337],
    ['起点が丘陵', {}, { terrain: 'hill' }, 337],
    ['川', { crossings: { r1: 'river' } }, {}, 337],
    ['丘陵と川は重ねない', { terrain: 'hill', crossings: { r1: 'river' } }, {}, 337],
    ['山地', { terrain: 'mountain' }, {}, 0],
    ['峠', { crossings: { r1: 'pass' } }, {}, 0],
    ['山道', { crossings: { r1: { obstacle: 'none', route: 'mountain_road' } } }, {}, 0],
    ['丘陵と峠は小さいほう', { terrain: 'hill', crossings: { r1: 'pass' } }, {}, 0],
    ['経路なし', { crossings: { r1: { obstacle: 'none', route: 'no_route' } } }, {}, 0],
  ])('動かしやすさ（§11-98）: %s', (_, r0, r1, rear) => {
    // 辺の記録は両側で同じ
    const back = r0.crossings ? { crossings: { r0: r0.crossings.r1 } } : {};
    const state = world({ r0, r1: { ...r1, ...back } });
    state.persons.head_a.stats.leadership = 100;
    expect(launch(engineOf(state, REAR)).troops_active).toBe(300 + rear);
  });

  it('損耗の人口と帰還兵を、出した地域へ人数比で分ける', () => {
    const engine = engineOf(world({ r2: { garrison: 3000 } }), REAR);
    launch(engine);
    const before = structuredClone(engine.state.regions);
    resolveCampaignsAndBattles(engine.ctx);
    const battle = engine.chronicle.find((i) => i.kind === 'battle')!;
    const lost = battle.outcome.attacker_losses as number;
    const rearLost = Math.floor(lost / 2);
    const { r0, r1 } = engine.state.regions;
    expect(before.r0.population - r0.population).toBe(rearLost);
    expect(before.r1.population - r1.population).toBe(lost - rearLost);
    const back = Math.floor((600 - lost) / 2);
    expect(r0.mobilizable_troops - before.r0.mobilizable_troops).toBe(back);
    expect(r1.mobilizable_troops - before.r1.mobilizable_troops).toBe(600 - lost - back);
  });
});

describe('攻囲', () => {
  // 攻囲だけを見るため、合戦に駆けつける援軍（§11-99）は切る。固定月数テストでは比率係数を 0 にする
  const SIEGE = { SIEGE_MONTHS: 2, SIEGE_GARRISON_RATIO: 0, DEFENSE_RELIEF_ENABLED: 0 };

  it('無効なら、勝っても占領できずに退く', () => {
    const engine = engineOf(besiegeable(), { SIEGE_MONTHS: 0 });
    resolveCampaignsAndBattles(engine.ctx);
    expect(engine.state.campaigns.c1.objective_outcome).toBe('failed_garrison_held');
    expect(engine.state.campaigns.c1.phase).toBe('retreated');
  });

  it('SIEGE_GARRISON_RATIO が正のとき、守備兵/攻囲兵の比に比例して開城月数が延びる', () => {
    // 攻囲開始後に守備200・攻囲兵1000なら floor(200 * 15 / 1000) = 3 か月
    const engine = engineOf(besiegeable(), { SIEGE_MONTHS: 1, SIEGE_GARRISON_RATIO: 15, DEFENSE_RELIEF_ENABLED: 0 });
    resolveCampaignsAndBattles(engine.ctx);
    expect(engine.state.campaigns.c1.phase).toBe('besieging');
    engine.state.regions.r2.garrison = 200;
    engine.state.campaigns.c1.troops_active = 1000;
    step(engine);
    step(engine);
    expect(engine.state.campaigns.c1).toMatchObject({ phase: 'besieging', siege_months: 2 });
    step(engine);
    expect(kinds(engine)).toContain('siege_surrendered');
    expect(engine.state.campaigns.c1).toMatchObject({ phase: 'occupying', siege_months: 3 });
  });

  it('SIEGE_SUPPLY_ENABLED が1なら、守備兵が蓄えを食べ、尽きた月に開城する。0 なら蓄えは減らない', () => {
    const run = (enabled: number) => {
      const engine = engineOf(besiegeable(), { ...SIEGE, SIEGE_MONTHS: 12, SIEGE_SUPPLY_ENABLED: enabled });
      resolveCampaignsAndBattles(engine.ctx);
      engine.state.regions.r2.garrison = 200;
      engine.state.regions.r2.supply_stock = 25;
      engine.state.campaigns.c1.troops_active = 1000;
      const stocks = [1, 2, 3].map(() => { step(engine); return engine.state.regions.r2.supply_stock; });
      return { engine, stocks };
    };
    // 200人 × 5/100 = 月10。25 → 15 → 5 → 0
    const on = run(1);
    expect(on.stocks).toEqual([15, 5, 0]);
    expect(kinds(on.engine)).toContain('siege_surrendered');
    expect(on.engine.state.campaigns.c1).toMatchObject({ phase: 'occupying', siege_months: 3 });
    const off = run(0);
    expect(off.stocks).toEqual([25, 25, 25]);
    expect(off.engine.state.campaigns.c1).toMatchObject({ phase: 'besieging', siege_months: 3 });
  });

  describe('SIEGE_BASE_TURN_ENABLED（#280）', () => {
    const TURN = { ...SIEGE, SIEGE_MONTHS: 3, SIEGE_BASE_TURN_ENABLED: 1, ATTESTED_BASE_PERCENT: 15 };
    /** r2 に拠点を持つ b の家臣3人（忠誠 60・50・70）。head_b の子 son は一門。 */
    const held = (bases = ['low', 'mid', 'son']) => {
      const state = besiegeable();
      for (const [pid, loyalty] of [['mid', 60], ['low', 50], ['son', 10]] as const) {
        state.persons[pid] = { ...structuredClone(state.persons.head_b), name: pid, role: 'retainer' };
        state.persons[pid].stats.loyalty = loyalty;
      }
      state.factions.b.heirs = ['son'];
      state.lineage = { ...state.lineage, parentage: { son: { father: 'head_b' } } };
      state.regions.r2.resource_bases = bases;
      return state;
    };
    const begin = (state: State, config: Partial<ConfigValues>) => {
      const engine = engineOf(state, config);
      resolveCampaignsAndBattles(engine.ctx);
      engine.state.regions.r2.garrison = 200;
      engine.state.campaigns.c1.troops_active = 1000;
      return engine;
    };
    const turned = (engine: IncidentEngine) => engine.chronicle.filter((i) => i.kind === 'siege_base_turned');

    it('既定で有効。0 なら誰も付かない', () => {
      expect(new IncidentConfig().SIEGE_BASE_TURN_ENABLED).toBe(1);
      const engine = begin(held(), { ...TURN, SIEGE_BASE_TURN_ENABLED: 0 });
      step(engine);
      expect(turned(engine)).toEqual([]);
      expect(engine.state.regions.r2.garrison).toBe(200);
    });

    it('囲んだ月は動かず、翌月から忠誠の低い順に1人ずつ、兵の総数を変えずに付く。一門は動かない', () => {
      const engine = begin(held(), TURN);
      expect(turned(engine)).toEqual([]);
      step(engine);
      // 200 の 15% = 30
      expect(engine.state.persons.low).toMatchObject({ faction: 'a', role: 'retainer' });
      expect(engine.state.regions.r2).toMatchObject({ garrison: 170, resource_bases: ['mid', 'son'] });
      expect(engine.state.campaigns.c1.troops_active).toBe(1030);
      step(engine);
      // 残り 170 は元の 85%。170 * 15 / 85 = 30
      expect(engine.state.regions.r2).toMatchObject({ garrison: 140, resource_bases: ['son'] });
      expect(engine.state.campaigns.c1).toMatchObject({ troops_active: 1060, siege_turned: ['low', 'mid'] });
      step(engine);
      expect(turned(engine).map((i) => i.roles.person)).toEqual(['low', 'mid']);
      expect(engine.state.persons.son.faction).toBe('b');
      validateInvariants(engine.state);
    });

    it('支配が移ると、付いた家臣は拠点の記録を新しい主の下で保つ', () => {
      const engine = begin(held(), TURN);
      for (let i = 0; i < 4; i++) step(engine);
      expect(engine.state.regions.r2).toMatchObject({ controller: 'a', resource_bases: ['low', 'mid'] });
      validateInvariants(engine.state);
    });

    it('拠点の記録がなければ、守備も攻囲軍も変わらない', () => {
      const engine = begin(held([]), TURN);
      step(engine);
      expect(turned(engine)).toEqual([]);
      expect(engine.state.regions.r2.garrison).toBe(200);
    });
  });

  it('優勢なら囲み、月数で開城し、翌月に支配が移る。荒廃は合戦の1回分だけ', () => {
    const engine = engineOf(besiegeable(), SIEGE);
    resolveCampaignsAndBattles(engine.ctx);
    validateInvariants(engine.state);
    expect(engine.state.campaigns.c1).toMatchObject({ phase: 'besieging', siege_months: 0 });
    expect(engine.state.regions.r2.devastation).toBe(10);
    const held = structuredClone(engine.state.regions.r2);
    step(engine);
    expect(engine.state.campaigns.c1).toMatchObject({ phase: 'besieging', siege_months: 1 });
    // 囲まれた地域は生産・徴募・守備の補充をしない。守備兵が食べた分だけ蓄えが減る（e4-0.48）
    const eaten = Math.floor(held.garrison * 5 / 100);
    expect(eaten).toBeGreaterThan(0);
    expect(engine.state.regions.r2).toStrictEqual({ ...held, supply_stock: held.supply_stock - eaten });
    step(engine);
    expect(kinds(engine)).toContain('siege_surrendered');
    expect(engine.state.regions.r2).toMatchObject({ occupier: 'a', controller: 'b', devastation: 10 });
    step(engine);
    expect(engine.state.regions.r2).toMatchObject({ occupier: null, controller: 'a' });
  });

  it('後詰の見込みで優勢がなければ、囲まずに退く', () => {
    const engine = engineOf(besiegeable({ r3: { mobilizable_troops: 4000 } }), SIEGE);
    resolveCampaignsAndBattles(engine.ctx);
    expect(engine.state.campaigns.c1).toMatchObject({ phase: 'retreated', objective_outcome: 'failed_garrison_held' });
    expect(kinds(engine)).not.toContain('siege_lifted');
  });

  it('囲みの途中で優勢を失えば解いて退く。この判定では損耗も荒廃も出ない', () => {
    const engine = engineOf(besiegeable(), SIEGE);
    resolveCampaignsAndBattles(engine.ctx);
    engine.state.regions.r3.mobilizable_troops = 4000;
    const before = structuredClone(engine.state.regions.r2);
    engine.ctx.month_index += 1;
    resolveCampaignsAndBattles(engine.ctx);
    validateInvariants(engine.state);
    expect(kinds(engine)).toContain('siege_lifted');
    expect(engine.state.campaigns.c1).toMatchObject({ phase: 'retreated', objective_outcome: 'siege_lifted' });
    expect(engine.state.regions.r2).toStrictEqual(before);
  });

  it('兵糧が尽きれば解く', () => {
    const state = besiegeable({ r1: { supply_stock: 0, kokudaka: 0 } });
    state.factions.a.treasury_supply = 0;
    state.regions.r0.kokudaka = 0;
    state.campaigns.c1.supply_carried = 75;
    const engine = engineOf(state, SIEGE);
    resolveCampaignsAndBattles(engine.ctx);
    expect(engine.state.campaigns.c1.phase).toBe('besieging');
    step(engine);
    expect(kinds(engine)).toContain('supply_exhausted');
    expect(engine.state.campaigns.c1.phase).toBe('retreated');
  });

  function withThirdParty(allyWithA = false): State {
    const state = besiegeable();
    state.factions.c = { exists: true, status: 'active', head: 'head_c', heir_status: 'known', heirs: [], treasury_supply: 500, maintainable_troops: 2000, exhaustion: 0 };
    state.persons.head_c = { ...person('c'), stats: { ...person('c').stats, leadership: 100, valor: 70, intellect: 70 } };
    state.regions.r4 = region('c', ['r2'], { garrison: 300, mobilizable_troops: 0, supply_stock: 300 });
    state.regions.r2.neighbors.push('r4');
    if (allyWithA) state.relations.push({ between: ['a', 'c'], kind: 'alliance' });
    return state;
  }

  it('攻囲中へ第三者が侵攻すると城守備ではなく攻囲軍と交戦し、撃退されれば攻囲が続く', () => {
    const state = withThirdParty();
    const engine = engineOf(state, SIEGE);
    resolveCampaignsAndBattles(engine.ctx);
    expect(engine.state.campaigns.c1.phase).toBe('besieging');
    const garrisonBefore = engine.state.regions.r2.garrison;

    engine.state.campaigns.c2 = {
      attacker: 'c', commander: 'head_c', origin: 'r4', target: 'r2', troops_active: 300, supply_carried: 500,
      supply_line_ok: true, phase: 'marching', contested: false, objective_outcome: null, launch_month: START + 1,
    };
    engine.state.persons.head_c.active_campaign_id = 'c2';
    step(engine);

    const c2Battle = engine.chronicle.find((i) => i.kind === 'battle' && i.campaign_id === 'c2')!;
    expect(c2Battle.roles).toMatchObject({ attacker: 'c', defender: 'a' });
    expect(c2Battle.outcome).toMatchObject({ battle_outcome: 'defender_victory', objective_outcome: 'repulsed' });
    expect(engine.state.regions.r2.garrison).toBe(garrisonBefore);
    expect(engine.state.campaigns.c1.phase).toBe('besieging');
    expect(engine.state.campaigns.c2.phase).toBe('retreated');
  });

  it('第三者が攻囲軍を破ると攻囲は解けるが、城守備は未交戦のため横取り占領しない', () => {
    const state = withThirdParty();
    state.persons.head_c.stats = { ...state.persons.head_c.stats, leadership: 100, valor: 100, intellect: 100 };
    const engine = engineOf(state, SIEGE);
    resolveCampaignsAndBattles(engine.ctx);
    engine.state.campaigns.c1.troops_active = 500;
    const garrisonBefore = engine.state.regions.r2.garrison;

    engine.state.campaigns.c2 = {
      attacker: 'c', commander: 'head_c', origin: 'r4', target: 'r2', troops_active: 1200, supply_carried: 500,
      supply_line_ok: true, phase: 'marching', contested: false, objective_outcome: null, launch_month: START + 1,
    };
    engine.state.persons.head_c.active_campaign_id = 'c2';
    step(engine);

    const c2Battle = engine.chronicle.find((i) => i.kind === 'battle' && i.campaign_id === 'c2')!;
    expect(c2Battle.roles).toMatchObject({ attacker: 'c', defender: 'a' });
    expect(c2Battle.outcome).toMatchObject({ battle_outcome: 'attacker_victory', objective_outcome: 'failed_garrison_held' });
    const lifted = engine.chronicle.find((i) => i.kind === 'siege_lifted' && i.campaign_id === 'c1')!;
    expect(lifted.outcome).toMatchObject({ reason: 'driven_off' });
    expect(engine.state.campaigns.c1.phase).toBe('retreated');
    expect(engine.state.campaigns.c2.phase).toBe('retreated');
    expect(engine.state.regions.r2).toMatchObject({ controller: 'b', occupier: null, garrison: garrisonBefore });
  });

  it('被攻囲側の救援軍が攻囲軍を破ると、攻囲が解けて守備に合流する', () => {
    const state = besiegeable();
    state.persons.relief_b = { ...person('b'), stats: { ...person('b').stats, leadership: 100, valor: 100, intellect: 100 } };
    const engine = engineOf(state, SIEGE);
    resolveCampaignsAndBattles(engine.ctx);
    engine.state.campaigns.c1.troops_active = 500;
    const garrisonBefore = engine.state.regions.r2.garrison;

    engine.state.campaigns.c2 = {
      attacker: 'b', commander: 'relief_b', origin: 'r3', target: 'r2', troops_active: 1200, supply_carried: 500,
      supply_line_ok: true, phase: 'marching', contested: false, objective_outcome: null, launch_month: START + 1,
    };
    engine.state.persons.relief_b.active_campaign_id = 'c2';
    step(engine);

    const c2Battle = engine.chronicle.find((i) => i.kind === 'battle' && i.campaign_id === 'c2')!;
    expect(c2Battle.roles).toMatchObject({ attacker: 'b', defender: 'a' });
    expect(c2Battle.outcome).toMatchObject({ battle_outcome: 'attacker_victory', objective_outcome: 'liberated' });
    expect(engine.state.campaigns.c1.phase).toBe('retreated');
    expect(engine.state.campaigns.c2.phase).toBe('completed');
    expect(engine.state.regions.r2.garrison).toBeGreaterThan(garrisonBefore);
  });

  it('攻囲軍の同盟勢力が進軍した場合は交戦せず引き揚げ、攻囲は続く', () => {
    const state = withThirdParty(true);
    const engine = engineOf(state, SIEGE);
    resolveCampaignsAndBattles(engine.ctx);

    engine.state.campaigns.c2 = {
      attacker: 'c', commander: 'head_c', origin: 'r4', target: 'r2', troops_active: 500, supply_carried: 500,
      supply_line_ok: true, phase: 'marching', contested: false, objective_outcome: null, launch_month: START + 1,
    };
    engine.state.persons.head_c.active_campaign_id = 'c2';
    step(engine);

    expect(engine.chronicle.filter((i) => i.kind === 'battle' && i.campaign_id === 'c2')).toHaveLength(0);
    expect(engine.state.campaigns.c2).toMatchObject({ phase: 'retreated', objective_outcome: 'aborted_ally_occupied' });
    expect(engine.state.campaigns.c1.phase).toBe('besieging');
  });

  it('自軍攻囲中に浸透が完了すると、攻囲作戦を aborted_ally_occupied で帰還させ、同月の敵侵攻で自領攻囲が残らない（#465、残置OFF対照）', () => {
    const state = besiegeable();
    state.persons.agent_a = { ...person('a'), role: 'retainer', stats: { ...person('a').stats, intellect: 100 } };
    const engine = engineOf(state, { ...SIEGE, SEAT_RESIST_ENABLED: 0, SIEGE_INFILTRATION_GARRISON: 0 });
    resolveCampaignsAndBattles(engine.ctx);
    expect(engine.state.campaigns.c1.phase).toBe('besieging');
    const originMobileBefore = engine.state.regions.r1.mobilizable_troops;
    const besiegerTroops = engine.state.campaigns.c1.troops_active;
    const besiegerSupply = engine.state.campaigns.c1.supply_carried;
    const originSupplyBefore = engine.state.regions.r1.supply_stock;

    engine.state.infiltrations = {
      inf1: {
        actor: 'a', target_region: 'r2', target_faction: 'b', agent: 'agent_a',
        progress: 99, phase: 'active', start_month: START, months_active: 1, last_incident_id: 'inc-0',
      },
    };
    resolveInfiltrations(engine.ctx, []);
    validateInvariants(engine.state);

    expect(engine.state.regions.r2.controller).toBe('a');
    expect(engine.state.campaigns.c1).toMatchObject({ phase: 'aborted', objective_outcome: 'aborted_ally_occupied', troops_active: 0, supply_carried: 0 });
    expect(engine.state.persons.head_a.active_campaign_id).toBeNull();
    expect(engine.state.regions.r1.mobilizable_troops).toBe(originMobileBefore + besiegerTroops);
    expect(engine.state.regions.r1.supply_stock).toBe(originSupplyBefore + besiegerSupply);

    // 同月の敵（b）からの侵攻でも attacker === defender の siege_lifted は起きない
    engine.state.persons.atk_b = { ...person('b'), stats: { ...person('b').stats, leadership: 100, valor: 100, intellect: 100 } };
    engine.state.campaigns.c2 = {
      attacker: 'b', commander: 'atk_b', origin: 'r3', target: 'r2', troops_active: 500, supply_carried: 500,
      supply_line_ok: true, phase: 'marching', contested: false, objective_outcome: null, launch_month: START + 1,
    };
    engine.state.persons.atk_b.active_campaign_id = 'c2';
    step(engine);
    validateInvariants(engine.state);
    expect(engine.chronicle.filter((i) => i.kind === 'siege_lifted' && i.roles.attacker === i.roles.defender)).toHaveLength(0);
  });

  it('自軍攻囲中に浸透が完了した既定（e4-0.55）では守備目標まで残置して completed で閉じ、同月の敵侵攻で自領攻囲が残らない', () => {
    const state = besiegeable();
    state.persons.agent_a = { ...person('a'), role: 'retainer', stats: { ...person('a').stats, intellect: 100 } };
    const engine = engineOf(state, { ...SIEGE, SEAT_RESIST_ENABLED: 0 });
    resolveCampaignsAndBattles(engine.ctx);
    expect(engine.state.campaigns.c1.phase).toBe('besieging');
    engine.state.infiltrations = {
      inf1: {
        actor: 'a', target_region: 'r2', target_faction: 'b', agent: 'agent_a',
        progress: 99, phase: 'active', start_month: START, months_active: 1, last_incident_id: 'inc-0',
      },
    };
    resolveInfiltrations(engine.ctx, []);
    validateInvariants(engine.state);

    expect(engine.state.regions.r2.controller).toBe('a');
    expect(engine.state.campaigns.c1).toMatchObject({ phase: 'completed', troops_active: 0, supply_carried: 0 });
    expect(engine.state.persons.head_a.active_campaign_id).toBeNull();
    engine.state.persons.atk_b = { ...person('b'), stats: { ...person('b').stats, leadership: 100, valor: 100, intellect: 100 } };
    engine.state.campaigns.c2 = {
      attacker: 'b', commander: 'atk_b', origin: 'r3', target: 'r2', troops_active: 500, supply_carried: 500,
      supply_line_ok: true, phase: 'marching', contested: false, objective_outcome: null, launch_month: START + 1,
    };
    engine.state.persons.atk_b.active_campaign_id = 'c2';
    step(engine);
    validateInvariants(engine.state);
    expect(engine.chronicle.filter((i) => i.kind === 'siege_lifted' && i.roles.attacker === i.roles.defender)).toHaveLength(0);
  });

  it('友好勢力が攻囲中の地域を浸透で取得した場合も、友好勢力の攻囲作戦が閉じて帰還する（#465）', () => {
    const state = withThirdParty(true);
    state.persons.agent_a = { ...person('a'), role: 'retainer', stats: { ...person('a').stats, intellect: 100 } };
    state.campaigns.c1.attacker = 'c';
    state.campaigns.c1.commander = 'head_c';
    state.campaigns.c1.origin = 'r4';
    state.persons.head_a.active_campaign_id = null;
    state.persons.head_c.active_campaign_id = 'c1';
    const engine = engineOf(state, { ...SIEGE, SEAT_RESIST_ENABLED: 0 });
    resolveCampaignsAndBattles(engine.ctx);
    expect(engine.state.campaigns.c1.phase).toBe('besieging');

    engine.state.infiltrations = {
      inf1: {
        actor: 'a', target_region: 'r2', target_faction: 'b', agent: 'agent_a',
        progress: 99, phase: 'active', start_month: START, months_active: 1, last_incident_id: 'inc-0',
      },
    };
    resolveInfiltrations(engine.ctx, []);
    validateInvariants(engine.state);
    expect(engine.state.regions.r2.controller).toBe('a');
    expect(engine.state.campaigns.c1).toMatchObject({ phase: 'aborted', objective_outcome: 'aborted_ally_occupied' });
    expect(engine.state.persons.head_c.active_campaign_id).toBeNull();
  });

  it('吸収・従属独立で攻囲先が自領になったときも攻囲作戦を閉じ、自領攻囲の不変条件で守る（#465）', () => {
    // 吸収
    const absorbed = besiegeable();
    absorbed.factions.b.absorbers = ['a'];
    const e1 = engineOf(absorbed, SIEGE);
    resolveCampaignsAndBattles(e1.ctx);
    expect(e1.state.campaigns.c1.phase).toBe('besieging');
    const ext = e1.ctx.emit('faction_extinct', { roles: { faction: 'b', predecessor: 'head_b' } });
    retireFaction(e1.ctx, 'b', ext, ext.incident_id);
    distributeFaction(e1.ctx, 'b', ext, 'a', ext.incident_id, []);
    validateInvariants(e1.state);
    expect(e1.state.regions.r2.controller).toBe('a');
    expect(e1.state.campaigns.c1).toMatchObject({ phase: 'aborted', objective_outcome: 'aborted_ally_occupied' });

    // 不変条件が自領攻囲を拒否すること
    const bad = besiegeable();
    const e2 = engineOf(bad, SIEGE);
    resolveCampaignsAndBattles(e2.ctx);
    e2.state.regions.r2.controller = 'a';
    expect(() => validateInvariants(e2.state)).toThrow(/besieges own region/);

    // 従属独立（新支配者の友好勢力が攻囲していた場合）
    const indep = withThirdParty(true);
    indep.factions.c.overlord = 'b';
    indep.factions.c.home_region = 'r4';
    indep.factions.b.head_changed_month = START - 1;
    indep.factions.b.leadership_head_changed_month = START - 1;
    indep.factions.b.leadership_head_change_incident_id = 'inc-hd';
    indep.persons.head_c.stats.ambition = 90;
    indep.relations = [{ between: ['a', 'c'], kind: 'alliance' }, { between: ['b', 'c'], kind: 'subordinate' }];
    indep.regions.r4.controller = 'b';
    indep.regions.r4.garrison = 500;
    indep.campaigns.c1.target = 'r4';
    indep.regions.r4.neighbors.push('r1');
    indep.regions.r1.neighbors.push('r4');
    const e3 = engineOf(indep, SIEGE);
    resolveCampaignsAndBattles(e3.ctx);
    expect(e3.state.campaigns.c1.phase).toBe('besieging');
    resolveVassalIndependence(e3.ctx, [{
      kind: 'vassal_independence', faction_id: 'c', overlord_id: 'b', deciding_head_id: 'head_c', priority_score: 100,
    }]);
    validateInvariants(e3.state);
    expect(e3.state.regions.r4.controller).toBe('c');
    expect(e3.state.campaigns.c1).toMatchObject({ phase: 'aborted', objective_outcome: 'aborted_ally_occupied' });
  });
});

describe('守る側の援軍（§11-99）', () => {
  /** r2 が攻められ、b の内地 r3 から援軍が出る。r3 の動員可能兵 400 の半分前後が動く。 */
  const defended = (r3: Partial<Region> = {}, r2: Partial<Region> = {}) =>
    besiegeable({ r2: { mobilizable_troops: 0, ...r2 }, r3: { mobilizable_troops: 400, ...r3 } }, 600);
  const cfg = new IncidentConfig();
  const full = Math.floor(400 * cfg.COMMIT_RATIO_PERCENT / 100);
  const soldiers = (engine: IncidentEngine) => ['r2', 'r3'].reduce((n, id) =>
    n + engine.state.regions[id].garrison + engine.state.regions[id].mobilizable_troops, 0);
  const battleOf = (config: Partial<ConfigValues>, state = defended()) => {
    const engine = engineOf(state, config);
    const before = soldiers(engine);
    resolveCampaignsAndBattles(engine.ctx);
    validateInvariants(engine.state);
    return { engine, before, battle: engine.chronicle.find((i) => i.kind === 'battle')! };
  };

  it('既定で有効。0/1 以外を拒否する', () => {
    expect(cfg.DEFENSE_RELIEF_ENABLED).toBe(1);
    expect(() => new IncidentConfig({ DEFENSE_RELIEF_ENABLED: 2 })).toThrow(IncidentValueError);
  });

  it('援軍が守備に加わり、生き残りは元の地域へ帰る。兵は損耗の分だけ減る', () => {
    const off = battleOf({ DEFENSE_RELIEF_ENABLED: 0 });
    expect(off.battle.pre_state_ref).not.toHaveProperty('defense_relief');
    expect(off.battle.pre_state_ref.defender_troops).toBe(500);
    const on = battleOf({});
    expect(on.battle.pre_state_ref).toMatchObject({ defender_troops: 500 + full, defense_relief: [['r3', full]] });
    const lost = on.battle.outcome.defender_losses as number;
    const [reliefLost] = reliefLosses([['r3', full]], 500 + full, lost);
    expect(on.engine.state.regions.r3.mobilizable_troops).toBe(400 - reliefLost);
    expect(on.engine.state.regions.r2.garrison).toBe(500 - (lost - reliefLost));
    expect(on.before - soldiers(on.engine)).toBe(lost);
  });

  it.each<[string, Partial<Region>, Partial<Region>, number]>([
    ['丘陵は75%', { terrain: 'hill' }, {}, 75],
    ['山地は送らない', { terrain: 'mountain' }, {}, 0],
    ['峠は送らない', { crossings: { r2: 'pass' } }, { crossings: { r3: 'pass' } }, 0],
    ['他家の地域は送らない', { controller: 'a' }, {}, 0],
    ['占領中の地域は送らない', { occupier: 'a' }, {}, 0],
  ])('%s', (_name, r3, r2, percent) => {
    const expected = Math.floor(400 * cfg.COMMIT_RATIO_PERCENT * percent / 10000);
    expect(defenseRelief(defended(r3, r2), cfg, 'b', 'r2')).toEqual(expected ? [['r3', expected]] : []);
  });

  it('攻められた地域のほかに敵と接する地域は送らない', () => {
    const state = defended();
    state.regions.r3.neighbors = ['r2', 'r0'];
    state.regions.r0.neighbors = ['r1', 'r3'];
    expect(defenseRelief(state, cfg, 'b', 'r2')).toEqual([]);
  });

  it('損耗は人数比で分け、守る地域の兵を超える分だけ援軍が負う', () => {
    expect(reliefLosses([['x', 100], ['y', 50]], 300, 100)).toEqual([33, 16]);
    expect(reliefLosses([['x', 1], ['y', 1]], 2, 1)).toEqual([1, 0]);
    expect(reliefLosses([['x', 3], ['y', 4]], 7, 7)).toEqual([3, 4]);
  });
});

describe('守将の同月制約と決断者優先（Issue #313）', () => {
  it('既定は DEFENDER_SINGLE_REGION_ENABLED=1・DEFENDER_RULER_FIRST_ENABLED=0。0/1 以外を拒否する', () => {
    const cfg = new IncidentConfig();
    expect(cfg.DEFENDER_SINGLE_REGION_ENABLED).toBe(1);
    expect(cfg.DEFENDER_RULER_FIRST_ENABLED).toBe(0);
    expect(() => new IncidentConfig({ DEFENDER_SINGLE_REGION_ENABLED: 2 })).toThrow(IncidentValueError);
    expect(() => new IncidentConfig({ DEFENDER_RULER_FIRST_ENABLED: -1 })).toThrow(IncidentValueError);
  });

  it('DEFENDER_SINGLE_REGION_ENABLED=1 では同月内に別地域の守将へ重複選任されない', () => {
    const state = twoSides({ r1: { garrison: 300 }, r2: { garrison: 400 } });
    state.regions.r3 = region('b', ['r4'], { garrison: 400 });
    state.regions.r4 = region('a', ['r3'], { garrison: 300 });
    state.persons.ret_a = { ...person('a'), role: 'retainer' };
    state.persons.ret_b = { ...person('b'), role: 'retainer', stats: { ...person('b').stats, leadership: 40, valor: 40, intellect: 40 } };
    state.persons.head_b.stats = { ...state.persons.head_b.stats, leadership: 80, valor: 80, intellect: 80 };
    state.campaigns.c1 = {
      attacker: 'a', commander: 'head_a', origin: 'r1', target: 'r2', troops_active: 300, supply_carried: 300,
      supply_line_ok: true, phase: 'marching', contested: false, objective_outcome: null, launch_month: START,
    };
    state.campaigns.c2 = {
      attacker: 'a', commander: 'ret_a', origin: 'r4', target: 'r3', troops_active: 300, supply_carried: 300,
      supply_line_ok: true, phase: 'marching', contested: false, objective_outcome: null, launch_month: START,
    };
    state.persons.head_a.active_campaign_id = 'c1';
    state.persons.ret_a.active_campaign_id = 'c2';

    const engine = engineOf(state, { DEFENDER_SINGLE_REGION_ENABLED: 1 });
    resolveCampaignsAndBattles(engine.ctx);
    const battles = engine.chronicle.filter((i) => i.kind === 'battle');
    expect(battles).toHaveLength(2);
    expect(battles[0].roles.defender_commander).toBe('head_b');
    expect(battles[1].roles.defender_commander).toBe('ret_b');
  });

  it('DEFENDER_SINGLE_REGION_ENABLED=1 でも同一地域への2戦目は同じ守将が引き続き守る', () => {
    const state = twoSides({ r1: { garrison: 300 }, r2: { garrison: 600 } });
    state.factions.c = { exists: true, status: 'active', head: 'head_c', heir_status: 'none', treasury_supply: 100, maintainable_troops: 0, exhaustion: 0 };
    state.persons.head_c = person('c');
    state.regions.r4 = region('c', ['r2'], { garrison: 300 });
    state.regions.r2.neighbors.push('r4');
    state.persons.ret_b = { ...person('b'), role: 'retainer', stats: { ...person('b').stats, leadership: 40, valor: 40, intellect: 40 } };
    state.persons.head_b.stats = { ...state.persons.head_b.stats, leadership: 80, valor: 80, intellect: 80 };
    state.campaigns.c1 = {
      attacker: 'a', commander: 'head_a', origin: 'r1', target: 'r2', troops_active: 200, supply_carried: 300,
      supply_line_ok: true, phase: 'marching', contested: false, objective_outcome: null, launch_month: START,
    };
    state.campaigns.c2 = {
      attacker: 'c', commander: 'head_c', origin: 'r4', target: 'r2', troops_active: 200, supply_carried: 300,
      supply_line_ok: true, phase: 'marching', contested: false, objective_outcome: null, launch_month: START,
    };
    state.persons.head_a.active_campaign_id = 'c1';
    state.persons.head_c.active_campaign_id = 'c2';

    const engine = engineOf(state, { DEFENDER_SINGLE_REGION_ENABLED: 1 });
    resolveCampaignsAndBattles(engine.ctx);
    const battles = engine.chronicle.filter((i) => i.kind === 'battle');
    expect(battles).toHaveLength(2);
    expect(battles[0].roles.defender_commander).toBe('head_b');
    expect(battles[1].roles.defender_commander).toBe('head_b');
  });

  it('DEFENDER_RULER_FIRST_ENABLED=1 では能力上位の家臣がいても空いている当主が守将になる', () => {
    const state = twoSides({ r2: { garrison: 500 } });
    state.persons.head_b.stats = { ...state.persons.head_b.stats, leadership: 10, valor: 10, intellect: 10 };
    state.persons.strong_ret = { ...person('b'), role: 'retainer', stats: { ...person('b').stats, leadership: 90, valor: 90, intellect: 90 } };
    state.campaigns.c1 = {
      attacker: 'a', commander: 'head_a', origin: 'r1', target: 'r2', troops_active: 300, supply_carried: 300,
      supply_line_ok: true, phase: 'marching', contested: false, objective_outcome: null, launch_month: START,
    };
    state.persons.head_a.active_campaign_id = 'c1';

    const off = engineOf(structuredClone(state), { DEFENDER_RULER_FIRST_ENABLED: 0 });
    resolveCampaignsAndBattles(off.ctx);
    expect(off.chronicle.find((i) => i.kind === 'battle')!.roles.defender_commander).toBe('strong_ret');

    const on = engineOf(structuredClone(state), { DEFENDER_RULER_FIRST_ENABLED: 1 });
    resolveCampaignsAndBattles(on.ctx);
    expect(on.chronicle.find((i) => i.kind === 'battle')!.roles.defender_commander).toBe('head_b');
  });

  it('DEFENDER_RULER_FIRST_ENABLED=1 で実権者（de_facto_leader）がいれば当主より実権者が優先される', () => {
    const state = twoSides({ r2: { garrison: 500 } });
    state.factions.b.de_facto_leader = 'defacto_b';
    state.persons.defacto_b = { ...person('b'), role: 'de_facto_leader', stats: { ...person('b').stats, leadership: 60, valor: 60, intellect: 60 } };
    state.persons.strong_ret = { ...person('b'), role: 'retainer', stats: { ...person('b').stats, leadership: 95, valor: 95, intellect: 95 } };
    state.campaigns.c1 = {
      attacker: 'a', commander: 'head_a', origin: 'r1', target: 'r2', troops_active: 300, supply_carried: 300,
      supply_line_ok: true, phase: 'marching', contested: false, objective_outcome: null, launch_month: START,
    };
    state.persons.head_a.active_campaign_id = 'c1';

    const engine = engineOf(state, { DEFENDER_RULER_FIRST_ENABLED: 1 });
    resolveCampaignsAndBattles(engine.ctx);
    expect(engine.chronicle.find((i) => i.kind === 'battle')!.roles.defender_commander).toBe('defacto_b');
  });
});
