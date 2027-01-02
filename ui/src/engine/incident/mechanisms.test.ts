/** 人工世界で、機構ごとの成立例と「条件を1つ外すと起きない例」を調べる（固有名・史実の年は使わない）。 */
import { describe, expect, it } from 'vitest';
import { incidentTitle, diffLabel, interventionLabel } from '../integration/text';
import { anonymizedWorld, restoreIds, restoreMonths, timeShiftedWorld } from '../integration/transforms';
import { closeCampaign, returnCampaignForces } from './forces';
import {
  IncidentConfig, IncidentEngine, validateInvariants, vitalityOf, type ConfigValues, type InvasionIntent, type Intervention, type RebellionIntent, type State,
} from './index';
import * as succession from './succession';
import * as relations from './relations';
import * as probes from './probes';
import * as processes from './processes';
import * as reconcile from './reconcile';
import * as repertoire from './repertoire';
import { PurposeRNG } from './rng';
import { advanceLoyalty } from './loyalty';
import { freeCommanders, invasionDecisionMaker, isCollapsed, latestLeadershipChange } from './state';

import { faction, person, region, START, twoSides } from '../../test-fixtures/twoSides.ts';
import { recoveryWorld, resetRecoveryFront, FORAGE_REGRESSION } from '../../test-fixtures/warSociety.ts';

describe('動員と復興', () => {
  const mobilize = (state: State) => {
    const engine = new IncidentEngine(state, { config: new IncidentConfig({ REGION_SCALE_INCOME: 0 }) });
    processes.mobilizeReserves(engine.ctx);
    return engine.state.regions;
  };

  it('下限を超える守備隊を、月の上限まで出撃可能兵に移す', () => {
    const regions = mobilize(twoSides());
    expect([regions.r1.garrison, regions.r1.mobilizable_troops]).toStrictEqual([500, 100]);
    // 下限（人口上限 400 の半分）以下は移さない
    expect([regions.r2.garrison, regions.r2.mobilizable_troops]).toStrictEqual([200, 0]);
  });

  it('隣接する敵の投入可能兵が守備隊以上なら移さない。敵でなければ下限は人口上限の半分', () => {
    const threatened = twoSides({ r2: { mobilizable_troops: 800 } });
    expect(mobilize(threatened).r1.garrison).toBe(600);
    expect(mobilize({ ...threatened, relations: [] }).r1.garrison).toBe(500);
  });

  it('地域の並び順を変えても同じ（隣接地域は移す前の値を読む）', () => {
    const state = twoSides({ r1: { mobilizable_troops: 300 }, r2: { garrison: 400, mobilizable_troops: 300 } });
    const reversed = { ...state, regions: Object.fromEntries(Object.entries(state.regions).reverse()) };
    expect(mobilize(reversed)).toStrictEqual(mobilize(state));
    expect([mobilize(state).r1.garrison, mobilize(state).r2.garrison]).toStrictEqual([500, 300]);
  });

  it('作戦の目標地域は戦禍が回復しない', () => {
    const state = twoSides({ r1: { devastation: 20 }, r2: { devastation: 20 } });
    state.campaigns.c1 = {
      attacker: 'a', commander: 'head_a', origin: 'r1', target: 'r2', troops_active: 300, supply_carried: 100,
      supply_line_ok: true, phase: 'marching', contested: false, objective_outcome: null, launch_month: START,
    };
    state.persons.head_a = { ...person('a'), active_campaign_id: 'c1' };
    const engine = new IncidentEngine(state, { config: new IncidentConfig() });
    engine.ctx.month_index = START;
    processes.advanceEconomyAndSupply(engine.ctx);
    expect([engine.state.regions.r1.devastation, engine.state.regions.r2.devastation]).toStrictEqual([19, 20]);
  });
});

// ---------------------------------------------------------------- 従属勢力の自立

/** 宗主 lord（当主 head_l、後継 heir_l）と、本拠 home を宣言した従属勢力 v。 */
function vassalWorld(): State {
  const vassal = (name: string) => ({ ...faction(`head_${name}`), overlord: 'lord', home_region: 'home' });
  const ambitious = (fid: string) => ({ ...person(fid), stats: { ...person(fid).stats, ambition: 80 } });
  return {
    period: { start: [1, 1], end: [3, 12] },
    factions: {
      lord: { ...faction('head_l'), heir_status: 'known', heirs: ['heir_l'] },
      v: vassal('v'),
    },
    persons: { head_l: person('lord'), heir_l: { ...person('lord'), role: 'retainer' }, head_v: ambitious('v') },
    regions: {
      capital: region('lord', ['home'], { kokudaka: 3000 }),
      home: region('lord', ['capital'], { garrison: 301, mobilizable_troops: 100 }),
      seat: region('v', []),
    },
    relations: [{ between: ['lord', 'v'], kind: 'subordinate' }],
    campaigns: {},
    lineage: { parentage: { heir_l: { father: 'head_l', mother: null } }, memberships: [], unions: [] },
  };
}

const kill = (person_id: string, month_index = START): Intervention => ({ month_index, kind: 'kill_person', person_id });

const play = (state: State, months: number, interventions: Intervention[] = [kill('head_l')]) => {
  const engine = new IncidentEngine(state, { interventions });
  for (let m = START; m < START + months; m++) engine.stepMonth(m);
  return engine;
};

const ofKind = (engine: IncidentEngine, kind: string) => engine.chronicle.filter((i) => i.kind === kind);

describe('勢力の指揮官選定', () => {
  const world = (fid: string) => {
    const state = twoSides({
      r1: { mobilizable_troops: 1200 },
      r2: { garrison: 600 },
    });
    state.persons.lord = { ...person(fid), role: 'lord', stats: { ...person(fid).stats, leadership: 90 } };
    state.persons.retainer = {
      ...person(fid), role: 'retainer', stats: { ...person(fid).stats, leadership: 70 },
    };
    return state;
  };

  const invasion: InvasionIntent = {
    kind: 'invasion', attacker_id: 'a', deciding_head_id: 'head_a', commander_id: 'head_a',
    origin_region: 'r1', target_region: 'r2', troops_requested: 400, supply_requested: 50, priority_score: 100,
  };

  const start = (state: State) => {
    const engine = new IncidentEngine(state);
    engine.ctx.month_index = START;
    return engine;
  };

  it.each([
    { headAway: false, headRole: 'head', excluded: 'lord', expected: 'retainer' },
    { headAway: false, headRole: 'head', excluded: 'house_authority', expected: 'retainer' },
    { headAway: true, headRole: 'head', excluded: 'lord', expected: null },
    { headAway: false, headRole: 'lord', excluded: 'lord', expected: 'head_b' },
  ])('本領の守将は $expected（当主の出陣中=$headAway、role=$headRole、候補外=$excluded）', ({ headAway, headRole, excluded, expected }) => {
    const state = world('b');
    state.persons.lord.role = excluded;
    state.persons.head_b.role = headRole;
    if (headAway) {
      delete state.persons.retainer;
      state.campaigns.defense = {
        attacker: 'b', commander: 'head_b', origin: 'r2', target: 'r1', troops_active: 300, supply_carried: 50,
        supply_line_ok: true, phase: 'marching', contested: false, objective_outcome: null, launch_month: START,
      };
      state.persons.head_b.active_campaign_id = 'defense';
    }
    if (headRole === 'lord') state.persons.head_b.stats.leadership = 80;
    const engine = start(state);
    processes.resolveConflictsAndLaunch(engine.ctx, [invasion]);
    processes.resolveCampaignsAndBattles(engine.ctx);
    expect(ofKind(engine, 'battle').find((i) => i.region_id === 'r2')?.roles.defender_commander).toBe(expected);
  });

  it.each(['lord', 'house_authority'])('当主が出陣中なら意思決定時も発進時も家臣を代将にする（%s は候補外）', (role) => {
    const state = world('a');
    state.persons.lord.role = role;
    state.factions.a.maintainable_troops = 5000;
    state.campaigns.away = {
      attacker: 'a', commander: 'head_a', origin: 'r1', target: 'r2', troops_active: 300, supply_carried: 50,
      supply_line_ok: true, phase: 'marching', contested: false, objective_outcome: null, launch_month: START - 1,
    };
    state.persons.head_a.active_campaign_id = 'away';
    const engine = start(state);
    const [intents] = processes.evaluateDecisions(engine.state, engine.ctx.config, engine.ctx.rng, 0, START);
    expect(intents).toContainEqual(expect.objectContaining({ attacker_id: 'a', commander_id: 'retainer' }));
    processes.resolveConflictsAndLaunch(engine.ctx, [invasion]);
    expect(ofKind(engine, 'invasion_launched')[0]?.roles.attacker_commander).toBe('retainer');
  });

  it('予定で明示指名された自律領主はそのまま出陣する', () => {
    const engine = start(world('a'));
    processes.resolveConflictsAndLaunch(engine.ctx, [{
      kind: 'scheduled', faction_id: 'a',
      entry: {
        id: 'march', month_index: START, action: 'invade', origin: 'r1', target: 'r2',
        commit_percent: 50, commander: 'lord',
      },
    }]);
    expect(ofKind(engine, 'invasion_launched')[0]).toMatchObject({
      roles: { attacker_commander: 'lord' }, outcome: { scheduled: 'march' },
    });
  });
});

describe('従属勢力の自立', () => {
  it('宗主の代替わりの翌月に、本拠を持って1回だけ自立する', () => {
    const engine = play(vassalWorld(), 8);
    const [record, ...rest] = ofKind(engine, 'vassal_independence');
    expect(rest).toStrictEqual([]);
    expect(record).toMatchObject({
      month_index: START + 1, region_id: 'home', roles: { faction: 'v', overlord: 'lord', person: 'head_v' },
      causal_links: [ofKind(engine, 'succession')[0].incident_id], outcome: { controller: 'v' },
    });
    expect(engine.state.regions.home.controller).toBe('v');
    expect(engine.state.factions.v).toMatchObject({ overlord: null, independent_since_month: START + 1 });
    expect(engine.state.relations).toStrictEqual([{ between: ['lord', 'v'], kind: 'hostile', last_month: START + 2 }]);
    expect(incidentTitle(record, engine.state)).toBe('vの自立（lordから・home）');
    expect(record.state_diffs.map((d) => diffLabel(d, engine.state)).join())
      .not.toMatch(/overlord|independent_since_month|undefined/);
  });

  it('兵は残す守備隊と隣の宗主領に分かれ、合計は変わらない', () => {
    const engine = new IncidentEngine(vassalWorld());
    engine.ctx.month_index = START;
    succession.markHeadChange(engine.ctx, [], 'lord', 'synthetic-head-change');
    const total = () => Object.values(engine.state.regions)
      .reduce((sum, r) => sum + r.garrison + r.mobilizable_troops, 0);
    const before = total();
    repertoire.resolveVassalIndependence(engine.ctx, [{
      kind: 'vassal_independence', faction_id: 'v', overlord_id: 'lord', deciding_head_id: 'head_v', priority_score: 80,
    }]);
    validateInvariants(engine.state);
    expect(total()).toBe(before);
    expect(engine.state.regions.home).toMatchObject({ controller: 'v', garrison: 150, mobilizable_troops: 0 });
    expect(engine.state.regions.capital).toMatchObject({ garrison: 351, mobilizable_troops: 100 });
  });

  it.each([
    ['宗主の交代がない', (_s: State) => {}, [] as Intervention[]],
    ['野望が足りない', (s: State) => { s.persons.head_v.stats.ambition = 69; }, [kill('head_l')]],
    ['本拠が占領中', (s: State) => {
      s.factions.x = faction('head_x');
      s.persons.head_x = person('x');
      s.regions.home = { ...s.regions.home, occupier: 'x', occupying_campaign_id: 'c1', occupation_months: 1 };
      s.campaigns.c1 = {
        attacker: 'x', commander: 'head_x', origin: 'home', target: 'home', troops_active: 500, supply_carried: 999,
        supply_line_ok: true, phase: 'occupying', contested: false, objective_outcome: 'occupied', launch_month: START,
      };
      s.persons.head_x.active_campaign_id = 'c1';
    }, [kill('head_l')]],
  ])('%sと起きない', (_name, change, interventions) => {
    const state = vassalWorld();
    change(state);
    expect(ofKind(play(state, 2, interventions), 'vassal_independence')).toStrictEqual([]);
  });

  it('宗主の交代から12か月を超えると起きない', () => {
    const late = (age: number) => {
      const state = vassalWorld();
      state.factions.lord.head_changed_month = START - age;
      return ofKind(play(state, 1, []), 'vassal_independence').length;
    };
    expect([late(12), late(13)]).toStrictEqual([1, 0]);
  });

  it('判断した当主が同じ月に交代したら見送る', () => {
    const state = vassalWorld();
    state.factions.v = { ...state.factions.v, heir_status: 'known', heirs: ['heir_v'] };
    state.persons.heir_v = { ...person('v'), role: 'retainer' };
    state.lineage!.parentage!.heir_v = { father: 'head_v', mother: null };
    const engine = play(state, 2, [kill('head_l'), kill('head_v', START + 1)]);
    expect(ofKind(engine, 'vassal_independence')).toStrictEqual([]);
    const [rejected] = ofKind(engine, 'intent_rejected');
    expect(rejected).toMatchObject({ region_id: 'home', outcome: { kind: 'vassal_independence', reason: 'head_changed' } });
    expect(incidentTitle(rejected, engine.state)).toBe('vの自立見送り（home）');
  });

  it('同じ本拠の従属勢力が2つなら ID の小さい方だけが自立する', () => {
    const state = vassalWorld();
    state.factions.u = { ...state.factions.v, head: 'head_u' };
    state.persons.head_u = { ...state.persons.head_v, faction: 'u', stats: { ...state.persons.head_v.stats, ambition: 75 } };
    state.relations.push({ between: ['lord', 'u'], kind: 'subordinate' });
    const engine = play(state, 2);
    expect(ofKind(engine, 'vassal_independence').map((i) => i.roles.faction)).toStrictEqual(['u']);
    expect(ofKind(engine, 'intent_rejected')[0])
      .toMatchObject({ roles: { faction: 'v' }, outcome: { reason: 'home_unavailable' } });
  });

  it('家臣の独立と同じ月でも、独立先は本拠と重ならない', () => {
    const state = vassalWorld();
    state.regions.third = region('lord', ['capital'], { garrison: 100 });
    state.regions.home.garrison = 900;
    state.persons.rebel = { ...person('lord'), role: 'retainer', stats: { ...person('lord').stats, ambition: 100 } };
    // 当月の手入れは翌月の判断に効くので、離反の意図は自立と同じ月に出る
    const engine = play(state, 2,
      [kill('head_l'), { month_index: START, kind: 'set_stat', person_id: 'rebel', stat: 'loyalty', value: 0 }]);
    const month = engine.chronicle.filter((i) => i.month_index === START + 1);
    expect(month.find((i) => i.kind === 'vassal_independence')!.region_id).toBe('home');
    expect(engine.state.regions.home.controller).toBe('v');
    expect(month.filter((i) => i.kind.startsWith('defection') || i.outcome.kind === 'defection')
      .map((i) => i.region_id)).toStrictEqual(['third']);
  });

  it('従属側、続いて宗主が断絶しても違反がなく、従属先は解ける', () => {
    const state = vassalWorld();
    state.persons.head_v.stats.ambition = 10;
    const vassalGone = play(state, 2, [kill('head_v')]);
    expect(vassalGone.state.factions.v).toMatchObject({ exists: false, overlord: null });
    const lordGone = play(state, 2, [kill('heir_l'), kill('head_l', START + 1)]);
    expect(lordGone.state.factions.lord.exists).toBe(false);
    expect(lordGone.state.factions.v.overlord).toBeNull();
    const both = play(state, 3, [kill('head_v'), kill('heir_l'), kill('head_l', START + 1)]);
    expect(Object.values(both.state.factions).map((f) => f.overlord ?? null)).toStrictEqual([null, null]);
  });

  it('保存と再開、匿名化と時間ずらしで同じ結果になる', () => {
    const interventions = [kill('head_l')];
    const whole = play(vassalWorld(), 10, interventions);
    const resumed = IncidentEngine.fromSnapshot(play(vassalWorld(), 2, interventions).toSnapshot());
    for (let m = START + 2; m < START + 10; m++) resumed.stepMonth(m);
    expect(resumed.toSnapshot()).toStrictEqual(whole.toSnapshot());

    const anon = anonymizedWorld(vassalWorld(), interventions);
    const hidden = play(anon.world, 10, anon.interventions);
    expect(restoreIds(hidden.chronicle, anon.maps)).toStrictEqual(whole.chronicle);

    const shifted = timeShiftedWorld(vassalWorld(), 100, interventions);
    const later = new IncidentEngine(shifted.world, { interventions: shifted.interventions });
    for (let m = START + 1200; m < START + 1210; m++) later.stepMonth(m);
    expect(restoreMonths(later.chronicle)).toStrictEqual(whole.chronicle);
    expect(restoreMonths(later.state.factions)).toStrictEqual(whole.state.factions);
  });
});

// ---------------------------------------------------------------- 出兵の歯止め

describe('作戦終了の疲弊', () => {
  it.each(['retreated', 'aborted', 'completed'])('%s のどれでも1回だけ加わる', (phase) => {
    const state = twoSides();
    state.campaigns.c1 = {
      attacker: 'a', commander: 'head_a', origin: 'r1', target: 'r2', troops_active: 300, supply_carried: 0,
      supply_line_ok: true, phase: 'marching', contested: false, objective_outcome: null, launch_month: START,
    };
    state.persons.head_a.active_campaign_id = 'c1';
    const engine = new IncidentEngine(state);
    closeCampaign(engine.ctx, [], 'c1', phase);
    closeCampaign(engine.ctx, [], 'c1', phase);
    expect(engine.state.factions.a.exhaustion).toBe(20);
    expect(engine.state.factions.b.exhaustion).toBe(0);
  });
});

// ---------------------------------------------------------------- 外交の待機

describe('自立後の外交の待機', () => {
  const SINCE = START;
  /** 自立したての v と w に共通の強敵 e がいる。 */
  const allies = (since: number | null): State => ({
    period: { start: [1, 1], end: [3, 12] },
    factions: {
      e: faction('head_e'),
      v: { ...faction('head_v'), independent_since_month: since },
      w: faction('head_w'),
    },
    persons: Object.fromEntries(['e', 'v', 'w'].map((f) => [`head_${f}`,
      { ...person(f), stats: { ...person(f).stats, politics: 90, ambition: 40 } }])),
    regions: {
      re: region('e', [], { garrison: 900 }), rv: region('v', []), rw: region('w', []),
    },
    relations: [{ between: ['e', 'v'], kind: 'war' }, { between: ['e', 'w'], kind: 'war' }],
    campaigns: {},
  });

  const proposals = (month: number, since: number | null) =>
    repertoire.evaluateIntents(allies(since), new IncidentConfig(), null as never, 0, month)
      .filter((i) => i.kind === 'alliance').map((i) => i.proposer_id);

  it('自立月 M に対し M+5 は打診せず、M+6 から打診する', () => {
    expect(proposals(SINCE + 5, SINCE)).toStrictEqual(['w']);
    expect(proposals(SINCE + 6, SINCE)).toStrictEqual(['v', 'w']);
  });

  it('受諾側が待機中なら乱数を使わず settling で断り、明ければ結ぶ', () => {
    const respond = (month: number) => {
      const engine = new IncidentEngine(allies(SINCE), { amplitude: 10 });
      engine.ctx.month_index = month;
      repertoire.resolveAlliances(engine.ctx, [{
        kind: 'alliance', proposer_id: 'w', deciding_head_id: 'head_w', target_id: 'v', priority_score: 100,
      }], new Set());
      return [engine.chronicle[0], engine.rngCounters] as const;
    };
    const [early, counters] = respond(SINCE + 5);
    expect(early).toMatchObject({ kind: 'alliance_rejected', outcome: { reason: 'settling', accept_score: null } });
    expect(counters).toStrictEqual({});
    expect(respond(SINCE + 6)[0].kind).toBe('alliance_formed');
  });

  it.each([
    ['打診された側', 'w', 'v'],
    ['打診した側', 'v', 'w'],
  ])('自立が成立した月は、%sでも settling で断る', (_name, proposer, target) => {
    const state = vassalWorld();
    state.factions.w = faction('head_w');
    state.persons.head_w = person('w');
    state.regions.rw = region('w', []);
    const engine = new IncidentEngine(state, { config: new IncidentConfig({ ALLIANCE_ACCEPT_THRESHOLD: -1000 }) });
    engine.ctx.month_index = START;
    succession.markHeadChange(engine.ctx, [], 'lord', 'synthetic-head-change');
    processes.resolveConflictsAndLaunch(engine.ctx, [
      { kind: 'alliance', proposer_id: proposer, deciding_head_id: `head_${proposer}`, target_id: target,
        priority_score: 100 },
      { kind: 'vassal_independence', faction_id: 'v', overlord_id: 'lord', deciding_head_id: 'head_v',
        priority_score: 80 },
    ]);
    expect(engine.chronicle.map((i) => [i.kind, i.outcome.reason ?? null]))
      .toStrictEqual([['vassal_independence', null], ['alliance_rejected', 'settling']]);
  });

  it('自立する本拠を狙う出兵は、同じ月の宗主との同盟を妨げたままにする', () => {
    const state = vassalWorld();
    state.factions.w = faction('head_w');
    state.persons.head_w = person('w');
    state.regions.rw = region('w', ['home']);
    const engine = new IncidentEngine(state, { config: new IncidentConfig({ ALLIANCE_ACCEPT_THRESHOLD: -1000 }) });
    engine.ctx.month_index = START;
    succession.markHeadChange(engine.ctx, [], 'lord', 'synthetic-head-change');
    processes.resolveConflictsAndLaunch(engine.ctx, [
      { kind: 'alliance', proposer_id: 'w', deciding_head_id: 'head_w', target_id: 'lord', priority_score: 100 },
      { kind: 'vassal_independence', faction_id: 'v', overlord_id: 'lord', deciding_head_id: 'head_v',
        priority_score: 80 },
      { attacker_id: 'w', deciding_head_id: 'head_w', commander_id: 'head_w', target_region: 'home',
        origin_region: 'rw', troops_requested: 0, supply_requested: 0, priority_score: 1 },
    ]);
    expect(engine.chronicle.find((i) => i.kind === 'alliance_rejected')?.outcome.reason)
      .toBe('conflicting_hostile_action');
  });

  it('家臣の独立でできた勢力は待機しない', () => {
    const state = vassalWorld();
    state.persons.rebel = {
      ...person('lord'), role: 'retainer', stats: { ...person('lord').stats, ambition: 100, loyalty: 0 },
    };
    const engine = play(state, 1, []);
    expect(engine.state.factions.fac_ind_rebel).toBeDefined();
    expect(engine.state.factions.fac_ind_rebel.independent_since_month).toBeUndefined();
  });
});

// ---------------------------------------------------------------- 自然死

describe('自然死', () => {
  /** 生年のある当主と後継。head_a の月齢は months。 */
  const aging = (months: number, health?: 'robust' | 'normal' | 'frail'): State => {
    const state = twoSides();
    state.relations = [];
    state.factions.a = { ...state.factions.a, heir_status: 'known', heirs: ['heir_a'] };
    state.persons.head_a = { ...person('a'), birth_month: START - months, ...(health ? { health } : {}) };
    state.persons.heir_a = { ...person('a'), role: 'retainer' };
    return state;
  };

  /** 積算そのものの検証用: 年齢による初期化（§11-62）を切り、ゼロから積む。 */
  const playNoInit = (state: State, months: number) => {
    const engine = new IncidentEngine(state, { interventions: [], config: new IncidentConfig({ MORTALITY_AGE_INIT: 0 }) });
    for (let m = START; m < START + months; m++) engine.stepMonth(m);
    return engine;
  };

  it('生年のある frail は24か月目に病死して継承が起きる', () => {
    const engine = playNoInit(aging(360, 'frail'), 24);
    const [death] = ofKind(engine, 'person_died');
    expect(death).toMatchObject({ month_index: START + 23, roles: { person: 'head_a' }, outcome: { reason: 'illness' } });
    expect(ofKind(engine, 'succession')[0]).toMatchObject({ causal_links: [death.incident_id] });
    expect(engine.state.factions.a.head).toBe('heir_a');
    expect(engine.state.persons.head_a.mortality_load).toBe(24 * 650);
    expect(engine.state.persons.head_b).not.toHaveProperty('mortality_load');
    expect(engine.rngCounters).toStrictEqual({});
    expect(incidentTitle(death, engine.state)).toBe('head_aの病死');
  });

  it('生年の無い frail も積算して24か月目に病死し、継承が起きる', () => {
    const state = aging(360, 'frail');
    delete state.persons.head_a.birth_month;
    const engine = play(state, 24, []);
    const [death] = ofKind(engine, 'person_died');
    expect(death).toMatchObject({ month_index: START + 23, roles: { person: 'head_a' }, outcome: { reason: 'illness' } });
    expect(engine.state.factions.a.head).toBe('heir_a');
    expect(engine.state.persons.head_a.mortality_load).toBe(24 * 650);
  });

  it.each(['robust', 'normal', undefined] as const)('生年の無い %s は積算しない', (health) => {
    const state = aging(360, health);
    delete state.persons.head_a.birth_month;
    const engine = play(state, 36, []);
    expect(engine.state.persons.head_a).not.toHaveProperty('mortality_load');
    expect(ofKind(engine, 'person_died')).toStrictEqual([]);
  });

  describe('丈夫さ', () => {
    const vital = (months: number, vitality?: number, health?: 'robust' | 'frail'): State => {
      const state = aging(months, health);
      if (vitality !== undefined) state.persons.head_a.stats = { ...state.persons.head_a.stats, vitality };
      return state;
    };
    const set = (value: number, month = START, person_id = 'head_a'): Intervention =>
      ({ kind: 'set_stat', month_index: month, person_id, stat: 'vitality', value });
    /** 病死するまでの月数。limit か月のうちに死ななければ limit。 */
    const survives = (state: State, interventions: Intervention[] = [], limit = 300) => {
      const death = ofKind(play(state, limit, interventions), 'person_died').find((d) => d.roles.person === 'head_a');
      return death ? death.month_index - START : limit;
    };

    it.each([[0, 60, 120, 300], [25, 33, 66, 166], [50, 20, 40, 100], [75, 12, 24, 60], [100, 6, 13, 33]])(
      '%i の増分は40歳未満 %i、60歳未満 %i、以上 %i', (vitality, ...expected) => {
        expect([360, 600, 800].map((months) => playNoInit(vital(months, vitality), 1).state.persons.head_a.mortality_load))
          .toStrictEqual(expected);
      });

    it('50 と書いても、書かない世界と出来事・積算が同じ', () => {
      const [plain, written] = [vital(560), vital(560, 50)].map((state) => play(state, 60, []));
      expect(written.chronicle).toStrictEqual(plain.chronicle);
      expect(written.state.persons.head_a.mortality_load).toBe(plain.state.persons.head_a.mortality_load);
    });

    it('手入れは、その月から先の積算だけを変える', () => {
      const load = (interventions: Intervention[], months: number) =>
        play(vital(450), months, interventions).state.persons.head_a.mortality_load!;
      const first = load([], 1);
      expect(load([set(50)], 1)).toBe(first);
      expect(load([set(100)], 1)).toBe(first - 20 + 6);
      expect(load([set(100, START + 3)], 5)).toBe(load([], 3) + 2 * 6);
    });

    it('高いほど長く生き、効き目は手入れでも初期値でも同じ向き', () => {
      const values = [0, 25, 50, 75, 100];
      const edited = values.map((v) => survives(vital(560), [set(v)]));
      const written = values.map((v) => survives(vital(560, v)));
      for (const months of [edited, written]) {
        expect(months).toStrictEqual([...months].sort((a, b) => a - b));
        expect(months[4]).toBeGreaterThan(months[2]);
        expect(months[2]).toBeGreaterThan(months[0]);
      }
    });

    it('弱い人物も、開始時点で生きていれば最初の月には病死しない', () => {
      expect(survives(vital(720, 0))).toBeGreaterThan(0);
    });

    it('frail の余命も延びる', () => {
      expect(survives(vital(360, undefined, 'frail'))).toBe(23);
      expect(survives(vital(360, undefined, 'frail'), [set(100)])).toBe(Math.ceil(15600 / 216) - 1);
    });

    it('病死の計算が無い人物には効かない', () => {
      const state = vital(360);
      delete state.persons.head_a.birth_month;
      expect(vitalityOf(state.persons.head_a)).toBeNull();
      const engine = play(state, 36, [set(0)]);
      expect(engine.state.persons.head_a).not.toHaveProperty('mortality_load');
      expect(ofKind(engine, 'person_died')).toStrictEqual([]);
    });

    it('0〜100 の外は受け付けない', () => {
      expect(() => play(vital(360), 1, [set(101)])).toThrow('invalid stat intervention');
      expect(() => validateInvariants(vital(360, 101))).toThrow('vitality out of range');
    });

    it('手入れの表記は、書かれていない値を50と示す', () => {
      const engine = play(vital(360), 1, [set(90)]);
      const [record] = ofKind(engine, 'intervention');
      expect(interventionLabel(set(90), engine.state, record.state_diffs[0].before)).toContain('丈夫さ(vitality) 50 → 90');
    });
  });

  it('normal の若い人物は期間内に死なない', () => {
    const engine = play(aging(360), 36, []);
    expect(ofKind(engine, 'person_died')).toStrictEqual([]);
    // 年齢による初期化（§11-62）が既定ONのため、開始時に 360×20 が入ってから積む
    expect(engine.state.persons.head_a.mortality_load).toBe(360 * 20 + 36 * 20);
  });

  describe('年齢による初期化（MORTALITY_AGE_INIT）', () => {
    const playInit = (state: State, months: number) => {
      const engine = new IncidentEngine(state, { interventions: [], config: new IncidentConfig({ MORTALITY_AGE_INIT: 1 }) });
      for (let m = START; m < START + months; m++) engine.stepMonth(m);
      return engine;
    };

    it('月齢360の normal は、初期値 360×20 に当月の増分を足した積算から始まる', () => {
      const engine = playInit(aging(360), 1);
      expect(engine.state.persons.head_a.mortality_load).toBe(360 * 20 + 20);
    });

    it('月齢500の normal は、帯をまたいだ積算の35歳超過分を圧縮して始まる（§11-113）', () => {
      // 素の積算 480×20 + 20×40 = 10400、境目420か月の積算 8400。超過 2000 は 7200×2000÷9200＝1565 になる
      const engine = playInit(aging(500), 1);
      expect(engine.state.persons.head_a.mortality_load).toBe(8400 + 1565 + 40);
    });

    it('高齢者は最初の月には死なず、残りの積算が尽きた月に病死して継承が起きる（§11-113）', () => {
      // 月齢720の normal: 素の積算 19200、超過 10800 は 4320 になり、初期値 12720。月100で29か月目に 15600 へ届く
      const early = playInit(aging(720), 28);
      expect(ofKind(early, 'person_died')).toStrictEqual([]);
      const engine = playInit(aging(720), 29);
      const [death] = ofKind(engine, 'person_died');
      expect(death).toMatchObject({ month_index: START + 28, roles: { person: 'head_a' }, outcome: { reason: 'illness' } });
      expect(engine.state.factions.a.head).toBe('heir_a');
    });

    it('圧縮を切る（0）と、初期値が限度を超える高齢者は最初の月に病死する（§11-62）', () => {
      const engine = new IncidentEngine(aging(720), {
        interventions: [], config: new IncidentConfig({ MORTALITY_INIT_KNEE_MONTHS: 0 }),
      });
      engine.stepMonth(START);
      expect(ofKind(engine, 'person_died')[0]).toMatchObject({ month_index: START, roles: { person: 'head_a' } });
    });

    it('保存済みの積算がある人物は初期化で上書きされない', () => {
      const state = aging(600);
      state.persons.head_a = { ...state.persons.head_a, mortality_load: 100 };
      const engine = playInit(state, 1);
      expect(engine.state.persons.head_a.mortality_load).toBe(100 + 40);
      expect(ofKind(engine, 'person_died')).toStrictEqual([]);
    });

    it('生年の無い人物は初期化の対象にならない', () => {
      const state = aging(360, 'frail');
      delete state.persons.head_a.birth_month;
      const engine = playInit(state, 1);
      expect(engine.state.persons.head_a.mortality_load).toBe(650);
    });

    it('frail は生年があっても初期化しない（予後は生まれてからの蓄積ではない）', () => {
      const engine = playInit(aging(360, 'frail'), 1);
      expect(engine.state.persons.head_a.mortality_load).toBe(650);
      expect(ofKind(engine, 'person_died')).toStrictEqual([]);
    });
  });

  it.each([
    ['robust', 479, 10], ['robust', 480, 20], ['robust', 719, 20], ['robust', 720, 50],
    ['normal', 479, 20], ['normal', 480, 40], ['normal', 719, 40], ['normal', 720, 100],
    ['frail', 479, 650], ['frail', 720, 650],
  ] as const)('%s の月齢 %i の増分は %i', (health, months, expected) => {
    expect(playNoInit(aging(months, health), 1).state.persons.head_a.mortality_load).toBe(expected);
  });

  it('振幅 1000 でも限度は 7800〜23400 に収まり、人物ごとに1回だけ決まる', () => {
    const limits = new Set<number>();
    for (let seed = 0; seed < 40; seed++) {
      const engine = new IncidentEngine(aging(360), { worldSeed: seed, amplitude: 1000 });
      engine.stepMonth(START);
      const limit = engine.state.persons.head_a.mortality_limit!;
      engine.stepMonth(START + 1);
      expect(engine.state.persons.head_a.mortality_limit).toBe(limit);
      expect(engine.rngCounters['mortality:head_a']).toBe(1);
      limits.add(limit);
    }
    expect([Math.min(...limits), Math.max(...limits)]).toStrictEqual([7800, 23400]);
  });

  it('受け付ける最大の振幅でも、中間値があふれず限度が上下限に収まる', () => {
    const state: State = {
      ...twoSides(), factions: {}, regions: {}, campaigns: {}, relations: [],
      persons: { civilian: { ...person('a'), faction: null, role: 'retainer', birth_month: START - 360 } },
    };
    const engine = new IncidentEngine(state, { worldSeed: 0, amplitude: Number.MAX_SAFE_INTEGER });
    engine.stepMonth(START);
    expect(engine.state.persons.civilian.mortality_limit).toBe(23400);
    expect(engine.state.persons.civilian.mortality_load).toBe(360 * 20 + 20);
  });

  it('作戦中の死は作戦を中止して継承する', () => {
    const state = aging(360, 'frail');
    state.persons.head_a = { ...state.persons.head_a, mortality_load: 15200, active_campaign_id: 'c1' };
    state.campaigns.c1 = {
      attacker: 'a', commander: 'head_a', origin: 'r1', target: 'r2', troops_active: 300, supply_carried: 100,
      supply_line_ok: true, phase: 'marching', contested: false, objective_outcome: null, launch_month: START,
    };
    const engine = play(state, 1, []);
    expect(ofKind(engine, 'retreat')[0].outcome).toMatchObject({ objective_outcome: 'aborted_commander_died' });
    expect(engine.state.factions.a.head).toBe('heir_a');
  });

  it('保存と再開で積算と限度が一致する', () => {
    const run = (engine: IncidentEngine, from: number, to: number) => {
      for (let m = from; m < to; m++) engine.stepMonth(m);
      return engine;
    };
    const build = () => new IncidentEngine(aging(360, 'frail'), { worldSeed: 3, amplitude: 80 });
    const whole = run(build(), START, START + 30);
    const resumed = run(IncidentEngine.fromSnapshot(run(build(), START, START + 5).toSnapshot()), START + 5, START + 30);
    expect(resumed.toSnapshot()).toStrictEqual(whole.toSnapshot());
  });

  it.each([
    ['health', 'sick'], ['mortality_load', -1], ['mortality_load', 1.5], ['mortality_limit', 0],
  ])('不正な %s = %s は拒否する', (field, value) => {
    const state = aging(360);
    (state.persons.head_a as unknown as Record<string, unknown>)[field] = value;
    expect(() => new IncidentEngine(state)).toThrow(field);
  });
});

// ---------------------------------------------------------------- 忠誠の変動

/**
 * 当主 lord_a（50台）、嫡子 son（野望50・忠誠70）、寵愛される弟 fav、血縁のない家臣 aide。
 * b は隣国。relations は空で、何もしなければ戦は起きない。
 */
function court(): State {
  const retainer = (fid: string, stats: Record<string, number> = {}) =>
    ({ ...person(fid), role: 'retainer', stats: { ...person(fid).stats, ...stats } });
  return {
    period: { start: [1, 1], end: [6, 12] },
    factions: {
      a: { ...faction('lord_a'), heir_status: 'known', heirs: ['son', 'fav'], favored_heir: 'fav' },
      b: faction('head_b'),
    },
    persons: {
      lord_a: { ...person('a'), birth_month: START - 600 },
      son: retainer('a', { loyalty: 70 }),
      fav: retainer('a'),
      aide: retainer('a'),
      head_b: person('b'),
    },
    regions: { r1: region('a', ['r2'], { garrison: 600 }), r2: region('b', ['r1']) },
    relations: [],
    campaigns: {},
    lineage: {
      parentage: { son: { father: 'lord_a', mother: null }, fav: { father: 'lord_a', mother: null } },
      memberships: [], unions: [],
    },
  };
}

const loyalty = (engine: IncidentEngine, pid: string) => engine.state.persons[pid].stats.loyalty;
/** 勾配だけを months か月進める。 */
const drift = (state: State, months = 1) => {
  const engine = new IncidentEngine(state);
  for (let m = START; m < START + months; m++) {
    engine.ctx.month_index = m;
    advanceLoyalty(engine.ctx);
  }
  return engine;
};

describe('忠誠の勾配', () => {
  it('冷遇は -2、寵愛される子は縁の +1、血縁のない家臣は動かない', () => {
    const engine = drift(court());
    expect(['son', 'fav', 'aide', 'lord_a'].map((p) => loyalty(engine, p))).toStrictEqual([68, 81, 80, 80]);
    expect(engine.chronicle).toStrictEqual([]);
  });

  it('寵愛が無ければ嫡子も縁の +1。配偶者は期間内の婚姻だけ', () => {
    const state = court();
    delete state.factions.a.favored_heir;
    state.lineage!.unions = [{ a: 'aide', b: 'lord_a', from: START + 1, to: START + 1 }];
    expect(loyalty(drift(state), 'aide')).toBe(80);
    const engine = drift(state, 3);
    expect([loyalty(engine, 'son'), loyalty(engine, 'aide')]).toStrictEqual([73, 81]);
  });

  it('代替わりから12か月以内は -1 で、当主が代わると縁の効果は消える', () => {
    const state = court();
    delete state.factions.a.favored_heir;
    state.factions.a.head = 'fav';
    state.persons.fav.role = 'head';
    state.persons.lord_a.role = 'retainer';
    state.factions.a.head_changed_month = START - 11;
    // son は新当主の兄弟（縁の対象外）、lord_a は新当主の父
    const engine = drift(state, 3);
    expect([loyalty(engine, 'son'), loyalty(engine, 'aide'), loyalty(engine, 'lord_a')]).toStrictEqual([68, 78, 81]);
  });

  it.each([
    ['未成年', (s: State) => { s.persons.son.minor = true; }],
    ['無所属', (s: State) => { s.persons.son.faction = null; }],
    ['摂政中', (s: State) => { s.factions.a.head = null; s.factions.a.status = 'regency'; }],
    ['死亡', (s: State) => { s.persons.son.alive = false; }],
  ])('%sは動かない', (_name, change) => {
    const state = court();
    change(state);
    expect(loyalty(drift(state), 'son')).toBe(70);
  });

  it('0 と 100 で止まり、変化が無ければ stats.loyalty を作らない', () => {
    const state = court();
    state.persons.son.stats.loyalty = 1;
    delete state.persons.fav.stats.loyalty;
    delete state.persons.aide.stats.loyalty;
    const engine = drift(state, 30);
    expect([loyalty(engine, 'son'), loyalty(engine, 'fav')]).toStrictEqual([0, 100]);
    expect(engine.state.persons.aide.stats).not.toHaveProperty('loyalty');
  });

  it('忠誠を 100 に手入れしても、冷遇が続けば下がる', () => {
    const engine = play(court(), 11,
      [{ month_index: START, kind: 'set_stat', person_id: 'son', stat: 'loyalty', value: 100 }]);
    expect(loyalty(engine, 'son')).toBe(80);
  });

  it('閾値を越えた月に1回だけ記録し、差分はその記録に載る', () => {
    const engine = drift(court(), 25);
    const [record, ...rest] = ofKind(engine, 'loyalty_wavered');
    expect(rest).toStrictEqual([]);
    expect(record).toMatchObject({
      month_index: START + 17, roles: { person: 'son', faction: 'a', head: 'lord_a' }, causal_links: [],
      outcome: { loyalty: 34, source: 'gradient' },
      state_diffs: [{ path: 'persons.son.stats.loyalty', before: 36, after: 34 }],
    });
    expect(incidentTitle(record, engine.state)).toBe('sonの忠誠の揺らぎ（a・忠誠 34）');
  });

  it('調略と手入れで閾値を越えても記録しない', () => {
    const engine = play(court(), 3,
      [{ month_index: START, kind: 'set_stat', person_id: 'aide', stat: 'loyalty', value: 0 }]);
    expect(ofKind(engine, 'loyalty_wavered')).toStrictEqual([]);
  });
});

describe('寵愛の相手', () => {
  it.each([
    ['死亡', (s: State) => { s.persons.fav.alive = false; }],
    ['離反', (s: State) => { s.persons.fav.faction = 'b'; }],
  ])('%sすると無効になり、冷遇が止まる', (_name, change) => {
    const state = court();
    change(state);
    expect(loyalty(drift(state), 'son')).toBe(71);
  });

  it('当主の交代と勢力の断絶で null になり、欄の無い勢力には書かない', () => {
    const succeeded = play(court(), 1, [kill('lord_a')]);
    expect(succeeded.state.factions.a).toMatchObject({ head: 'son', favored_heir: null });
    const state = court();
    state.factions.a = { ...state.factions.a, heirs: [], heir_status: 'none' };
    state.lineage!.parentage = {};
    const extinct = play(state, 1, [kill('lord_a')]);
    expect(extinct.state.factions.a).toMatchObject({ exists: false, favored_heir: null });
    const other = play(court(), 1, [kill('head_b')]);
    expect(other.state.factions.b).not.toHaveProperty('favored_heir');
  });

  it('persons にない ID は拒否し、匿名化では ID を写像する', () => {
    const state = court();
    state.factions.a.favored_heir = 'nobody';
    expect(() => new IncidentEngine(state)).toThrow('favored_heir');
    const anon = anonymizedWorld(court());
    expect(anon.world.factions[anon.maps.factions.a].favored_heir).toBe(anon.maps.persons.fav);
  });
});

describe('合戦と忠誠', () => {
  /** a が r2 へ進軍中。aide は指揮官、son（忠誠70）は a の家臣、man_b は b の家臣。 */
  const war = (garrison: number, troops = 600): State => {
    const state = court();
    delete state.factions.a.favored_heir;
    state.relations = [{ between: ['a', 'b'], kind: 'war' }];
    state.regions.r2.garrison = garrison;
    state.factions.b = { ...state.factions.b, heir_status: 'known', heirs: ['heir_b'] };
    state.persons.heir_b = { ...person('b'), role: 'retainer' };
    state.persons.man_b = { ...person('b'), role: 'retainer' };
    state.campaigns.c1 = {
      attacker: 'a', commander: 'aide', origin: 'r1', target: 'r2', troops_active: troops, supply_carried: 999,
      supply_line_ok: true, phase: 'marching', contested: false, objective_outcome: null, launch_month: START,
    };
    state.persons.aide.active_campaign_id = 'c1';
    return state;
  };
  const fight = (state: State) => {
    const engine = new IncidentEngine(state);
    engine.ctx.month_index = START;
    processes.resolveCampaignsAndBattles(engine.ctx);
    validateInvariants(engine.state);
    return engine;
  };

  it.each([
    ['勝利と敗北', 100, 'attacker_victory', 72, 79],
    ['敗北と勝利', 2000, 'defender_victory', 69, 82],
  ])('%sは家臣に反映し、差分は合戦に載る（当主は動かない）', (_name, garrison, result, ours, theirs) => {
    const engine = fight(war(garrison));
    const [battle] = ofKind(engine, 'battle');
    expect(battle.outcome.battle_outcome).toBe(result);
    expect([loyalty(engine, 'son'), loyalty(engine, 'man_b'), loyalty(engine, 'head_b')])
      .toStrictEqual([ours, theirs, 80]);
    expect(battle.state_diffs.map((d) => d.path)).toContain('persons.son.stats.loyalty');
  });

  it.each([['引き分け', 550, 'stalemate'], ['無防備占領', 0, 'attacker_victory']])('%sは動かない', (_name, garrison, result) => {
    const engine = fight(war(garrison));
    expect(ofKind(engine, 'battle')[0].outcome.battle_outcome).toBe(result);
    expect([loyalty(engine, 'son'), loyalty(engine, 'man_b')]).toStrictEqual([70, 80]);
  });

  it('この戦で当主になった人物は増減を受けない', () => {
    const state = war(100, 3000);
    Object.assign(state.persons.aide.stats, { leadership: 100, valor: 100 });
    Object.assign(state.persons.head_b.stats, { leadership: 1, intellect: 0 });
    Object.assign(state.persons.heir_b.stats, { leadership: 0, intellect: 0 });
    state.persons.man_b.stats.leadership = 0; // 守備の指揮は当主が取る
    state.persons.heir_b.stats.loyalty = 37;
    const engine = fight(state);
    expect(ofKind(engine, 'succession')[0].roles.successor).toBe('heir_b');
    expect(loyalty(engine, 'heir_b')).toBe(37);
    expect(ofKind(engine, 'loyalty_wavered')).toStrictEqual([]);
  });

  it('敗北で閾値を越えると、合戦を原因に記録する', () => {
    const state = war(2000);
    state.persons.son.stats.loyalty = 36;
    const engine = fight(state);
    const [record] = ofKind(engine, 'loyalty_wavered');
    expect(record).toMatchObject({
      causal_links: [ofKind(engine, 'battle')[0].incident_id], outcome: { loyalty: 35, source: 'battle' },
      state_diffs: [],
    });
  });

  it('目的失敗の疲弊: 野戦勝利でも占領に失敗した攻めは攻める側にも付く（設定で切り替え・占領成功では付かない）', () => {
    const fightWith = (state: State, config: IncidentConfig) => {
      const engine = new IncidentEngine(state, { config });
      engine.ctx.month_index = START;
      processes.resolveCampaignsAndBattles(engine.ctx);
      validateInvariants(engine.state);
      return engine;
    };
    // 守備300: 攻囲無効時は野戦は攻側勝利だが残存守備が上限を超え failed_garrison_held
    const off = fightWith(war(300), new IncidentConfig({ FAILED_OBJECTIVE_EXHAUSTION: 0, SIEGE_MONTHS: 0 }));
    expect(ofKind(off, 'battle')[0].outcome).toMatchObject({
      battle_outcome: 'attacker_victory', objective_outcome: 'failed_garrison_held',
    });
    // 設定0: 攻める側は作戦終了の20だけ、守る側は敗北の20
    expect([off.state.factions.a.exhaustion, off.state.factions.b.exhaustion]).toStrictEqual([20, 20]);

    const on = fightWith(war(300), new IncidentConfig({ FAILED_OBJECTIVE_EXHAUSTION: 20, SIEGE_MONTHS: 0 }));
    // 有効時: 目的失敗の20が作戦終了の20に積み上がる。守る側は不変
    expect([on.state.factions.a.exhaustion, on.state.factions.b.exhaustion]).toStrictEqual([40, 20]);

    // 占領成功（守備100）では目的失敗の疲弊は付かない
    const occupied = fightWith(war(100), new IncidentConfig({ FAILED_OBJECTIVE_EXHAUSTION: 20, REGION_SCALE_INCOME: 0 }));
    expect(ofKind(occupied, 'battle')[0].outcome.objective_outcome).toBe('occupied');
    expect(occupied.state.factions.a.exhaustion).toBe(0);
  });
});

// ---------------------------------------------------------------- 謀反

/** 忠誠だけで margin が 35 − 忠誠 になる世界（能力値はすべて 50）。後継順位の先頭は弟。 */
function feud(loyaltyValue = 25): State {
  const state = court();
  state.factions.a.heirs = ['fav', 'son'];
  state.persons.son.stats.loyalty = loyaltyValue;
  return state;
}

const rebellion = (person_id = 'son', deciding_head_id = 'lord_a'): RebellionIntent => ({
  kind: 'rebellion', person_id, faction_id: 'a', deciding_head_id, priority_score: 70,
});

const rebel = (state: State, intents = [rebellion()]) => {
  const engine = new IncidentEngine(state);
  engine.ctx.month_index = START;
  repertoire.resolveRebellions(engine.ctx, intents);
  validateInvariants(engine.state);
  return engine;
};

const rebellionIntents = (state: State) => {
  const engine = new IncidentEngine(state);
  return repertoire.evaluateIntents(engine.state, engine.config, null as never, 0, START)
    .filter((i) => i.kind === 'rebellion' || i.kind === 'defection').map((i) => i.kind);
};

const outcomeKinds = (engine: IncidentEngine) => engine.chronicle.map((i) => i.kind);
const troops = (engine: IncidentEngine) => Object.values(engine.state.regions)
  .reduce((sum, r) => sum + r.garrison + r.mobilizable_troops, 0)
  + Object.values(engine.state.campaigns).reduce((sum, c) => sum + c.troops_active, 0);

describe('謀反の発火条件', () => {
  it('冷遇された後継候補は、離反でなく謀反に立つ', () => {
    expect(rebellionIntents(feud(35))).toStrictEqual(['rebellion']);
  });

  it.each([
    ['冷遇されていない', (s: State) => { delete s.factions.a.favored_heir; }, ['defection']],
    ['後継候補でない', (s: State) => {
      s.factions.a.heirs = ['fav'];
      delete s.lineage!.parentage!.son;
    }, ['defection']],
    ['忠誠が残っている', (s: State) => { s.persons.son.stats.loyalty = 36; }, []],
    ['野望が足りない', (s: State) => { s.persons.son.stats.ambition = 49; }, ['defection']],
    ['当主が動けない', (s: State) => { s.persons.lord_a.birth_month = START - 12; }, ['defection']],
    ['本人が未成年', (s: State) => { s.persons.son.birth_month = START - 12; }, []],
    ['本人が作戦中', (s: State) => {
      s.persons.son.active_campaign_id = 'c1';
      s.campaigns.c1 = {
        attacker: 'a', commander: 'son', origin: 'r1', target: 'r2', troops_active: 100, supply_carried: 50,
        supply_line_ok: true, phase: 'marching', contested: false, objective_outcome: null, launch_month: START,
      };
    }, ['defection']],
  ])('%sと謀反は起きない', (_name, change, expected) => {
    const state = feud(35);
    change(state);
    expect(rebellionIntents(state)).toStrictEqual(expected);
  });
});

describe('謀反の結末', () => {
  it('受け付ける最大の振幅でも、中間値があふれず margin を切り下げで出す', () => {
    // seed 0・1・3 で出目の偏りが正負の両方になる
    const signs = new Set<number>();
    for (const worldSeed of [0, 1, 3]) {
      const engine = new IncidentEngine(feud(), { worldSeed, amplitude: Number.MAX_SAFE_INTEGER });
      engine.ctx.month_index = START;
      repertoire.resolveRebellions(engine.ctx, [rebellion()]);
      validateInvariants(engine.state);
      const [record] = engine.chronicle;
      const product = BigInt(record.rng_traces[0].value - 500) * BigInt(Number.MAX_SAFE_INTEGER);
      const floored = product / 2500n - (product < 0n && product % 2500n !== 0n ? 1n : 0n);
      expect(record.outcome.margin).toBe(10 + Number(floored));
      signs.add(Math.sign(record.rng_traces[0].value - 500));
    }
    expect(signs).toStrictEqual(new Set([1, -1]));
  });

  it('忠誠が尽きていれば当主を討ち、後継順位でなく本人が継ぐ', () => {
    const engine = rebel(feud(20));
    const [record, succession, death] = engine.chronicle;
    expect(outcomeKinds(engine)).toStrictEqual(['rebellion_succeeded', 'succession', 'person_died']);
    expect(record).toMatchObject({
      roles: { person: 'son', faction: 'a', head: 'lord_a' }, causal_links: [],
      outcome: { margin: 15, fate: 'killed' },
    });
    expect(record.outcome).not.toHaveProperty('destination');
    expect(succession).toMatchObject({
      roles: { predecessor: 'lord_a', successor: 'son' }, causal_links: [record.incident_id],
    });
    expect(death).toMatchObject({ causal_links: [record.incident_id], outcome: { reason: 'rebellion' } });
    expect(death.state_diffs.filter((d) => d.path === 'persons.lord_a.role'))
      .toStrictEqual([{ path: 'persons.lord_a.role', before: 'head', after: 'former_head' }]);
    expect(engine.state.persons.lord_a).toMatchObject({ alive: false, role: 'former_head' });
    expect(engine.state.factions.a).toMatchObject({
      head: 'son', heirs: ['fav'], favored_heir: null, head_changed_month: START,
      head_change_incident_id: succession.incident_id,
    });
    expect(engine.state.persons.son).toMatchObject({ role: 'head', stats: { loyalty: 100 } });
    // 討たれた当主の子（fav）は新当主への遺恨を持つ
    expect(engine.state.persons.fav.stats.loyalty).toBe(50);
    expect(record.state_diffs.map((d) => d.path)).toContain('persons.fav.stats.loyalty');
  });

  it('忠誠が残っていれば追放し、亡命先では翌月に離反しない', () => {
    const state = feud(25);
    state.factions.a.house = 'house_a';
    state.lineage!.memberships = ['lord_a', 'son', 'fav'].map((p) => ({ person: p, house: 'house_a', kind: 'birth' }));
    const engine = rebel(state);
    expect(engine.chronicle[0]).toMatchObject({ outcome: { margin: 10, fate: 'exiled', destination: 'b' } });
    expect(engine.state.persons.lord_a).toMatchObject({ faction: 'b', role: 'exiled', stats: { loyalty: 70 } });
    expect(engine.state.lineage!.memberships!.find((m) => m.person === 'lord_a')!.to).toBe(START - 1);
    expect(engine.state.persons.fav.stats.loyalty).toBe(80);
    engine.stepMonth(START + 1);
    expect(engine.chronicle.some((i) => i.kind.startsWith('defection'))).toBe(false);
  });

  it('逃げ先の無い追放は無所属になり、旧家の所属が閉じる', () => {
    const state = feud(25);
    state.factions.a.house = 'house_a';
    state.lineage!.memberships = ['lord_a', 'son', 'fav'].map((p) => ({ person: p, house: 'house_a', kind: 'birth' }));
    state.factions.b = { ...state.factions.b, status: 'regency', head: null };
    const engine = rebel(state);
    expect(engine.chronicle[0].outcome).toStrictEqual({ margin: 10, fate: 'exiled' });
    expect(engine.state.persons.lord_a).toMatchObject({ faction: null, role: 'exiled' });
    expect(engine.state.lineage!.memberships!.find((m) => m.person === 'lord_a')!.to).toBe(START - 1);
    expect(incidentTitle(engine.chronicle[0], engine.state)).toBe('sonの謀反（a・lord_aを追放）');
  });

  it('指揮中の当主を追放すると作戦が止まり、兵は失われない', () => {
    const state = feud(25);
    state.persons.lord_a.active_campaign_id = 'c1';
    state.campaigns.c1 = {
      attacker: 'a', commander: 'lord_a', origin: 'r1', target: 'r2', troops_active: 300, supply_carried: 50,
      supply_line_ok: true, phase: 'marching', contested: false, objective_outcome: null, launch_month: START,
    };
    const before = troops(new IncidentEngine(state));
    const engine = rebel(state);
    expect(ofKind(engine, 'retreat')[0].outcome).toMatchObject({ objective_outcome: 'aborted_commander_exiled' });
    expect(engine.state.persons.lord_a.active_campaign_id).toBeNull();
    expect(troops(engine)).toBe(before);
  });

  it('拮抗すれば和解し、忠誠と疲弊が上がる（上限 100）', () => {
    const state = feud(34);
    state.factions.a.exhaustion = 4;
    expect(rebel(state).chronicle[0]).toMatchObject({ kind: 'rebellion_reconciled', outcome: { margin: 2 } });
    expect(rebel(state).state.factions.a).toMatchObject({ head: 'lord_a', exhaustion: 14, favored_heir: 'fav' });
    expect(rebel(state).state.persons.son.stats.loyalty).toBe(54);
    const tired = feud(34);
    tired.factions.a.exhaustion = 95;
    tired.persons.lord_a.stats.politics = 100;
    tired.persons.lord_a.stats.leadership = 50;
    expect(rebel(tired).state.factions.a.exhaustion).toBe(100);
  });

  const strongLord = (loyaltyValue = 34) => {
    const state = feud(loyaltyValue);
    Object.assign(state.persons.lord_a.stats, { politics: 100, leadership: 100 });
    return state;
  };

  it('力が及ばなければ他家へ逃れ、翌月に離反しない', () => {
    const engine = rebel(strongLord());
    expect(engine.chronicle[0]).toMatchObject({
      kind: 'rebellion_failed', outcome: { margin: -49, fate: 'fled', destination: 'b' },
    });
    expect(engine.state.persons.son).toMatchObject({ faction: 'b', role: 'retainer', stats: { loyalty: 70 } });
    expect(engine.state.factions.a).toMatchObject({ head: 'lord_a', heirs: ['fav'], favored_heir: 'fav' });
    engine.stepMonth(START + 1);
    expect(engine.chronicle.some((i) => i.kind.startsWith('defection'))).toBe(false);
  });

  it('逃げ先が無ければ死に、残った身内は当主への遺恨を持つ', () => {
    const state = strongLord();
    state.factions.b = { ...state.factions.b, status: 'regency', head: null };
    state.persons.wife = { ...person('a'), role: 'retainer' };
    state.lineage!.unions = [{ a: 'son', b: 'wife', from: null, to: null }];
    const engine = rebel(state);
    expect(engine.chronicle[0]).toMatchObject({ outcome: { margin: -49, fate: 'killed' } });
    expect(engine.state.persons.son).toMatchObject({ alive: false, role: 'deceased' });
    expect(engine.state.persons.wife.stats.loyalty).toBe(50);
    expect(engine.state.persons.fav.stats.loyalty).toBe(80);
    expect(incidentTitle(ofKind(engine, 'person_died')[0], engine.state)).toBe('sonの謀反による死亡');
  });

  it('老いた当主は不利になる', () => {
    const state = feud(34);
    state.persons.lord_a.birth_month = START - 720;
    expect(rebel(state).chronicle[0]).toMatchObject({ kind: 'rebellion_succeeded', outcome: { margin: 11 } });
  });
});

describe('謀反の見送りと競合', () => {
  // 隣国の調略などの見送りは数えない
  const reasons = (engine: IncidentEngine) => ofKind(engine, 'intent_rejected')
    .filter((i) => i.outcome.kind === 'rebellion' || i.outcome.kind === undefined).map((i) => i.outcome.reason);

  it('同じ勢力では忠誠の低い1件だけを解決する', () => {
    const state = feud(20);
    state.factions.a.heirs = ['fav', 'son', 'third'];
    state.persons.third = { ...person('a'), role: 'retainer', stats: { ...person('a').stats, loyalty: 10 } };
    const engine = rebel(state, [rebellion('son'), rebellion('third')]);
    expect(engine.state.factions.a.head).toBe('third');
    expect(reasons(engine)).toStrictEqual(['rebellion_already_resolved']);
    expect(incidentTitle(ofKind(engine, 'intent_rejected')[0], engine.state)).toBe('sonの謀反見送り');
  });

  it('判断した当主がいなければ head_unavailable、本人が条件を外れれば person_unavailable', () => {
    expect(reasons(rebel(feud(), [rebellion('son', 'fav')]))).toStrictEqual(['head_unavailable']);
    expect(reasons(rebel(feud(80)))).toStrictEqual(['person_unavailable']);
  });

  it('当主が同じ月に死んでも、本人が死んでも、不変条件を守って見送る', () => {
    for (const [victim, reason] of [['lord_a', 'head_unavailable'], ['son', 'person_unavailable']]) {
      const state = feud(20);
      const engine = new IncidentEngine(state, { interventions: [kill(victim)] });
      engine.stepMonth(START);
      expect(reasons(engine)).toStrictEqual([reason]);
      expect(ofKind(engine, 'rebellion_succeeded')).toStrictEqual([]);
    }
  });

  it('当主が代わった勢力の同月の出陣は見送り、同じ人物の離反は重ならない', () => {
    const engine = new IncidentEngine(feud(20));
    engine.ctx.month_index = START;
    processes.resolveConflictsAndLaunch(engine.ctx, [
      { attacker_id: 'a', deciding_head_id: 'lord_a', commander_id: 'lord_a', origin_region: 'r1',
        target_region: 'r2', troops_requested: 300, supply_requested: 30, priority_score: 200 },
      rebellion(),
    ]);
    expect(reasons(engine)).toStrictEqual(['head_or_commander_dead']);
    const month = play(feud(20), 1, []);
    expect(month.chronicle.filter((i) => i.kind.startsWith('defection'))).toStrictEqual([]);
    expect(ofKind(month, 'rebellion_succeeded')).toHaveLength(1);
  });
});

describe('謀反までの経路', () => {
  /** 嫡子の能力が当主を上回る世界。冷遇の勾配だけで忠誠が尽きる。 */
  const path = (): State => {
    const state = court();
    Object.assign(state.persons.son.stats, { leadership: 70, intellect: 60 });
    return state;
  };

  it('冷遇の減衰 → 忠誠の揺らぎ → 18か月目の謀反で、当主は追放される', () => {
    const engine = play(path(), 20, []);
    expect(engine.chronicle.filter((i) => ['loyalty_wavered', 'rebellion_succeeded', 'succession'].includes(i.kind))
      .map((i) => [i.month_index - START, i.kind]))
      .toStrictEqual([[17, 'loyalty_wavered'], [17, 'rebellion_succeeded'], [17, 'succession']]);
    expect(ofKind(engine, 'rebellion_succeeded')[0].outcome).toMatchObject({ fate: 'exiled', destination: 'b' });
    expect(engine.rngCounters).toStrictEqual({});
  });

  it('年代記の表記に内部の項目名や「当主 不在」が出ない', () => {
    const state = path();
    for (const [id, p] of Object.entries(state.persons)) p.name = `人${id.length}${id[0]}`;
    const engine = play(state, 20, []);
    const lines = engine.chronicle.flatMap((i) => [incidentTitle(i, engine.state),
      ...i.state_diffs.map((d) => diffLabel(d, engine.state))]);
    expect(lines).toContain('a家 後継候補 人3s・人3f → 人3f');
    expect(lines.join('\n')).toContain('a家 当主 人6l → 人3s');
    expect(lines.join('\n')).toContain('a家 寵愛する後継 人3f → なし');
    expect(lines.join('\n')).toContain('立場 当主 → 亡命');
    expect(lines.filter((l) => /当主 不在|favored_heir|heirs|lord_a|exiled|undefined|\[object/.test(l)))
      .toStrictEqual([]);
  });

  it('保存と再開、匿名化と時間ずらしで同じ結果になる', () => {
    const interventions: Intervention[] = [
      { month_index: START + 2, kind: 'set_stat', person_id: 'son', stat: 'loyalty', value: 40 }];
    const whole = play(path(), 20, interventions);
    expect(ofKind(whole, 'rebellion_succeeded')).toHaveLength(1);
    const resumed = IncidentEngine.fromSnapshot(play(path(), 4, interventions).toSnapshot());
    for (let m = START + 4; m < START + 20; m++) resumed.stepMonth(m);
    expect(resumed.toSnapshot()).toStrictEqual(whole.toSnapshot());

    const anon = anonymizedWorld(path(), interventions);
    expect(restoreIds(play(anon.world, 20, anon.interventions).chronicle, anon.maps)).toStrictEqual(whole.chronicle);

    const shifted = timeShiftedWorld(path(), 100, interventions);
    const later = new IncidentEngine(shifted.world, { interventions: shifted.interventions });
    for (let m = START + 1200; m < START + 1220; m++) later.stepMonth(m);
    expect(restoreMonths(later.chronicle)).toStrictEqual(whole.chronicle);
  });

  it('多シード・多振幅（500・1000 を含む）で不変条件違反が出ない', () => {
    for (const amplitude of [10, 80, 500, 1000]) {
      for (let seed = 0; seed < 20; seed++) {
        const engine = new IncidentEngine(path(), { worldSeed: seed, amplitude });
        for (let m = START; m < START + 40; m++) engine.stepMonth(m);
      }
    }
  });
});

// ---------------------------------------------------------------- 超過兵の帰農

/** 勢力 a の地域を兵数で並べた世界。維持上限は地域あたり人口上限（400）なので、超過分は excess で指定する。 */
function crowded(troops: number[], excess: number, ids = troops.map((_, i) => `r${String(i).padStart(2, '0')}`)): State {
  const total = troops.reduce((sum, t) => sum + t, 0);
  const capacity = total - excess;
  const regions = Object.fromEntries(troops.map((t, i) => {
    const share = Math.floor(capacity / troops.length) + (i < capacity % troops.length ? 1 : 0);
    // 戦禍 0・人口 share*10 で、地域の人口上限がそのまま維持上限になる
    return [ids[i], region('a', [], { garrison: t, population: share * 10 })];
  }));
  return { ...twoSides(), regions, relations: [] };
}

const economy = (state: State, config = new IncidentConfig()) => {
  const engine = new IncidentEngine(state, { config });
  engine.ctx.month_index = START;
  processes.advanceEconomyAndSupply(engine.ctx);
  return engine;
};

const troopsOf = (engine: IncidentEngine) => Object.fromEntries(Object.entries(engine.state.regions)
  .map(([id, r]) => [id, r.garrison + r.mobilizable_troops]));

const sum = (values: Record<string, number>) => Object.values(values).reduce((a, b) => a + b, 0);

describe('超過兵の帰農', () => {
  it.each([[100, 25], [25, 25], [9, 9]])('超過 %i は月に %i 減り、疲弊が 5 増える', (excess, count) => {
    const engine = economy(crowded([1000], excess));
    expect(troopsOf(engine).r00).toBe(1000 - count);
    expect(engine.state.factions.a.exhaustion).toBe(5);
  });

  it.each([
    ['500・500 で超過 25', [500, 500], 25, 25, { r00: 487, r01: 488 }],
    ['600・400 で超過 9', [600, 400], 9, 9, { r00: 595, r01: 396 }],
    ['地域が 25 を超える', Array<number>(30).fill(100), 40, 25, null],
  ])('%s: 端数を配り切る', (_name, troops, excess, count, expected) => {
    const result = troopsOf(economy(crowded(troops, excess)));
    expect(sum(result)).toBe(troops.reduce((a, b) => a + b, 0) - count);
    if (expected) expect(result).toStrictEqual(expected);
    else expect(Object.values(result)).toStrictEqual([...Array(25).fill(99), ...Array(5).fill(100)]);
  });

  it('兵数が違う地域の配分は ID の順によらず、同じ兵数の端数は ID の昇順に配る', () => {
    expect(troopsOf(economy(crowded([600, 400], 9, ['z', 'a'])))).toStrictEqual({ z: 595, a: 396 });
    expect(troopsOf(economy(crowded([500, 500], 25, ['z', 'a'])))).toStrictEqual({ z: 488, a: 487 });
  });

  it('超過していない勢力は減らない', () => {
    const engine = economy(crowded([1000], 0));
    expect(troopsOf(engine).r00).toBe(1000);
    expect(engine.state.factions.a.exhaustion).toBe(0);
  });

  it('出撃可能兵から先に減り、足りない分は守備隊から減る', () => {
    const state = crowded([1000], 100);
    Object.assign(state.regions.r00, { garrison: 990, mobilizable_troops: 10 });
    const { r00 } = economy(state, new IncidentConfig({ MAX_MONTHLY_GARRISON_REINFORCE: 0 })).state.regions;
    expect([r00.mobilizable_troops, r00.garrison]).toStrictEqual([0, 975]);
  });

  it('占領されている地域と作戦中の兵、人口は減らず、乱数も使わない', () => {
    const state = crowded([500, 500], 100);
    Object.assign(state.regions.r01, { occupier: 'b', occupying_campaign_id: 'c2', occupation_months: 1 });
    state.campaigns.c2 = {
      attacker: 'b', commander: 'head_b', origin: 'r01', target: 'r01', troops_active: 200, supply_carried: 100,
      supply_line_ok: true, phase: 'occupying', contested: false, objective_outcome: null, launch_month: START,
    };
    state.persons.head_b = { ...person('b'), active_campaign_id: 'c2' };
    state.persons.head_a = { ...person('a'), active_campaign_id: 'c1' };
    state.campaigns.c1 = {
      attacker: 'a', commander: 'head_a', origin: 'r00', target: 'r01', troops_active: 300, supply_carried: 100,
      supply_line_ok: true, phase: 'marching', contested: false, objective_outcome: null, launch_month: START,
    };
    const engine = economy(state);
    expect(troopsOf(engine)).toStrictEqual({ r00: 475, r01: 500 });
    expect(engine.state.campaigns.c1.troops_active).toBe(300);
    expect(Object.values(engine.state.regions).map((r) => r.population))
      .toStrictEqual(Object.values(state.regions).map((r) => r.population));
    expect(engine.ctx.rng.counters).toStrictEqual({});
    expect(engine.chronicle).toStrictEqual([]);
  });

  it('帰農した月は疲弊が増えて徴募せず、超過が解けた翌月から回復する', () => {
    const engine = new IncidentEngine(crowded([1000], 20));
    engine.stepMonth(START);
    expect([troopsOf(engine).r00, engine.state.factions.a.exhaustion]).toStrictEqual([980, 5]);
    engine.stepMonth(START + 1);
    expect(engine.state.factions.a.exhaustion).toBe(0);
  });

  it.each([[25, 0], [26, 20]])('超過 %i は、同じ月の侵攻評価の超過の減点が %i になる', (excess, penalty) => {
    const state = twoSides({ r1: { garrison: 0, mobilizable_troops: 1000, population: (1000 - excess) * 10,
      kokudaka: 3000 } });
    const score = (cfg: IncidentConfig) => {
      const engine = economy(state, cfg);
      // 超過の疲弊は点から除き、超過の減点だけを比べる
      engine.state.factions.a.exhaustion = 0;
      const [, entries] = processes.evaluateDecisions(engine.state, cfg, engine.ctx.rng, 0, START);
      return entries.find((e) => e.faction === 'a')!.score!;
    };
    const config = (OVER_CAPACITY_SCORE_PENALTY: number) =>
      new IncidentConfig({ OVER_CAPACITY_SCORE_PENALTY, MAX_MONTHLY_GARRISON_REINFORCE: 0 });
    expect(score(config(0)) - score(config(20))).toBe(penalty);
  });

  it('OVER_CAPACITY_DISBAND: 0 なら兵は減らない', () => {
    const engine = economy(crowded([1000], 100), new IncidentConfig({ OVER_CAPACITY_DISBAND: 0 }));
    expect(troopsOf(engine).r00).toBe(1000);
    expect(engine.state.factions.a.exhaustion).toBe(5);
  });

  it('保存と再開で一致する', () => {
    const whole = play(crowded([600, 400], 90), 4, []);
    const resumed = IncidentEngine.fromSnapshot(play(crowded([600, 400], 90), 2, []).toSnapshot());
    for (let m = START + 2; m < START + 4; m++) resumed.stepMonth(m);
    expect(resumed.toSnapshot()).toStrictEqual(whole.toSnapshot());
    expect(sum(troopsOf(whole))).toBe(1000 - 90);
  });
});

function designateAuthority(state: State, fid = 'a'): State {
  state.persons.authority = {
    ...person(fid), role: 'de_facto_leader', stats: { ...person(fid).stats, leadership: 95, ambition: 95, intellect: 95 },
  };
  state.factions[fid].de_facto_leader = 'authority';
  return state;
}

describe('実権と家督（Issue #74）', () => {
  it('入力は別人・同勢力・存命成人・実権者の役を要求する', () => {
    const world = designateAuthority(twoSides());
    for (const patch of [{ alive: false }, { faction: 'b' }, { minor: true }, { role: 'retainer' }]) {
      const copy = structuredClone(world);
      Object.assign(copy.persons.authority, patch);
      expect(() => validateInvariants(copy)).toThrow(/de_facto_leader/);
    }
    for (const id of ['not-in-world', 'head_a']) {
      const copy = structuredClone(world);
      copy.factions.a.de_facto_leader = id;
      expect(() => validateInvariants(copy)).toThrow(/de_facto_leader/);
    }
  });

  it('実権者が侵攻を決め、発進段階で代将と判断者を再検証する', () => {
    const state = designateAuthority(twoSides({ r1: { mobilizable_troops: 1200 }, r2: { garrison: 600 } }));
    state.factions.a.maintainable_troops = 5000;
    state.persons.head_a.stats = { ...person('a').stats, ambition: 0, leadership: 0, intellect: 0 };
    state.persons.retain = { ...person('a'), role: 'retainer' };
    state.persons.noncombatant = { ...state.persons.authority, role: 'house_authority' };
    const engine = new IncidentEngine(state);
    engine.ctx.month_index = START;
    const decisions = () => processes.evaluateDecisions(engine.state, engine.ctx.config, engine.ctx.rng, 0, START)[0];
    const planned = () => decisions().find((i): i is InvasionIntent => 'attacker_id' in i && i.attacker_id === 'a');
    const invasion = planned()!;
    expect(invasion).toMatchObject({ deciding_head_id: 'authority', commander_id: 'authority' });
    engine.state.factions.a.de_facto_leader = null;
    expect(planned()?.priority_score ?? 0)
      .toBeLessThan(invasion.priority_score);
    processes.resolveConflictsAndLaunch(engine.ctx, [invasion]);
    expect(ofKind(engine, 'intent_rejected')).toHaveLength(1);
    engine.state.factions.a.de_facto_leader = 'authority';
    engine.state.persons.authority.active_campaign_id = 'busy';
    expect(freeCommanders(engine.state, 'a')[0]).toBe('retain');
    processes.resolveConflictsAndLaunch(engine.ctx, [invasion]);
    expect(ofKind(engine, 'invasion_launched')[0].roles.attacker_commander).toBe('retain');
  });

  it.each(['illness', 'intervention'])('%s の死亡から直ちに実権が移り、自立の因果がつながる', (reason) => {
    const state = designateAuthority(vassalWorld(), 'lord');
    state.persons.authority.health = 'frail';
    if (reason === 'illness') state.persons.authority.mortality_load = 15200;
    const engine = play(state, 2, reason === 'intervention' ? [kill('authority')] : []);
    const [death] = ofKind(engine, 'person_died');
    const transfers = ofKind(engine, 'authority_transferred');
    expect(death.outcome.reason).toBe(reason);
    expect(transfers).toHaveLength(1);
    expect(transfers[0]).toMatchObject({
      roles: { faction: 'lord', predecessor: 'authority', successor: 'head_l' },
      causal_links: [death.incident_id], month_index: START,
    });
    expect(engine.state.factions.lord).toMatchObject({
      head: 'head_l', de_facto_leader: null, authority_transferred_month: START,
      authority_transfer_incident_id: transfers[0].incident_id,
    });
    expect(invasionDecisionMaker(engine.state, 'lord')).toBe('head_l');
    expect(ofKind(engine, 'succession')).toEqual([]);
    expect(ofKind(engine, 'vassal_independence')[0].causal_links).toContain(transfers[0].incident_id);
  });

  it.each([['authority', 'head_l'], ['head_l', 'authority']])('同月の死亡順が %s → %s でも家督だけを継ぐ',
    (first, second) => {
      const engine = play(designateAuthority(vassalWorld(), 'lord'), 1, [kill(first), kill(second)]);
      expect(engine.state.factions.lord).toMatchObject({ head: 'heir_l', de_facto_leader: null });
      expect(ofKind(engine, 'succession')).toHaveLength(1);
      expect(ofKind(engine, 'authority_transferred')).toEqual([]);
    });

  it('戦闘解決中に実権者の作戦を終了して、戦死にリンクする移行を1回だけ発行する', () => {
    const state = designateAuthority(twoSides({ r2: { garrison: 2000 } }));
    state.persons.authority.active_campaign_id = 'attack';
    state.campaigns.attack = {
      attacker: 'a', commander: 'authority', origin: 'r1', target: 'r2', phase: 'marching',
      troops_active: 200, supply_carried: 999, supply_line_ok: true, contested: false,
      objective_outcome: null, launch_month: START,
    };
    const engine = new IncidentEngine(state, { config: new IncidentConfig({ COMMANDER_DEATH_RISK: 0 }) });
    engine.ctx.month_index = START;
    processes.resolveCampaignsAndBattles(engine.ctx);
    const death = ofKind(engine, 'person_died').find((i) => i.roles.person === 'authority')!;
    expect(death.outcome.reason).toMatch(/battle|wipeout/);
    expect(engine.state.factions.a).toMatchObject({ head: 'head_a', de_facto_leader: null });
    expect(engine.state.campaigns.attack.phase).toBe('aborted');
    expect(ofKind(engine, 'authority_transferred')).toMatchObject([{ causal_links: [death.incident_id] }]);
    engine.stepMonth(START + 1);
    expect(ofKind(engine, 'authority_transferred')).toHaveLength(1);
  });

  it('実権者の離反で参照を解除し、離反にリンクする実権移行を記録する', () => {
    const state = designateAuthority(twoSides());
    state.persons.authority.stats.loyalty = 0;
    const engine = play(state, 1, []);
    expect(engine.state.persons.authority.faction).not.toBe('a');
    expect(engine.state.factions.a.de_facto_leader).toBeNull();
    expect(ofKind(engine, 'authority_transferred')).toMatchObject([{
      causal_links: [ofKind(engine, 'defection_succeeded')[0].incident_id],
      roles: { faction: 'a', predecessor: 'authority', successor: 'head_a' },
    }]);
  });

  it('存命当主の追放は家督の継承を発行し、同勢力の実権者を維持する', () => {
    const engine = rebel(designateAuthority(feud()));
    const [rebellionRecord] = ofKind(engine, 'rebellion_succeeded');
    const [succession] = ofKind(engine, 'succession');
    expect(succession).toMatchObject({ causal_links: [rebellionRecord.incident_id],
      roles: { faction: 'a', predecessor: 'lord_a', successor: 'son' } });
    expect(engine.state.persons.lord_a).toMatchObject({ alive: true, role: 'exiled' });
    expect(engine.state.factions.a).toMatchObject({ head: 'son', de_facto_leader: 'authority',
      head_changed_month: START, head_change_incident_id: succession.incident_id });
    expect(invasionDecisionMaker(engine.state, 'a')).toBe('authority');
    expect(ofKind(engine, 'authority_transferred')).toEqual([]);
  });

  it('工作員には知略で上回る家中権力者も実権者も選ばない', () => {
    const state = designateAuthority(twoSides({ r2: { garrison: 0 } }));
    state.persons.noncombatant = { ...state.persons.authority, role: 'house_authority' };
    state.persons.retain = { ...person('a'), role: 'retainer', stats: { ...person('a').stats, intellect: 80 } };
    const engine = new IncidentEngine(state, { config: new IncidentConfig({ INFILTRATION_THRESHOLD: 0 }) });
    const intents = repertoire.evaluateIntents(engine.state, engine.config, engine.ctx.rng, 0, START);
    expect(intents.filter((i) => i.kind === 'infiltration')).toMatchObject([{ agent_id: 'retain' }]);
  });

  it('内応の評価に動機の点を足すのは INFILTRATION_MOTIVE=1 のときだけ（§11-54）', () => {
    const score = (config: Record<string, number>, motives: boolean, month = START) => {
      const state = twoSides({ r2: { garrison: 0 } });
      state.persons.agent = { ...person('a'), role: 'retainer', stats: { ...person('a').stats, intellect: 80 } };
      if (motives) {
        state.invasion_motives = [
          { kind: 'request', requester: 'b', attacker: 'a', defender: 'b', target: 'r2', start_month: START, expires_month: START + 10, points: 40, source: 'test' },
          { kind: 'justification', target: 'r2', attacker: 'a', defender: 'b', start_month: START, expires_month: START + 10, points: 25, source: 'test' },
        ];
      }
      const engine = new IncidentEngine(state, { config: new IncidentConfig({ INFILTRATION_THRESHOLD: 0, ...config }) });
      const intent = repertoire.evaluateIntents(engine.state, engine.config, engine.ctx.rng, 0, month)
        .find((i) => i.kind === 'infiltration');
      return intent?.priority_score;
    };
    const base = score({}, false)!;
    expect(score({ INFILTRATION_MOTIVE: 0 }, true)).toBe(base);
    expect(score({ INFILTRATION_MOTIVE: 1 }, false)).toBe(base);
    expect(score({ INFILTRATION_MOTIVE: 1 }, true)).toBe(base + 65);
    expect(score({ INFILTRATION_MOTIVE: 1 }, true, START + 5)).toBe(base + 20 + 25);
    expect(score({ INFILTRATION_MOTIVE: 1 }, true, START + 10)).toBe(base);
    expect(() => new IncidentConfig({ INFILTRATION_MOTIVE: 2 })).toThrow(/INFILTRATION_MOTIVE/);
  });

  it('動機の記録が点と終了月を省いたら一般定数を使う（§11-57）', () => {
    const state = twoSides();
    state.invasion_motives = [
      { kind: 'request', requester: 'b', attacker: 'a', defender: 'b', target: 'r2', start_month: START, source: 'test' },
      { kind: 'justification', target: 'r2', attacker: 'a', defender: 'b', start_month: START, source: 'test' },
    ];
    const cfg = new IncidentConfig({ MOTIVE_REQUEST_POINTS: 60, MOTIVE_JUSTIFICATION_POINTS: 30, MOTIVE_MONTHS: 6 });
    const at = (month: number) => relations.invasionMotives(state, cfg, month, 'a', 'b', 'r2');
    expect(at(START)).toEqual({ request: 60, justification: 30 });
    expect(at(START + 3)).toEqual({ request: 30, justification: 30 });
    expect(at(START + 6)).toEqual({ request: 0, justification: 0 });
  });

  it('本拠を保たれた勢力の要請は、保持者と敵対する勢力にだけ導く（§11-57）', () => {
    const world = (over: (s: ReturnType<typeof twoSides>) => void = () => {}) => {
      const state = twoSides();
      state.factions.c = { ...faction('c'), home_region: 'r2' };
      state.relations = [{ between: ['a', 'b'], kind: 'hostile' }];
      over(state);
      return state;
    };
    const cfg = new IncidentConfig({ DERIVED_REQUEST_POINTS: 80 });
    const ask = (state: ReturnType<typeof twoSides>, config = cfg, holder: string | null = 'b') =>
      relations.derivedRequest(state, config, 'a', holder, 'r2');
    expect(ask(world())).toBe(80);
    expect(ask(world(), new IncidentConfig({ DERIVED_REQUEST_POINTS: 0 }))).toBe(0);
    expect(ask(world(), cfg, null)).toBe(0);
    expect(ask(world((s) => { s.relations = []; }))).toBe(0);
    expect(ask(world((s) => { s.relations.push({ between: ['c', 'b'], kind: 'subordinate' }); }))).toBe(0);
    expect(ask(world((s) => { s.factions.c.exists = false; }))).toBe(0);
    expect(ask(world((s) => { s.factions.c.home_region = 'r1'; }))).toBe(0);
    expect(() => new IncidentConfig({ DERIVED_REQUEST_POINTS: -1 })).toThrow(/DERIVED_REQUEST_POINTS/);
  });

  it('回復を求められた勢力が本拠を取ると、求めた勢力は従属する（§11-59）', () => {
    const run = (points: number) => {
      const state = twoSides({ r2: { garrison: 0 } });
      state.factions.c = { ...faction('head_c'), home_region: 'r2' };
      state.persons.head_c = person('c');
      state.relations = [{ between: ['a', 'b'], kind: 'hostile' }];
      const engine = new IncidentEngine(state, { config: new IncidentConfig({ DERIVED_REQUEST_POINTS: points }) });
      const diffs: Parameters<typeof relations.acceptPatron>[1] = [];
      relations.acceptPatron(engine.ctx, diffs, 'a', 'b', 'r2');
      return { kind: relations.relationKind(engine.state, 'a', 'c'), overlord: engine.state.factions.c.overlord };
    };
    expect(run(80)).toEqual({ kind: 'subordinate', overlord: 'a' });
    expect(run(0)).toEqual({ kind: null, overlord: undefined });
  });

  it('摂政中に後継者が確定すると摂政にリンクする継承を発行する', () => {
    const state = vassalWorld();
    state.factions.lord.heir_status = 'partial';
    state.factions.lord.heirs = [];
    state.lineage!.parentage = {}; // 血縁がいると、その月のうちに継ぐ
    const engine = play(state, 1);
    const [regency] = ofKind(engine, 'succession_unknown');
    expect(regency).toBeDefined();
    engine.state.factions.lord.heirs = ['heir_l'];
    engine.ctx.month_index = START + 1;
    processes.resolveBirthsAndRegencies(engine.ctx);
    expect(ofKind(engine, 'succession')).toMatchObject([{
      month_index: START + 1, causal_links: [regency.incident_id], roles: { successor: 'heir_l' },
    }]);
    expect(engine.state.factions.lord).toMatchObject({ head: 'heir_l', status: 'active' });
    expect(ofKind(engine, 'authority_transferred')).toEqual([]);
  });

  it('同月の実権移行と家督交代では家督交代を参照する', () => {
    const f = { ...faction('head_a'), head_changed_month: START, head_change_incident_id: 'head',
      authority_transferred_month: START, authority_transfer_incident_id: 'authority' };
    expect(latestLeadershipChange(f)).toEqual({ month: START, incidentId: 'head' });
    expect(latestLeadershipChange({ ...f, authority_transferred_month: START + 1 }))
      .toEqual({ month: START + 1, incidentId: 'authority' });
  });

  it('匿名化と年号シフトは参照、死亡の因果、状態、差分と初期の絶対月を復元できる', () => {
    const world = designateAuthority(vassalWorld(), 'lord');
    world.factions.lord.authority_transferred_month = START - 1;
    world.factions.v.authority_transferred_month = null;
    const interventions = [kill('authority')];
    const original = play(world, 2, interventions);
    const anonymous = anonymizedWorld(world, interventions);
    const fid = anonymous.maps.factions.lord;
    expect(anonymous.world.factions[fid].de_facto_leader).toBe(anonymous.maps.persons.authority);
    const renamed = play(anonymous.world, 2, anonymous.interventions);
    const meaningful = ({ state: { meta: _meta, ...state }, chronicle }: IncidentEngine) => ({ state, chronicle });
    expect(restoreIds(meaningful(renamed), anonymous.maps)).toEqual(meaningful(original));
    const shifted = timeShiftedWorld(world, 100, interventions);
    expect(shifted.world.factions.lord.authority_transferred_month).toBe(START - 1 + 1200);
    expect(shifted.world.factions.v.authority_transferred_month).toBeNull();
    const later = new IncidentEngine(shifted.world, { interventions: shifted.interventions });
    later.stepMonth(START + 1200);
    later.stepMonth(START + 1201);
    expect(restoreMonths(meaningful(later))).toEqual(meaningful(original));
  });
});

function abdicationWorld(priorSplit = true): State {
  const state = twoSides();
  state.relations = [];
  state.factions.a = {
    ...state.factions.a, house: 'house_a', heirs: ['head_a', 'heir'], heir_status: 'partial',
    head_changed_month: START - 1, head_change_incident_id: `inc-${START - 1}-0001`,
  };
  state.persons.heir = { ...person('a'), role: 'retainer', minor: true };
  const precedent = { basis: 'model', evidence_type: 'unverified', confidence: 'possible', source: 'synthetic' } as const;
  state.lineage = {
    houses: {
      unused_house: { prior_split_authority: precedent },
      house_a: priorSplit ? { prior_split_authority: precedent } : {},
    },
    memberships: ['head_a', 'heir'].map((pid) => ({ person: pid, house: 'house_a', kind: 'birth' })),
  };
  return state;
}

describe('生前譲渡（Issue #85）', () => {
  it.each([[true, 534, 26], [false, 25, 2000]])(
    '先例あり=%s の到達月または頭打ちを匿名・年号シフト後も保つ', (priorSplit, increment, months) => {
      const world = abdicationWorld(priorSplit);
      const anonymous = anonymizedWorld(world);
      expect(anonymous.world.lineage!.houses![anonymous.maps.houses.unused_house])
        .toEqual(world.lineage!.houses!.unused_house);
      for (const [state, fid, start] of [
        [world, 'a', START], [anonymous.world, anonymous.maps.factions.a, START],
        [timeShiftedWorld(world).world, 'a', START + 1200],
      ] as const) {
        const engine = new IncidentEngine(state);
        for (let i = 0; i < months; i++) {
          engine.ctx.month_index = start + i;
          processes.resolveAbdications(engine.ctx);
          if (i === 0) expect(engine.state.factions[fid].abdication_progress).toMatchObject({ load: increment, limit: 10000 });
        }
        expect(ofKind(engine, 'abdication').map((i) => i.month_index)).toEqual(priorSplit ? [start + months - 1] : []);
        if (!priorSplit) expect(engine.state.factions[fid].abdication_progress?.load).toBe(7500);
        expect(engine.rngCounters).toEqual({});
      }
    },
  );

  it.each([[false, 39, 25, 75], [false, 60, 125, 371], [true, 40, 667, 1956], [true, 60, 1334, 3823]])(
    '先例あり=%s、当主%s歳の初月と後継候補の成人到達月の譲渡圧', (priorSplit, age, firstLoad, secondLoad) => {
      const world = abdicationWorld(priorSplit);
      world.persons.head_a.birth_month = START - age * 12;
      world.persons.heir.birth_month = START + 1 - 15 * 12;
      // 譲渡圧の検証が主題のため、年齢による病死の初期化（§11-62）は切る（60歳の当主が初月に病死してしまう）
      const engine = new IncidentEngine(world, { config: new IncidentConfig({ MORTALITY_AGE_INIT: 0 }) });
      engine.run(START, START);
      expect(engine.state.factions.a.abdication_progress?.load).toBe(firstLoad);
      engine.run(START + 1, START + 1);
      expect(engine.state.factions.a.abdication_progress?.load).toBe(secondLoad);
    },
  );

  it('作戦中は積算を保留し、若年継承後も前当主が判断と指揮を担う', () => {
    const engine = new IncidentEngine(abdicationWorld());
    engine.ctx.month_index = START;
    processes.resolveAbdications(engine.ctx);
    const faction = engine.state.factions.a;
    engine.state.persons.head_a.active_campaign_id = 'campaign';
    engine.ctx.month_index++;
    processes.resolveAbdications(engine.ctx);
    expect(faction.abdication_progress?.load).toBe(534);
    engine.state.persons.head_a.active_campaign_id = null;
    for (let i = 0; i < 25; i++) {
      engine.ctx.month_index++;
      processes.resolveAbdications(engine.ctx);
    }
    const [abdication] = ofKind(engine, 'abdication');
    expect(abdication).toMatchObject({
      month_index: START + 26, roles: { faction: 'a', predecessor: 'head_a', successor: 'heir' },
      causal_links: [], outcome: { candidates: [{ person: 'head_a', eligible: false, reason: 'current_head' },
        { person: 'heir', eligible: true, reason: null }], load: 10107, limit: 10000 },
    });
    expect(faction).toMatchObject({ head: 'heir', status: 'active', de_facto_leader: 'head_a',
      head_change_incident_id: abdication.incident_id, abdication_progress: null, heirs: ['head_a'] });
    expect(latestLeadershipChange(faction)).toEqual({ month: START - 1, incidentId: `inc-${START - 1}-0001` });
    expect(invasionDecisionMaker(engine.state, 'a')).toBe('head_a');
    expect(freeCommanders(engine.state, 'a')).toEqual(['head_a']);
    engine.ctx.month_index++;
    processes.resolveAbdications(engine.ctx);
    expect(faction.abdication_progress).toBeNull();
  });

  it.each(['ordinary', 'ranked-former-head', 'restoration', 'both-die'])(
    '後継当主死亡後の家督と実権（%s）', (mode) => {
      const engine = new IncidentEngine(abdicationWorld());
      const { state, ctx } = engine;
      for (let i = 0; i < 26; i++) {
        ctx.month_index = START + i;
        processes.resolveAbdications(ctx);
      }
      const f = state.factions.a;
      f.heirs = mode === 'ranked-former-head' ? ['head_a'] : [];
      if (mode === 'ordinary') {
        state.persons.other = { ...person('a'), role: 'retainer' };
        state.lineage!.memberships!.push({ person: 'other', house: 'house_a', kind: 'birth' });
        f.heirs = ['other'];
      }
      ctx.month_index++;
      const death = succession.killPerson(ctx, 'heir', null, 'intervention');
      if (mode === 'both-die') succession.killPerson(ctx, 'head_a', null, 'intervention');
      succession.resolveDeathsAndSuccession(ctx);
      const [change] = ofKind(engine, mode === 'both-die' ? 'succession_unknown' : 'succession');
      const successor = mode === 'ordinary' ? 'other' : mode === 'both-die' ? null : 'head_a';
      expect(f).toMatchObject({ head: successor, status: successor ? 'active' : 'regency',
        de_facto_leader: mode === 'ordinary' ? 'head_a' : null,
        head_change_incident_id: change.incident_id, leadership_head_change_incident_id: change.incident_id });
      expect(change.causal_links).toEqual([death.incident_id]);
      expect(ofKind(engine, 'authority_transferred')).toEqual([]);
      if (successor) expect(state.persons[successor].role).toBe('head');
      if (mode === 'ordinary') expect(invasionDecisionMaker(state, 'a')).toBe('head_a');
      validateInvariants(state);
    },
  );

  it.each(['switch_faction', 'independence', 'following_child', 'failed'] as const)('前当主の離反による実権移行（%s）', (mode) => {
    const world = abdicationWorld();
    const engine = new IncidentEngine(world, {
      config: new IncidentConfig({ DEFECTION_SUCCESS_MARGIN: mode === 'failed' ? 1000 : 0 }),
    });
    for (let i = 0; i < 26; i++) {
      engine.ctx.month_index = START + i;
      processes.resolveAbdications(engine.ctx);
    }
    const { state, ctx } = engine;
    const independence = mode === 'independence' || mode === 'following_child';
    if (independence) {
      state.regions.home = region('a', ['r1'], { kokudaka: 100 });
      state.regions.r1.neighbors.push('home');
    }
    const defector = mode === 'following_child' ? 'retainer' : 'head_a';
    if (mode === 'following_child') {
      state.persons.retainer = { ...person('a'), role: 'retainer' };
      state.lineage!.parentage = { head_a: { father: defector, mother: null } };
    }
    state.persons[defector].stats.loyalty = 0;
    ctx.month_index++;
    repertoire.resolveDefections(ctx, [{
      kind: 'defection', mode: independence ? 'independence' : 'switch_faction',
      person_id: defector, origin_faction_id: 'a', target_faction_id: independence ? null : 'b', priority_score: 100,
    }]);
    if (mode === 'failed') {
      expect(ofKind(engine, 'defection_failed')).toHaveLength(1);
      expect(ofKind(engine, 'authority_transferred')).toEqual([]);
      expect(invasionDecisionMaker(state, 'a')).toBe('head_a');
      return;
    }
    const [defection] = ofKind(engine, 'defection_succeeded');
    const [transfer] = ofKind(engine, 'authority_transferred');
    expect(transfer).toMatchObject({ roles: { faction: 'a', predecessor: 'head_a', successor: 'heir' },
      causal_links: [defection.incident_id] });
    expect(ofKind(engine, 'authority_transferred')).toHaveLength(1);
    expect(latestLeadershipChange(state.factions.a)).toEqual({ month: ctx.month_index, incidentId: transfer.incident_id });
    expect(invasionDecisionMaker(state, 'a')).toBe('heir');
    expect(freeCommanders(state, 'a')).toEqual([]);
    validateInvariants(state);
  });

  it('進捗・限度・乱数カウンタを復元し、候補の戦死でその組を破棄する', () => {
    const engine = new IncidentEngine(abdicationWorld(), { amplitude: 20, worldSeed: 3 });
    engine.run(START, START + 1);
    const saved = engine.toSnapshot();
    expect(saved.rng_counters['abdication:a']).toBe(1);
    const restored = IncidentEngine.fromSnapshot(saved);
    expect(restored.toSnapshot()).toEqual(saved);
    expect(() => IncidentEngine.fromSnapshot({ ...saved, rule_version: 'e4-0.12' })).toThrow(/rule_version/);
    for (const run of [engine, restored]) {
      run.run(START + 2, START + 2);
      const death = succession.killPerson(run.ctx, 'heir', 'battle', 'battle');
      succession.resolveDeathsAndSuccession(run.ctx);
      expect(death.state_diffs).toContainEqual(expect.objectContaining({ path: 'factions.a.abdication_progress', after: null }));
      expect(run.toSnapshot().state.factions.a.abdication_progress).toBeNull();
      expect(run.rngCounters['abdication:a']).toBe(1);
    }
    expect(restored.toSnapshot()).toEqual(engine.toSnapshot());
  });
});

describe('譲渡候補の月内失効', () => {
  it.each([0, 20])('潜入開始で進捗を破棄し、同月内に復帰しても限度を引き継がない（振幅%s）', (amplitude) => {
    const world = abdicationWorld();
    world.persons.heir.minor = false;
    const engine = new IncidentEngine(world, { amplitude });
    const { ctx, state } = engine;
    ctx.month_index = START;
    processes.resolveAbdications(ctx);
    const f = state.factions.a;
    expect(f.abdication_progress).toMatchObject({ successor: 'heir', load: 534 });
    repertoire.resolveInfiltrations(ctx, [{
      kind: 'infiltration', actor_id: 'a', deciding_head_id: 'head_a', agent_id: 'heir',
      target_region: 'r2', priority_score: 100,
    }]);
    const [started] = ofKind(engine, 'infiltration_started');
    expect(started.state_diffs).toContainEqual(expect.objectContaining({ path: 'factions.a.abdication_progress', after: null }));
    expect(f.abdication_progress).toBeNull();
    processes.resolveAbdications(ctx);
    expect(f.abdication_progress).toBeNull();
    state.relations = [{ between: ['a', 'b'], kind: 'alliance' }];
    reconcile.reconcileInfiltrations(ctx, started.incident_id);
    expect(ofKind(engine, 'infiltration_aborted')).toHaveLength(1);
    expect(f.abdication_progress).toBeNull();
    ctx.month_index++;
    processes.resolveAbdications(ctx);
    expect(f.abdication_progress).toMatchObject({ head: 'head_a', successor: 'heir', load: 534 });
    if (amplitude === 0) {
      expect(f.abdication_progress?.limit).toBe(10000);
      expect(engine.rngCounters).toEqual({});
    } else expect(engine.rngCounters['abdication:a']).toBe(2);
  });

  it('候補の離反事件に進捗の失効を記録する', () => {
    const world = abdicationWorld();
    world.persons.heir.minor = false;
    world.persons.heir.stats.loyalty = 0;
    const engine = new IncidentEngine(world);
    const { ctx, state } = engine;
    ctx.month_index = START;
    processes.resolveAbdications(ctx);
    expect(state.factions.a.abdication_progress?.successor).toBe('heir');
    repertoire.resolveDefections(ctx, [{
      kind: 'defection', mode: 'switch_faction', person_id: 'heir',
      origin_faction_id: 'a', target_faction_id: 'b', priority_score: 100,
    }]);
    expect(ofKind(engine, 'defection_succeeded')[0].state_diffs)
      .toContainEqual(expect.objectContaining({ path: 'factions.a.abdication_progress', after: null }));
    expect(state.factions.a.abdication_progress).toBeNull();
  });

  it('次点候補の積算中に上位候補が帰還したら、解除事件に失効を記録する', () => {
    const world = abdicationWorld();
    world.persons.heir.minor = false;
    world.persons.backup = { ...person('a'), role: 'retainer', minor: true };
    world.factions.a.heirs!.push('backup');
    world.lineage!.memberships!.push({ person: 'backup', house: 'house_a', kind: 'birth' });
    const engine = new IncidentEngine(world);
    const { ctx, state } = engine;
    ctx.month_index = START;
    repertoire.resolveInfiltrations(ctx, [{
      kind: 'infiltration', actor_id: 'a', deciding_head_id: 'head_a', agent_id: 'heir',
      target_region: 'r2', priority_score: 100,
    }]);
    processes.resolveAbdications(ctx);
    expect(state.factions.a.abdication_progress?.successor).toBe('backup');
    state.relations = [{ between: ['a', 'b'], kind: 'alliance' }];
    reconcile.reconcileInfiltrations(ctx);
    expect(ofKind(engine, 'infiltration_aborted')[0].state_diffs)
      .toContainEqual(expect.objectContaining({ path: 'factions.a.abdication_progress', after: null }));
    expect(state.factions.a.abdication_progress).toBeNull();
  });
});

// ---------------------------------------------------------------- 戦と村（Issue #98）

describe('戦と村（Issue #98）', () => {
  const cfg = (o: Record<string, number> = {}) => new IncidentConfig(o);
  const forageOn = FORAGE_REGRESSION;

  /** 占領中の作戦 c1（a の r1 → b の r2）。 */
  function occupying(opts: { carried?: number; troops?: number; targetStock?: number; originStock?: number;
    treasury?: number; lineOk?: boolean; devastation?: number } = {}) {
    const state = twoSides({
      r1: { supply_stock: opts.originStock ?? 0, garrison: 300 },
      r2: { occupier: 'a', occupying_campaign_id: 'c1', occupation_months: 1, supply_stock: opts.targetStock ?? 0,
        devastation: opts.devastation ?? 0 },
    });
    state.factions.a.treasury_supply = opts.treasury ?? 0;
    state.campaigns.c1 = {
      attacker: 'a', commander: 'head_a', origin: 'r1', target: 'r2', troops_active: opts.troops ?? 400,
      supply_carried: opts.carried ?? 100, supply_line_ok: true, phase: 'occupying', contested: false,
      objective_outcome: null, launch_month: START - 1,
    };
    state.persons.head_a = { ...person('a'), active_campaign_id: 'c1' };
    if (opts.lineOk === false) state.regions.r1.controller = 'b';
    return state;
  }
  const upkeep = (state: State, config: IncidentConfig) => {
    const engine = new IncidentEngine(state, { config });
    engine.ctx.month_index = START;
    const events: any[] = [];
    engine.ctx.economyProbe = (e) => events.push(e);
    processes.settleOccupationUpkeep(engine.ctx, 'c1');
    return { engine, events };
  };
  const stores = (s: State) => ({
    target: s.regions.r2.supply_stock, carried: s.campaigns.c1.supply_carried,
    origin: s.regions.r1.supply_stock, treasury: s.factions.a.treasury_supply,
  });
  const total = (s: State) => {
    const v = stores(s);
    return BigInt(v.target) + BigInt(v.carried) + BigInt(v.origin) + BigInt(v.treasury);
  };

  it('動員: 出征元の生産だけが (100−労働損失)% に落ちる。守備隊・出撃可能兵は効かない', () => {
    const base = (garrison: number, mobile: number) => {
      const s = twoSides({ r1: { kokudaka: 10000, population: 1000, garrison, mobilizable_troops: mobile } });
      s.campaigns.c1 = {
        attacker: 'a', commander: 'head_a', origin: 'r1', target: 'r2', troops_active: 100, supply_carried: 100,
        supply_line_ok: true, phase: 'marching', contested: false, objective_outcome: null, launch_month: START,
      };
      s.persons.head_a = { ...person('a'), active_campaign_id: 'c1' };
      const e = new IncidentEngine(s, { config: cfg({ LEVY_LABOR_WEIGHT_PERCENT: 200 }) });
      e.ctx.month_index = START;
      const ev: any[] = [];
      e.ctx.economyProbe = (x) => ev.push(x);
      processes.advanceEconomyAndSupply(e.ctx);
      return ev.find((x) => x.kind === 'production' && x.rid === 'r1').amount;
    };
    // away 100 × 200 / 1000 = 20% → 10000×100/1000=1000 の 80%
    expect(base(300, 0)).toBe(800);
    expect(base(50, 900)).toBe(800);
  });

  it('動員: 重み 0・不在 0 は現行式と一致し、人口 0 でもゼロ除算せず 100 で頭打ち', () => {
    expect(processes.laborLossPercent(0, 1000, 300)).toBe(0);
    expect(processes.laborLossPercent(500, 1000, 0)).toBe(0);
    expect(processes.laborLossPercent(10, 0, 200)).toBe(100);
    expect(processes.laborLossPercent(100, 1000, 200)).toBe(20);
    expect(processes.laborLossPercent(1e14, 1e14, 300)).toBe(100);
    expect(processes.regionProduction(1000, 20, 0)).toBe(80);
  });

  it('動員: 整数範囲の境界（荒廃 0）', () => {
    expect(processes.regionProduction(1e12, 0, 0)).toBe(100_000_000_000);
    expect(processes.regionProduction(1e12, 0, 20)).toBe(80_000_000_000);
    expect(processes.regionProduction(90_071_992_547_409, 0, 0)).toBe(9_007_199_254_740);
    expect(processes.regionProduction(90_071_992_547_409, 0, 1)).toBe(8_917_127_262_193);
    expect(() => processes.regionProduction(90_071_992_547_410, 0, 0)).toThrow(RangeError);
    expect(() => processes.regionProduction(90_071_992_547_410, 0, 1)).toThrow(RangeError);
  });

  it('定数の範囲は構築時に検査する', () => {
    for (const bad of <Record<string, number>[]>[{ FORAGE_LOSS_PERCENT: 100 }, { FORAGE_LOSS_PERCENT: -1 }, { FORAGE_LOSS_PERCENT: 1.5 },
      { FORAGE_ENABLED: 2 }, { FORAGE_DEVASTATION: -1 }, { LEVY_LABOR_WEIGHT_PERCENT: -1 }]) {
      expect(() => cfg(bad)).toThrow();
    }
    expect(() => cfg({ FORAGE_LOSS_PERCENT: 99 })).not.toThrow();
  });

  it('調達: 持参が足りていても占領地の在庫から先に取り、本国からは引かない', () => {
    // need = 400×5/100 = 20。p=30 → draw = floor(100×19/70)+1 = 28、lost = 8、net = 20
    const { engine, events } = upkeep(occupying({ targetStock: 50, originStock: 40, treasury: 40 }),
      cfg({ ...forageOn }));
    expect(stores(engine.state)).toStrictEqual({ target: 22, carried: 100, origin: 40, treasury: 40 });
    const up = events.find((e) => e.kind === 'upkeep');
    expect([up.need, up.foraged, up.lost, up.fromOrigin, up.fromTreasury, up.exhausted])
      .toStrictEqual([20, 28, 8, 0, 0, false]);
    expect(ofKind(engine, 'foraging')).toHaveLength(1);
  });

  it('調達: 占領地で足りない分は持参・本国から賄う', () => {
    const { engine } = upkeep(occupying({ carried: 0, targetStock: 10, originStock: 4, treasury: 50 }),
      cfg({ ...forageOn }));
    // taken 10, lost 3, net 7 → need' 13: origin 4, treasury 9
    expect(stores(engine.state)).toStrictEqual({ target: 0, carried: 0, origin: 0, treasury: 41 });
  });

  it('調達: 端数', () => {
    const one = (need: number, p: number) => processes.forageDraw(need, p);
    const loss = (taken: number, p: number) => Math.floor(taken * p / 100);
    expect([one(1, 50), loss(one(1, 50), 50)]).toStrictEqual([1, 0]);
    expect([one(2, 50), loss(one(2, 50), 50)]).toStrictEqual([3, 1]);
    expect(one(7, 0)).toBe(7);
    for (const need of [1, 2, 5, 33]) {
      const d = one(need, 99);
      expect(d - loss(d, 99)).toBe(need);
      expect(d - 1 - loss(d - 1, 99)).toBeLessThan(need);
    }
    // 在庫 0 では引かず、荒廃も出来事も出ない
    const { engine } = upkeep(occupying({ targetStock: 0 }), cfg({ ...forageOn }));
    expect(engine.state.regions.r2.devastation).toBe(0);
    expect(ofKind(engine, 'foraging')).toHaveLength(0);
  });

  it('調達: 収支（充足は need + lost、不足は持参も失う）', () => {
    const ok = occupying({ targetStock: 50, originStock: 40, treasury: 40 });
    const before = total(ok);
    const r = upkeep(ok, cfg({ ...forageOn }));
    expect(before - total(r.engine.state)).toBe(20n + 8n);

    const short = occupying({ carried: 3, targetStock: 5, originStock: 2, treasury: 1 });
    const b2 = total(short);
    const r2 = upkeep(short, cfg({ ...forageOn }));
    // taken 5, lost 1, net 4 → need' 16。持参 3 + origin 2 + treasury 1 = 6 < 16
    expect(r2.engine.state.campaigns.c1.supply_carried).toBe(0);
    expect(ofKind(r2.engine, 'supply_exhausted')).toHaveLength(1);
    // 減少 = taken + 元の持参 + 本国・蔵から引いた分（持参は 0 に失われる）
    expect(b2 - total(r2.engine.state)).toBe(5n + 3n + 3n);
  });

  it('調達: 補給線が切れていても占領地の在庫で足りれば兵站切れにならない', () => {
    const { engine } = upkeep(occupying({ carried: 0, targetStock: 50, lineOk: false }), cfg({ ...forageOn }));
    expect(ofKind(engine, 'supply_exhausted')).toHaveLength(0);
    expect(engine.state.campaigns.c1.supply_line_ok).toBe(false);
  });

  it('調達: 荒廃は調達のあった月だけ増え、100 で頭打ち', () => {
    expect(upkeep(occupying({ targetStock: 50 }), cfg({ ...forageOn })).engine.state.regions.r2.devastation).toBe(10);
    expect(upkeep(occupying({ targetStock: 50, devastation: 95 }), cfg({ ...forageOn })).engine.state.regions.r2
      .devastation).toBe(100);
    expect(upkeep(occupying({ targetStock: 0 }), cfg({ ...forageOn })).engine.state.regions.r2.devastation).toBe(0);
  });

  it('調達: FORAGE_ENABLED = 0 は現行どおり（調達なし）', () => {
    const { engine } = upkeep(occupying({ targetStock: 50, carried: 100 }), cfg());
    expect(stores(engine.state)).toStrictEqual({ target: 50, carried: 80, origin: 0, treasury: 0 });
    expect(ofKind(engine, 'foraging')).toHaveLength(0);
  });

  it('foraging の記録・差分・要約', () => {
    const { engine } = upkeep(occupying({ targetStock: 50 }), cfg({ ...forageOn }));
    const inc = ofKind(engine, 'foraging')[0];
    expect([inc.campaign_id, inc.region_id]).toStrictEqual(['c1', 'r2']);
    expect(inc.roles).toStrictEqual({ attacker: 'a', attacker_commander: 'head_a', defender: 'b' });
    expect(inc.outcome).toStrictEqual({ foraged: 28, lost: 8 });
    expect(inc.state_diffs).toStrictEqual([
      { path: 'regions.r2.supply_stock', before: 50, after: 22 },
      { path: 'regions.r2.devastation', before: 0, after: 10 },
    ]);
    expect(incidentTitle(inc, engine.state)).toContain('現地調達');
  });

  it('安全整数の境界: 持参が上限でも例外にならず、持参は変わらない', () => {
    const max = Number.MAX_SAFE_INTEGER;
    const s = occupying({ carried: max, troops: 40, targetStock: 3 }); // need = 2
    const before = total(s);
    const { engine } = upkeep(s, cfg({ FORAGE_ENABLED: 1, FORAGE_LOSS_PERCENT: 50, FORAGE_DEVASTATION: 10 }));
    expect(engine.state.campaigns.c1.supply_carried).toBe(max);
    expect(engine.state.regions.r2.supply_stock).toBe(0);
    expect(before - total(engine.state)).toBe(3n);
    expect(ofKind(engine, 'foraging')[0].outcome).toStrictEqual({ foraged: 3, lost: 1 });
  });

  it('economyProbe: 付けても状態・年代記は変わらない', () => {
    const run = (probe: boolean) => {
      const e = new IncidentEngine(occupying({ targetStock: 50, originStock: 40, treasury: 40 }),
        { config: cfg({ ...forageOn }) });
      if (probe) { e.ctx.economyProbe = () => {}; e.ctx.capacityProbe = () => {}; }
      e.ctx.month_index = START;
      processes.advanceEconomyAndSupply(e.ctx);
      return [e.state, e.chronicle];
    };
    expect(run(true)).toStrictEqual(run(false));
  });

  it('調達: 荒廃の増分が受理される上限値でも精算が完了し、荒廃は 100 になる', () => {
    const { engine } = upkeep(occupying({ targetStock: 50, devastation: 10 }),
      cfg({ ...forageOn, FORAGE_DEVASTATION: Number.MAX_SAFE_INTEGER }));
    expect(engine.state.regions.r2.devastation).toBe(100);
    expect(ofKind(engine, 'foraging')[0].state_diffs).toContainEqual(
      { path: 'regions.r2.devastation', before: 10, after: 100 });
  });

  describe('economyProbe と実在庫の照合', () => {
    const settle = (state: State, config: IncidentConfig) => {
      const before = stores(state);
      const { engine, events } = upkeep(state, config);
      const after = stores(engine.state);
      const up = events.find((e) => e.kind === 'upkeep');
      return { before, after, up };
    };

    it.each([
      ['充足（本国・蔵から引く）', { carried: 0, targetStock: 10, originStock: 4, treasury: 50 }],
      ['補給線切れ', { carried: 0, targetStock: 50, lineOk: false, treasury: 50 }],
      ['不足', { carried: 3, targetStock: 5, originStock: 2, treasury: 1 }],
      ['調達のみで充足', { targetStock: 50, originStock: 40, treasury: 40 }],
    ])('upkeep: %s', (_name, opts) => {
      const { before, after, up } = settle(occupying(opts), cfg({ ...forageOn }));
      expect(before.target - after.target).toBe(up.foraged);
      expect(before.origin - after.origin).toBe(up.fromOrigin);
      expect(before.treasury - after.treasury).toBe(up.fromTreasury);
      expect(up.exhausted).toBe(after.carried === 0 && before.carried + up.fromOrigin + up.fromTreasury < up.need - (up.foraged - up.lost));
    });

    it('production: 地域在庫と蔵の実増分に一致する（出征元の労働損失つき）', () => {
      const s = twoSides({ r1: { kokudaka: 10000, population: 1000, garrison: 300, mobilizable_troops: 0, supply_stock: 10 } });
      s.campaigns.c1 = {
        attacker: 'a', commander: 'head_a', origin: 'r1', target: 'r2', troops_active: 100, supply_carried: 100,
        supply_line_ok: true, phase: 'marching', contested: false, objective_outcome: null, launch_month: START,
      };
      s.persons.head_a = { ...person('a'), active_campaign_id: 'c1' };
      const e = new IncidentEngine(s, { config: cfg({ LEVY_LABOR_WEIGHT_PERCENT: 200 }) });
      e.ctx.month_index = START;
      const ev: any[] = [];
      e.ctx.economyProbe = (x) => ev.push(x);
      const stock0 = e.state.regions.r1.supply_stock;
      const treasury0 = e.state.factions.a.treasury_supply;
      // 徴募で在庫が減らないよう、人口上限の余地を使い切らせる
      e.state.regions.r1.mobilizable_troops = 100000;
      processes.advanceEconomyAndSupply(e.ctx);
      const p = ev.find((x) => x.kind === 'production' && x.rid === 'r1');
      expect(p.amount).toBe(800);
      expect(p.regionShare + p.treasuryShare).toBe(p.amount);
      expect(e.state.regions.r1.supply_stock - stock0).toBe(p.regionShare);
      const others = ev.filter((x) => x.kind === 'production' && x.controller === 'a');
      expect(e.state.factions.a.treasury_supply - treasury0)
        .toBe(others.reduce((sum, x) => sum + x.treasuryShare, 0));
    });
  });

  describe('荒廃の回復（stepMonth 経由）', () => {
    it('月初に占領中の作戦の対象は回復せず、対象外は月 1 減る', () => {
      const state = occupying();
      state.regions.r1.devastation = 5;
      state.regions.r2.devastation = 20;
      const e = new IncidentEngine(state, { config: cfg() });
      e.ctx.month_index = START;
      processes.advanceEconomyAndSupply(e.ctx);
      expect([e.state.regions.r1.devastation, e.state.regions.r2.devastation]).toStrictEqual([4, 20]);
    });

    const devAt = (e: IncidentEngine, from: number, to: number, rid = 'r2') => {
      const out: number[] = [];
      for (let m = from; m <= to; m++) { e.stepMonth(m); out.push(e.state.regions[rid].devastation); }
      return out;
    };

    it('荒廃 0 から占領を 1 回通す: 調達 1 回で 20、支配移転の翌々月から月 1 で戻り START+21 に 0', () => {
      const e = new IncidentEngine(recoveryWorld([START], 21), { config: cfg({ ...forageOn, REGION_SCALE_INCOME: 0 }) });
      e.stepMonth(START);
      expect(e.state.regions.r2.devastation).toBe(10);
      expect(e.state.regions.r2.occupier).toBe('a');
      const c = Object.values(e.state.campaigns)[0];
      const need = Math.max(1, Math.floor(c.troops_active * 5 / 100));
      expect(c.supply_carried).toBeGreaterThan(need);
      expect(e.state.regions.r2.supply_stock).toBeGreaterThanOrEqual(processes.forageDraw(need, 30));
      e.stepMonth(START + 1);
      expect(ofKind(e, 'foraging')).toHaveLength(1);
      expect(e.state.regions.r2.devastation).toBe(20);
      expect(e.state.regions.r2.controller).toBe('a');
      expect(e.state.regions.r2.occupier).toBeNull();
      const rest = devAt(e, START + 2, START + 21);
      expect(rest[0]).toBe(19);
      expect(rest.at(-1)).toBe(0);
      expect(rest.filter((d) => d === 0)).toHaveLength(1);
    });

    it('占領地の在庫が 0 なら調達 0 回で、ピークは 10', () => {
      const e = new IncidentEngine(recoveryWorld([START], 21), { config: cfg({ ...forageOn, REGION_SCALE_INCOME: 0 }) });
      e.stepMonth(START);
      e.state.regions.r2.supply_stock = 0;
      const dev = devAt(e, START + 1, START + 3);
      expect(ofKind(e, 'foraging')).toHaveLength(0);
      expect(Math.max(10, ...dev)).toBe(10);
    });

    it('反復被害: 2 回目の占領で 36 に達し、START+7 から回復して START+42 に 0', () => {
      const e = new IncidentEngine(recoveryWorld([START, START + 5], 42), { config: cfg({ ...forageOn, REGION_SCALE_INCOME: 0 }) });
      const first = devAt(e, START, START + 4);
      expect(first.at(-1)).toBe(17);
      // 持ち主 b・守備 100・在庫 50・出撃可能兵 0 へ戻し、攻め手の本国も整える
      resetRecoveryFront(e.state);
      const second = devAt(e, START + 5, START + 6);
      expect(second).toStrictEqual([26, 36]);
      const tail = devAt(e, START + 7, START + 42);
      expect(tail[0]).toBe(35);
      expect(tail.at(-1)).toBe(0);
      expect(tail.filter((d) => d === 0)).toHaveLength(1);
    });

    it('同じ月に新しく攻められた地域は先に 1 回復し、その後に合戦の 10', () => {
      const e = new IncidentEngine(recoveryWorld([START], 21, 20), { config: cfg(forageOn) });
      const rec: any[] = [];
      e.ctx.economyProbe = (x) => { if (x.kind === 'recovery') rec.push(x); };
      e.stepMonth(START);
      expect(ofKind(e, 'invasion_launched')).toHaveLength(1);
      expect(ofKind(e, 'battle')).toHaveLength(1);
      expect(rec.find((x) => x.rid === 'r2')).toMatchObject({ before: 20, after: 19 });
      expect(e.state.regions.r2.devastation).toBe(29);
    });
  });

describe('侵攻判断の守備情報（Issue #71）', () => {
  const config = new IncidentConfig({ INVASION_FIRST_CONTACT_PERCENT: 10, INVASION_MEMORY_MONTHS: 12, REGION_SCALE_INCOME: 0 });
  const estimate = (state: State, month = START, cfg = config, supply = 50) =>
    processes.estimateInvasion(state, cfg, month, 'a', 'r1', 'r2', 200, supply);

  it('交戦中でも初接触は予備を一部しか見込まず、観測の割合は期限まで減衰する', () => {
    const state = twoSides({ r2: { mobilizable_troops: 400 } });
    expect(estimate(state)).toMatchObject({ visible: 220, commanderDelta: 0, levyPercent: 10 });
    const modifier = processes.commanderModifier(state.persons.head_b.stats);
    state.defense_observations = [{
      attacker: 'a', target: 'r2', defender: 'b', month_index: START, commander: 'head_b',
      modifier, deployed: 100, levyAvailable: 200,
    }];
    expect(estimate(state, START + 6)).toMatchObject({ visible: 260, levyPercent: 30, commanderDelta: 20 });
    expect(estimate(state, START + 12)).toEqual({ ...estimate(twoSides({ r2: { mobilizable_troops: 400 } }), START + 12) });
    state.persons.head_b.active_campaign_id = 'busy';
    expect(estimate(state, START + 6).commanderDelta).toBe(0);
    state.persons.head_b.active_campaign_id = null;
    state.persons.head_b.alive = false;
    expect(estimate(state, START + 6).commanderDelta).toBe(0);
    state.regions.r2.controller = null;
    expect(estimate(state, START + 6).observation).toBeUndefined();
  });

  it('無守備の勝算と補給不足を別に評価し、占領地では駐留兵だけを数える', () => {
    const state = twoSides({ r2: { garrison: 0, mobilizable_troops: 400, supply_stock: 0, controller: null } });
    expect(estimate(state)).toMatchObject({ strength: 200, visible: 0 });
    const hungry = new IncidentConfig({ INVASION_ATTACK_SUPPLY_EVAL: true });
    expect(estimate(state, START, hungry, 0).attack).toBe(2 * hungry.NO_SUPPLY_POWER_PERCENT);
    state.regions.r2.occupier = 'b';
    state.regions.r2.occupying_campaign_id = 'army';
    state.campaigns.army = {
      attacker: 'b', commander: 'head_b', origin: 'r2', target: 'r2', troops_active: 61, supply_carried: 0,
      supply_line_ok: true, phase: 'occupying', contested: false, objective_outcome: null, launch_month: START,
    };
    expect(estimate(state)).toMatchObject({ visible: 61, effVisible: 61 });
    const occupationSupply = new IncidentConfig({ INVASION_OCCUPATION_SUPPLY_EVAL: true });
    expect(estimate(state, START, occupationSupply).effVisible).toBe(Math.floor(61 * occupationSupply.NO_SUPPLY_POWER_PERCENT / 100));
  });

  it('同じ出目の知略補正は最後に丸める', () => {
    expect(processes.invasionNoise(329, 40, null)).toBe(-2);
    expect(processes.invasionNoise(329, 40, 0)).toBe(-2);
    expect(processes.invasionNoise(329, 40, 100)).toBe(-1);
  });

  it('同じ目標を評価する複数の出発地は出目を共有する', () => {
    const state = twoSides({ r1: { mobilizable_troops: 500 } });
    state.regions.r3 = region('a', ['r2'], { mobilizable_troops: 600 });
    state.regions.r2.neighbors.push('r3');
    state.factions.a.maintainable_troops = 4000;
    const cfg = new IncidentConfig({ INVASION_INTELLECT_NOISE: true, COMMIT_RATIO_PERCENT: 50 });
    const engine = new IncidentEngine(state, { config: cfg, worldSeed: 5 });
    const candidates: probes.InvasionEvaluation[] = [];
    const [, traces] = processes.evaluateDecisions(engine.state, cfg, engine.ctx.rng, 40, START, undefined,
      c => candidates.push(c));
    expect(candidates.map(c => c.origin)).toEqual(['r1', 'r3']);
    expect(candidates.map(c => c.terms.leader)).toEqual([35, 35]);
    expect(candidates[0].terms.noise).toBe(candidates[1].terms.noise);
    expect(traces.find(t => t.faction === 'a')?.rng_traces).toHaveLength(1);
    expect(engine.rngCounters['decision:a:r2']).toBe(1);
  });

  it('守備側の掌握限度だけを変えても攻撃側の戦力と動員枠は変わらない', () => {
    const world = twoSides({ r2: { mobilizable_troops: 400 } });
    const baseline = new IncidentConfig();
    const reduced = new IncidentConfig({ COMMAND_DEFENDER_PERCENT: 100 });
    const input = {
      atkTroops: 1200, atkStats: world.persons.head_a.stats, atkHasSupply: true,
      defTroops: 1200, defStats: world.persons.head_b.stats, defHasSupply: true, defense: 0,
    };
    const a = processes.battlePowers(baseline, input);
    const b = processes.battlePowers(reduced, input);
    expect(b.atkPower).toBe(a.atkPower);
    expect(b.defEff).toBeLessThan(a.defEff);
    expect(processes.expectedLevy(reduced, world.regions.r2)).toBe(processes.expectedLevy(baseline, world.regions.r2));
  });

  it.each([-1, 0, 1])('閾値との差 %i を整数の内訳から再構成できる', (delta) => {
    const state = twoSides({ r1: { mobilizable_troops: 400 }, r2: { garrison: 0 } });
    state.factions.a.maintainable_troops = 2000;
    state.invasion_motives = [
      { kind: 'request', attacker: 'a', requester: 'b', defender: 'b', start_month: START - 1,
        expires_month: START + 2, points: 5, source: 'test' },
      { kind: 'justification', attacker: 'a', defender: 'b', target: 'r2', start_month: START - 1,
        expires_month: START + 2, points: 7, source: 'test' },
    ];
    const cfg = new IncidentConfig({ INVASION_THRESHOLD: 260 - delta, COMMIT_RATIO_PERCENT: 50, REGION_SCALE_INCOME: 0 });
    const engine = new IncidentEngine(state, { config: cfg });
    const candidates: probes.InvasionEvaluation[] = [];
    processes.evaluateDecisions(engine.state, cfg, engine.ctx.rng, 0, START, undefined, c => candidates.push(c));
    expect(candidates).toHaveLength(1);
    const [entry] = candidates;
    expect(entry.terms).toMatchObject({ strength: 200, leader: 50, request: 3, justification: 7, noise: 0 });
    expect(entry.score).toBe(Object.values(entry.terms).reduce((sum, points) => sum + points, 0));
    expect(entry.score - entry.threshold).toBe(delta);
    expect(entry.reason).toBe(delta < 0 ? 'below_threshold' : 'selected');
    expect(engine.rngCounters).toEqual({});
    expect(relations.invasionMotives(state, cfg, START + 2, 'a', 'b', 'r2')).toEqual({ request: 0, justification: 0 });
  });

  it('即時動員を半分にしても残りは予備に残り、最初の観測は保存・再開・分岐に引き継がれる', () => {
    const world = twoSides({ r2: { mobilizable_troops: 400 } });
    world.campaigns.army = {
      attacker: 'a', commander: 'head_a', origin: 'r1', target: 'r2', troops_active: 200, supply_carried: 100,
      supply_line_ok: true, phase: 'marching', contested: false, objective_outcome: null, launch_month: START,
    };
    world.persons.head_a.active_campaign_id = 'army';
    const cfg = new IncidentConfig({ INVASION_MEMORY_MONTHS: 12, DEFENDER_IMMEDIATE_LEVY_PERCENT: 50, DEFENDER_LEVY_RETURN_PERCENT: 0 });
    const engine = new IncidentEngine(world, { config: cfg });
    engine.ctx.month_index = START;
    processes.resolveCampaignsAndBattles(engine.ctx);
    expect(engine.state.regions.r2.mobilizable_troops).toBe(300);
    expect(engine.state.defense_observations).toEqual([expect.objectContaining({
      commander: 'head_b', deployed: 100, levyAvailable: 200, month_index: START,
    })]);
    const snapshot = JSON.parse(JSON.stringify(engine.toSnapshot()));
    const resumed = IncidentEngine.fromSnapshot(snapshot);
    const branch = IncidentEngine.fromSnapshot(engine.toSnapshot(false));
    for (const month of [START + 1, START + 12]) {
      for (const next of [resumed, branch]) {
        expect(estimate(next.state, month)).toEqual(estimate(engine.state, month));
      }
    }
    resumed.ctx.month_index = START + 12;
    processes.expireDefenseObservations(resumed.ctx);
    expect(resumed.state.defense_observations).toEqual([]);
    delete snapshot.state.defense_observations;
    expect(estimate(IncidentEngine.fromSnapshot(snapshot).state, START + 1).observation).toBeUndefined();
    branch.ctx.set(null, 'regions', 'r2', 'controller', 'a');
    expect(branch.state.defense_observations).toEqual([]);
    expect(engine.state.defense_observations).toHaveLength(1);

    const uninterrupted = new IncidentEngine(world, { config: cfg });
    uninterrupted.stepMonth(START);
    const continued = IncidentEngine.fromSnapshot(uninterrupted.toSnapshot());
    const fork = IncidentEngine.fromSnapshot(uninterrupted.toSnapshot(false));
    uninterrupted.run(null, START + 12);
    continued.run(null, START + 12);
    fork.run(null, START + 12);
    expect(continued.toSnapshot()).toStrictEqual(uninterrupted.toSnapshot());
    expect(fork.toSnapshot(false)).toStrictEqual(uninterrupted.toSnapshot(false));
  });

  it('メンツは対立相手ごとの撤退負担として蓄積し、上限と月ごとの減衰がある', () => {
    const engine = new IncidentEngine(twoSides(), {
      config: new IncidentConfig({ WAR_GRIEVANCE_EVENT_POINTS: 5, WAR_GRIEVANCE_CAP: 8 }),
    });
    engine.ctx.month_index = START;
    relations.addWarGrievance(engine.ctx, 'a', 'b');
    relations.addWarGrievance(engine.ctx, 'a', 'b');
    expect(relations.warGrievance(engine.state, START, 'a', 'b')).toBe(8);
    expect(relations.warGrievance(engine.state, START + 3, 'a', 'b')).toBe(5);
    expect(relations.warGrievance(engine.state, START + 3, 'b', 'a')).toBe(0);
    engine.ctx.month_index = START + 8;
    relations.expireWarGrievances(engine.ctx);
    expect(engine.state.war_grievances).toEqual([]);
  });

  it('新しく hostile になった組には双方向の遺恨が生じる。既に hostile なら増えず、WAR_GRIEVANCE_EVENT_POINTS が 0 なら生じない（§11-51）', () => {
    const make = (points: number) => {
      const engine = new IncidentEngine(twoSides(), { config: new IncidentConfig({ WAR_GRIEVANCE_EVENT_POINTS: points }) });
      engine.ctx.month_index = START;
      engine.state.relations = engine.state.relations.filter((rel) => !(rel.between.includes('a') && rel.between.includes('b')));
      return engine;
    };
    const engine = make(8);
    relations.setPairRelation(engine.ctx, [], 'a', 'b', 'hostile');
    expect(relations.warGrievance(engine.state, START, 'a', 'b')).toBe(8);
    expect(relations.warGrievance(engine.state, START, 'b', 'a')).toBe(8);
    relations.setPairRelation(engine.ctx, [], 'a', 'b', 'hostile');
    expect(relations.warGrievance(engine.state, START, 'a', 'b')).toBe(8);
    // 交戦への変更・解消では増えない
    relations.setPairRelation(engine.ctx, [], 'a', 'b', 'war');
    expect(relations.warGrievance(engine.state, START, 'a', 'b')).toBe(8);
    const off = make(0);
    relations.setPairRelation(off.ctx, [], 'a', 'b', 'hostile');
    expect(off.state.war_grievances ?? []).toEqual([]);
    // 初期データの hostile（遺恨なし）は、遺恨のぶん名分差が引かれる
    const cold = make(8);
    cold.state.relations.push({ between: ['a', 'b'], kind: 'hostile' });
    expect(processes.pretextTerm(cold.state, cold.ctx.config, START, 'a', 'b')).toBe(-8);
    relations.setPairRelation(cold.ctx, [], 'a', 'b', 'hostile');
    expect(processes.pretextTerm(cold.state, cold.ctx.config, START, 'a', 'b')).toBe(-8);
  });
});

describe('地域の兵糧蓄え上限（Issue #420）', () => {
  it('SUPPLY_STOCK_CAP_PERCENT=0 は上限なし、正の値で月次生産の地域配分だけを石高×割合で頭打ちにする', () => {
    const base = twoSides({ r1: { kokudaka: 3000, population: 1000, garrison: 200, mobilizable_troops: 100000, supply_stock: 500 } });
    // 既定(0): rawShare = floor(300 * 70 / 100) = 210 がそのまま加算され 710
    const off = new IncidentEngine(structuredClone(base), { config: new IncidentConfig({ SUPPLY_STOCK_CAP_PERCENT: 0 }) });
    off.ctx.month_index = START;
    const treas0Off = off.state.factions.a.treasury_supply;
    processes.advanceEconomyAndSupply(off.ctx);
    expect(off.state.regions.r1.supply_stock).toBe(710);

    // 20%: cap = floor(3000 * 20 / 100) = 600。地域加算は 100 に頭打ち、蔵の増分は変わらない
    const on = new IncidentEngine(structuredClone(base), { config: new IncidentConfig({ SUPPLY_STOCK_CAP_PERCENT: 20 }) });
    on.ctx.month_index = START;
    const ev: any[] = [];
    on.ctx.economyProbe = (x) => ev.push(x);
    const treas0On = on.state.factions.a.treasury_supply;
    processes.advanceEconomyAndSupply(on.ctx);
    expect(on.state.regions.r1.supply_stock).toBe(600);
    expect(on.state.factions.a.treasury_supply - treas0On).toBe(off.state.factions.a.treasury_supply - treas0Off);
    const prod = ev.find((x) => x.kind === 'production' && x.rid === 'r1');
    expect(prod).toMatchObject({ amount: 300, regionShare: 100, treasuryShare: 90 });

    // 既に上限を超えている在庫は削らず、追加生産だけを 0 にする
    const over = new IncidentEngine(
      twoSides({ r1: { kokudaka: 3000, population: 1000, garrison: 200, mobilizable_troops: 100000, supply_stock: 950 } }),
      { config: new IncidentConfig({ SUPPLY_STOCK_CAP_PERCENT: 20 }) },
    );
    over.ctx.month_index = START;
    processes.advanceEconomyAndSupply(over.ctx);
    expect(over.state.regions.r1.supply_stock).toBe(950);
  });

  it('SUPPLY_STOCK_CAP_PERCENT は負数や非整数を拒否する', () => {
    expect(() => new IncidentConfig({ SUPPLY_STOCK_CAP_PERCENT: -1 })).toThrow(/SUPPLY_STOCK_CAP_PERCENT/);
    expect(() => new IncidentConfig({ SUPPLY_STOCK_CAP_PERCENT: 12.5 })).toThrow(/SUPPLY_STOCK_CAP_PERCENT/);
  });

  it('上限を効かせた地域の長期攻囲では、SIEGE_SUPPLY_ENABLED=1 の兵糧尽きで開城する', () => {
    const world = twoSides({
      r1: { kokudaka: 3000, population: 10000, garrison: 200, mobilizable_troops: 100000, supply_stock: 200 },
      r2: { kokudaka: 1000, population: 10000, garrison: 200, mobilizable_troops: 0, supply_stock: 200 },
    });
    const capped = new IncidentEngine(structuredClone(world), {
      config: new IncidentConfig({ SUPPLY_STOCK_CAP_PERCENT: 20, SIEGE_SUPPLY_ENABLED: 1, SIEGE_MONTHS: 30, REGION_SCALE_INCOME: 0 }),
    });
    // 10 か月平時を経ても r2 の在庫は cap = floor(1000 * 20 / 100) = 200 を超えない
    for (let m = START; m < START + 10; m++) {
      capped.ctx.month_index = m;
      processes.advanceEconomyAndSupply(capped.ctx);
    }
    expect(capped.state.regions.r2.supply_stock).toBe(200);
    capped.state.regions.r2.garrison = 200;
    capped.state.regions.r2.mobilizable_troops = 0;
    // 攻囲開始（守備200 → 月消費10 → 20か月で兵糧尽き。SIEGE_MONTHS=30 より早く開城する）
    capped.state.campaigns.s1 = {
      attacker: 'a', commander: 'head_a', origin: 'r1', target: 'r2', troops_active: 1000, supply_carried: 500,
      supply_line_ok: true, phase: 'besieging', contested: false, objective_outcome: null, launch_month: START + 10,
      siege_months: 0,
    };
    capped.state.persons.head_a = { ...person('a'), active_campaign_id: 's1' };
    let surrenderedAt = -1;
    for (let i = 0; i < 25; i++) {
      const m = START + 10 + i;
      capped.ctx.month_index = m;
      processes.resolveCampaignsAndBattles(capped.ctx);
      if (capped.state.campaigns.s1.phase === 'occupying') {
        surrenderedAt = i + 1;
        break;
      }
    }
    expect(surrenderedAt).toBe(20);
    expect(capped.state.regions.r2.supply_stock).toBe(0);
    expect(ofKind(capped, 'siege_surrendered')).toHaveLength(1);
  });
});
});

function retainerPressureWorld(): State {
  const world = abdicationWorld();
  for (const [index, id] of ['r_a', 'r_b', 'r_c', 'r_d', 'r_e'].entries()) {
    world.persons[id] = { ...person('a'), role: 'retainer' };
    if (index < 2) world.persons[id].retainer_pressure_profile = {
      faction: 'a', independent_authority: true, support: { head: 'head_a', successor: 'heir' },
    };
  }
  return world;
}

describe('家臣団による生前継承（Issue #103）', () => {
  it.each([[0, 0, START], [10, 7, START + 1], [20, 8, START + 2], [40, 9, START + 3]])(
    '連続2か月の4対3で発動し、途中保存からも再現する（振幅%s、シード%s、開始月%s）',
    (amplitude, worldSeed, start) => {
      const world = retainerPressureWorld();
      if (amplitude > 0) {
        world.persons = Object.fromEntries(Object.entries(world.persons).reverse());
        world.factions = Object.fromEntries(Object.entries(world.factions).reverse());
      }
      const engine = new IncidentEngine(world, { amplitude, worldSeed });
      engine.stepMonth(start);
      expect(engine.state.factions.a.retainer_pressure_progress).toEqual({
        head: 'head_a', successor: 'heir', months: 1, last_month: start,
      });
      const saved = engine.toSnapshot();
      const restored = IncidentEngine.fromSnapshot(saved);
      for (const run of [engine, restored]) {
        run.run(start + 1, start + 2);
        expect(ofKind(run, 'abdication')).toHaveLength(1);
        expect(ofKind(run, 'abdication')[0]).toMatchObject({
          month_index: start + 1, roles: { faction: 'a', predecessor: 'head_a', successor: 'heir' },
          outcome: { trigger: 'retainer_pressure', support_influence: 4, total_influence: 7, months: 2,
            first_month: start, last_month: start + 1,
            supporters: [{ person: 'r_a', influence: 2 }, { person: 'r_b', influence: 2 }] },
        });
        expect(run.state.factions.a).toMatchObject({
          head: 'heir', de_facto_leader: 'head_a', head_changed_month: start + 1,
          abdication_progress: null, retainer_pressure_progress: null,
        });
        expect(run.state.persons.head_a).toMatchObject({ alive: true, faction: 'a' });
        expect(invasionDecisionMaker(run.state, 'a')).toBe('head_a');
        expect(run.state.persons.r_a.retainer_pressure_profile).toMatchObject({
          support: null, independent_authority: true,
        });
        expect(Object.keys(run.rngCounters).filter((key) => key.startsWith('retainer_pressure'))).toEqual([]);
      }
      expect(restored.toSnapshot()).toEqual(engine.toSnapshot());
    },
  );

  it('ID と開始年を置き換えても事件と差分が一致する', () => {
    const world = retainerPressureWorld();
    const original = play(world, 2, []);
    const anonymous = anonymizedWorld(world);
    const shifted = timeShiftedWorld(anonymous.world);
    const run = new IncidentEngine(shifted.world);
    run.run(START + 1200, START + 1201);
    expect(restoreMonths(restoreIds(ofKind(run, 'abdication'), anonymous.maps))).toEqual(ofKind(original, 'abdication'));
  });

  it.each(['tied', 'weak_unanimous', 'one_supporter', 'defeat', 'stub', 'other_authority'] as const)(
    '支持の量・割合・当主の条件を検査する（%s）', (mode) => {
      const world = retainerPressureWorld();
      if (mode === 'tied') world.persons.extra = { ...person('a'), role: 'retainer' };
      if (mode === 'weak_unanimous') {
        for (const id of ['r_c', 'r_d', 'r_e']) delete world.persons[id];
        for (const id of ['r_a', 'r_b']) world.persons[id].retainer_pressure_profile!.independent_authority = false;
      }
      if (mode === 'one_supporter') world.persons.r_a.retainer_pressure_profile!.support = null;
      if (mode === 'defeat') {
        for (const id of ['r_a', 'r_b']) world.persons[id].retainer_pressure_profile!.support = null;
        world.relations = [{ between: ['a', 'b'], kind: 'war' }];
        world.regions.r2.garrison = 2000;
        world.campaigns.c1 = {
          attacker: 'a', commander: 'r_c', origin: 'r1', target: 'r2', troops_active: 600, supply_carried: 999,
          supply_line_ok: true, phase: 'marching', contested: false, objective_outcome: null, launch_month: START,
        };
        world.persons.r_c.active_campaign_id = 'c1';
      }
      if (mode === 'stub') world.factions.a.stub = { replace_with: 'unloaded', schedule: [] };
      if (mode === 'other_authority') {
        world.factions.a.de_facto_leader = 'r_c';
        world.persons.r_c.role = 'de_facto_leader';
      }
      const engine = new IncidentEngine(world);
      if (mode === 'defeat') {
        engine.ctx.month_index = START;
        processes.resolveCampaignsAndBattles(engine.ctx);
        expect(ofKind(engine, 'battle')[0].outcome.battle_outcome).toBe('defender_victory');
        expect(engine.state.persons.head_a.alive).toBe(true);
      }
      engine.run(START, START + 1);
      expect(ofKind(engine, 'abdication')).toEqual([]);
      expect(engine.state.factions.a.retainer_pressure_progress ?? null).toBeNull();
    },
  );

  it.each(['supporter_dies', 'heir_dies', 'supporter_leaves', 'heir_leaves', 'head_commands'] as const)(
    '決裁前の状態変化で連続加算を中断する（%s）', (mode) => {
      const engine = new IncidentEngine(retainerPressureWorld());
      engine.stepMonth(START);
      const { ctx, state } = engine;
      ctx.month_index = START + 1;
      if (mode === 'head_commands') {
        ctx.set(null, 'persons', 'head_a', 'active_campaign_id', 'campaign');
      } else {
        const target = mode.startsWith('heir') ? 'heir' : 'r_a';
        if (mode.endsWith('dies')) succession.killPerson(ctx, target, null, 'intervention');
        else ctx.set(null, 'persons', target, 'faction', 'b');
      }
      processes.resolveAbdications(ctx);
      expect(ofKind(engine, 'abdication')).toEqual([]);
      expect(state.factions.a.retainer_pressure_progress).toBeNull();
      if (mode === 'head_commands') {
        expect(state.persons.r_a.retainer_pressure_profile!.support).not.toBeNull();
        ctx.set(null, 'persons', 'head_a', 'active_campaign_id', null);
        ctx.month_index++;
        processes.resolveAbdications(ctx);
        expect(state.factions.a.retainer_pressure_progress?.months).toBe(1);
      } else if (mode.startsWith('heir')) {
        expect(state.persons.r_a.retainer_pressure_profile!.support).toBeNull();
      } else {
        expect(state.persons.r_a.retainer_pressure_profile).toBeNull();
      }
    },
  );

  it('同じ月に先例型も成立する場合は外圧で一度だけ交替する', () => {
    const world = retainerPressureWorld();
    const engine = new IncidentEngine(world);
    engine.stepMonth(START);
    const saved = engine.toSnapshot();
    saved.state.factions.a.abdication_progress!.load = 9999;
    const precedentOnly = structuredClone(saved);
    for (const id of ['r_a', 'r_b']) delete precedentOnly.state.persons[id].retainer_pressure_profile;
    delete precedentOnly.state.factions.a.retainer_pressure_progress;
    const control = IncidentEngine.fromSnapshot(precedentOnly);
    control.stepMonth(START + 1);
    expect(ofKind(control, 'abdication')).toHaveLength(1);

    const run = IncidentEngine.fromSnapshot(saved);
    run.stepMonth(START + 1);
    const records = ofKind(run, 'abdication');
    expect(records).toHaveLength(1);
    expect(records[0].outcome.trigger).toBe('retainer_pressure');
    expect(records[0].state_diffs.filter((diff) => diff.path === 'factions.a.head_changed_month')).toHaveLength(1);
    expect(run.state.factions.a).toMatchObject({ abdication_progress: null, retainer_pressure_progress: null });
  });

  it('入力と復元で不正なプロファイルや進捗を拒否する', () => {
    const world = retainerPressureWorld();
    const engine = new IncidentEngine(world);
    engine.stepMonth(START);
    const badMonth = engine.toSnapshot();
    badMonth.state.factions.a.retainer_pressure_progress!.last_month--;
    expect(() => IncidentEngine.fromSnapshot(badMonth)).toThrow(/retainer_pressure_progress/);
    const lostSupport = engine.toSnapshot();
    lostSupport.state.persons.r_b.retainer_pressure_profile!.support = null;
    expect(() => IncidentEngine.fromSnapshot(lostSupport)).toThrow(/retainer_pressure_progress/);
    world.persons.r_a.retainer_pressure_profile!.faction = 'b';
    expect(() => new IncidentEngine(world)).toThrow(/retainer_pressure_profile/);
  });
});

// ---------------------------------------------------------------- 崩壊勢力の同盟解消（Issue #124、§11-43）

describe('崩壊勢力の同盟解消', () => {
  /** a（攻め手）が b の最後の領地 rb を占領中。b は c と同盟、a と交戦、d と敵対、v を従属させている。 */
  function collapseWorld(extraRegions: Record<string, ReturnType<typeof region>> = {}): State {
    const quiet = (fid: string, stats: Record<string, number> = {}) => ({
      ...person(fid), stats: { ...person(fid).stats, ambition: 0, leadership: 50, intellect: 50, politics: 60, ...stats },
    });
    return {
      period: { start: [1, 1], end: [2, 12] },
      factions: {
        a: faction('head_a'),
        b: faction('head_b'),
        c: faction('head_c'),
        d: faction('head_d'),
        v: { ...faction('head_v'), overlord: 'b', home_region: 'rb' },
      },
      persons: {
        head_a: quiet('a'),
        cmd_a: { ...quiet('a'), role: 'retainer', active_campaign_id: 'cmp_take' },
        head_b: quiet('b'),
        head_c: quiet('c'),
        head_d: quiet('d'),
        head_v: quiet('v'),
      },
      regions: {
        ra: region('a', ['rb'], { garrison: 800, mobilizable_troops: 0 }),
        rb: region('b', ['ra'], {
          garrison: 0, mobilizable_troops: 0, occupier: 'a', occupying_campaign_id: 'cmp_take', occupation_months: 1,
        }),
        rc: region('c', [], { garrison: 500, mobilizable_troops: 0 }),
        rd: region('d', [], { garrison: 500, mobilizable_troops: 0 }),
        ...extraRegions,
      },
      relations: [
        { between: ['a', 'b'], kind: 'war' },
        { between: ['b', 'c'], kind: 'alliance' },
        { between: ['b', 'd'], kind: 'hostile' },
        { between: ['b', 'v'], kind: 'subordinate' },
      ],
      campaigns: {
        cmp_take: {
          attacker: 'a', commander: 'cmd_a', origin: 'ra', target: 'rb', troops_active: 500, supply_carried: 200,
          supply_line_ok: true, phase: 'occupying', contested: false, objective_outcome: 'occupied', launch_month: START - 1,
        },
      },
    };
  }

  it('最後の地域を失った月末に同盟だけが消え、交戦・敵対・従属は残り、原因へリンクする', () => {
    const engine = new IncidentEngine(collapseWorld(), { config: new IncidentConfig({ ALLIANCE_DISSOLUTION: 0 }) });
    engine.stepMonth(START);
    expect(isCollapsed(engine.state, 'b')).toBe(true);
    expect(engine.state.factions.b.exists).toBe(true);
    expect(engine.state.relations).toStrictEqual([
      { between: ['a', 'b'], kind: 'war' },
      { between: ['b', 'd'], kind: 'hostile', last_month: START + 1 },
      { between: ['b', 'v'], kind: 'subordinate' },
    ]);
    const [dissolved] = ofKind(engine, 'relation_changed');
    const [lost] = ofKind(engine, 'control_changed');
    expect(dissolved).toMatchObject({
      month_index: START,
      roles: { faction: 'b', factions: ['b', 'c'] },
      causal_links: [lost.incident_id],
      outcome: { relation: null, reason: 'collapsed' },
    });
    expect(incidentTitle(dissolved, engine.state)).toBe('bとcの関係の変化（解消）');
  });

  it('領地が残る場合と、進行中の作戦がある場合は解消しない', () => {
    const keptLand = new IncidentEngine(collapseWorld({ rb2: region('b', [], { garrison: 500, mobilizable_troops: 0 }) }));
    keptLand.stepMonth(START);
    expect(isCollapsed(keptLand.state, 'b')).toBe(false);
    expect(relations.relationKind(keptLand.state, 'b', 'c')).toBe('alliance');
    expect(ofKind(keptLand, 'relation_changed')).toStrictEqual([]);

    const withCampaign = collapseWorld({ rx: region('d', ['rb'], { garrison: 0, mobilizable_troops: 0 }) });
    withCampaign.regions.rb.neighbors.push('rx');
    withCampaign.regions.rb.occupation_months = 2;
    withCampaign.regions.rx.occupier = 'b';
    withCampaign.regions.rx.occupying_campaign_id = 'cmp_b';
    withCampaign.regions.rx.occupation_months = 1;
    withCampaign.persons.cmd_b = { ...person('b'), role: 'retainer', active_campaign_id: 'cmp_b' };
    withCampaign.campaigns.cmp_b = {
      attacker: 'b', commander: 'cmd_b', origin: 'rb', target: 'rx', troops_active: 300, supply_carried: 200,
      supply_line_ok: true, phase: 'occupying', contested: false, objective_outcome: 'occupied', launch_month: START - 1,
    };
    const eng = new IncidentEngine(withCampaign, { config: new IncidentConfig({ CONSOLIDATION_MONTHS: 3 }) });
    eng.stepMonth(START);
    expect(eng.state.regions.rb.controller).toBe('a');
    expect(isCollapsed(eng.state, 'b')).toBe(false);
    expect(relations.relationKind(eng.state, 'b', 'c')).toBe('alliance');
    expect(ofKind(eng, 'relation_changed')).toStrictEqual([]);
  });

  it('合戦以外（浸透）で最後の地域を失っても解消し、原因へリンクする', () => {
    const state = collapseWorld();
    state.campaigns = {};
    state.persons.cmd_a.active_campaign_id = null;
    state.persons.cmd_a.stats.intellect = 90;
    state.regions.rb = region('b', ['ra'], { garrison: 100, mobilizable_troops: 0 });
    state.infiltrations = {
      inf1: {
        actor: 'a', target_region: 'rb', target_faction: 'b', agent: 'cmd_a',
        progress: 90, phase: 'active', start_month: START - 2, months_active: 2, last_incident_id: null,
      },
    };
    const engine = new IncidentEngine(state);
    engine.stepMonth(START);
    expect(engine.state.regions.rb.controller).toBe('a');
    expect(relations.relationKind(engine.state, 'b', 'c')).toBeNull();
    const [dissolved] = ofKind(engine, 'relation_changed');
    const [lost] = ofKind(engine, 'control_changed');
    expect(dissolved).toMatchObject({
      roles: { faction: 'b', factions: ['b', 'c'] },
      causal_links: [lost.incident_id],
      outcome: { relation: null, reason: 'collapsed' },
    });
  });

  it('浸透引渡し: 設定0では動員可能兵が散り、設定1では地域に残る（§11-65）', () => {
    const setup = () => {
      const state = collapseWorld();
      state.campaigns = {};
      state.persons.cmd_a.active_campaign_id = null;
      state.persons.cmd_a.stats.intellect = 90;
      state.regions.rb = region('b', ['ra'], { garrison: 200, mobilizable_troops: 120 });
      state.infiltrations = {
        inf1: {
          actor: 'a', target_region: 'rb', target_faction: 'b', agent: 'cmd_a',
          progress: 90, phase: 'active', start_month: START - 2, months_active: 2, last_incident_id: null,
        },
      };
      return state;
    };
    const off = new IncidentEngine(setup(), { config: new IncidentConfig({ INFILTRATION_KEEP_MOBILIZABLE: 0 }) });
    off.stepMonth(START);
    expect(off.state.regions.rb.controller).toBe('a');
    expect(off.state.regions.rb.mobilizable_troops).toBe(0);

    const on = new IncidentEngine(setup(), { config: new IncidentConfig({ INFILTRATION_KEEP_MOBILIZABLE: 1 }) });
    on.stepMonth(START);
    expect(on.state.regions.rb.controller).toBe('a');
    expect(on.state.regions.rb.mobilizable_troops).toBeGreaterThan(0);
    expect(on.state.regions.rb.garrison + on.state.regions.rb.mobilizable_troops)
      .toBeGreaterThan(off.state.regions.rb.garrison + off.state.regions.rb.mobilizable_troops);
  });

  it('崩壊勢力は打診せず候補にもならず、同月の崩壊は collapsed で不成立', () => {
    const state: State = {
      period: { start: [1, 1], end: [2, 12] },
      factions: { e: faction('head_e'), b: faction('head_b'), c: faction('head_c') },
      persons: Object.fromEntries(['e', 'b', 'c'].map((f) => [`head_${f}`,
        { ...person(f), stats: { ...person(f).stats, politics: 90, ambition: 40 } }])),
      regions: { re: region('e', [], { garrison: 900 }), rc: region('c', []) },
      relations: [{ between: ['e', 'b'], kind: 'war' }, { between: ['e', 'c'], kind: 'war' }],
      campaigns: {},
    };
    expect(isCollapsed(state, 'b')).toBe(true);
    const intents = repertoire.evaluateIntents(state, new IncidentConfig(), null as never, 0, START);
    expect(intents.filter((i) => i.kind === 'alliance')).toStrictEqual([]);

    const engine = new IncidentEngine(state, { amplitude: 10 });
    engine.ctx.month_index = START;
    repertoire.resolveAlliances(engine.ctx, [{
      kind: 'alliance', proposer_id: 'c', deciding_head_id: 'head_c', target_id: 'b', priority_score: 100,
    }], new Set());
    expect(engine.chronicle).toMatchObject([
      { kind: 'alliance_rejected', roles: { factions: ['b', 'c'] }, outcome: { reason: 'collapsed', accept_score: null } },
    ]);
    expect(engine.rngCounters).toStrictEqual({});
  });

  it('名義の家は崩壊の対象外で、同盟も解消されない', () => {
    const state: State = {
      period: { start: [1, 1], end: [2, 12] },
      factions: {
        host: faction('head_host'),
        nom: { ...faction('head_nom'), nominal_house: { host: 'host', lean_to: null, lean: 0 } },
      },
      persons: { head_host: person('host'), head_nom: person('nom') },
      regions: { r1: region('host', []) },
      relations: [{ between: ['host', 'nom'], kind: 'alliance' }],
      campaigns: {},
    };
    expect(isCollapsed(state, 'nom')).toBe(false);
    const engine = new IncidentEngine(state);
    engine.ctx.month_index = START;
    repertoire.dissolveCollapsedAlliances(engine.ctx);
    expect(relations.relationKind(engine.state, 'host', 'nom')).toBe('alliance');
    expect(ofKind(engine, 'relation_changed')).toStrictEqual([]);
  });

  it('手入れで崩壊勢力を含む同盟を指定しても元の交戦が残り collapsed で見送る', () => {
    const base = (): State => ({
      period: { start: [1, 1], end: [2, 12] },
      factions: { a: faction('head_a'), b: faction('head_b') },
      persons: {
        head_a: { ...person('a'), stats: { ...person('a').stats, ambition: 0 } },
        head_b: { ...person('b'), stats: { ...person('b').stats, ambition: 0 } },
      },
      regions: { ra: region('a', []) },
      relations: [{ between: ['a', 'b'], kind: 'war' }],
      campaigns: {},
    });
    for (const between of [['a', 'b'], ['b', 'a']] as [string, string][]) {
      const engine = new IncidentEngine(base(), {
        interventions: [{ month_index: START, kind: 'set_relation', between, relation: 'alliance' }],
      });
      engine.stepMonth(START);
      expect(relations.relationKind(engine.state, 'a', 'b')).toBe('war');
      expect(ofKind(engine, 'intent_rejected')).toContainEqual(expect.objectContaining({
        roles: { faction: 'b', factions: ['a', 'b'] },
        outcome: { kind: 'intervention', reason: 'collapsed', intervention: 'set_relation' },
      }));
    }
    const bothLanded = base();
    bothLanded.regions.rb = region('b', []);
    const ok = new IncidentEngine(bothLanded, {
      interventions: [{ month_index: START, kind: 'set_relation', between: ['a', 'b'], relation: 'alliance' }],
    });
    ok.stepMonth(START);
    expect(relations.relationKind(ok.state, 'a', 'b')).toBe('alliance');
  });

  it('無領の翌月に最後の作戦が撤退して解消する場合も撤退へリンクし、履歴なし再開でも一致する', () => {
    const state: State = {
      period: { start: [1, 1], end: [2, 12] },
      factions: { a: faction('head_a'), b: faction('head_b'), c: faction('head_c') },
      persons: {
        head_a: { ...person('a'), stats: { ...person('a').stats, ambition: 0 } },
        head_b: { ...person('b'), stats: { ...person('b').stats, ambition: 0 } },
        cmd_b: { ...person('b'), role: 'retainer', active_campaign_id: 'cmp_b' },
        head_c: { ...person('c'), stats: { ...person('c').stats, ambition: 0 } },
      },
      regions: {
        ra: region('a', ['rc'], { garrison: 1000, mobilizable_troops: 0 }),
        rc: region('c', ['ra'], { garrison: 500, mobilizable_troops: 0 }),
      },
      relations: [{ between: ['b', 'c'], kind: 'alliance' }],
      campaigns: {
        cmp_b: {
          attacker: 'b', commander: 'cmd_b', origin: 'ra', target: 'ra', troops_active: 300, supply_carried: 100,
          supply_line_ok: true, phase: 'retreating', contested: false, objective_outcome: 'repulsed', launch_month: START - 2,
        },
      },
    };
    const full = new IncidentEngine(state);
    full.stepMonth(START);
    const [retreat] = ofKind(full, 'retreat');
    const [dissolved] = ofKind(full, 'relation_changed');
    expect(dissolved).toMatchObject({
      roles: { faction: 'b', factions: ['b', 'c'] },
      causal_links: [retreat.incident_id],
      outcome: { relation: null, reason: 'collapsed' },
    });

    // 無領だが作戦が残る状態で履歴なしスナップショットを取り、翌月の撤退で解消するケース
    const twoMonths = collapseWorld({ rx: region('d', ['rb'], { garrison: 0, mobilizable_troops: 0 }) });
    twoMonths.factions.b.treasury_supply = 0;
    twoMonths.regions.rb.neighbors.push('rx');
    twoMonths.regions.rb.occupation_months = 4;
    twoMonths.regions.rb.kokudaka = 0;
    twoMonths.regions.rb.supply_stock = 0;
    twoMonths.regions.rx.occupier = 'b';
    twoMonths.regions.rx.occupying_campaign_id = 'cmp_b';
    twoMonths.regions.rx.occupation_months = 1;
    twoMonths.persons.cmd_b = { ...person('b'), role: 'retainer', active_campaign_id: 'cmp_b' };
    twoMonths.campaigns.cmp_b = {
      attacker: 'b', commander: 'cmd_b', origin: 'rb', target: 'rx', troops_active: 300, supply_carried: 25,
      supply_line_ok: false, phase: 'occupying', contested: false, objective_outcome: 'occupied', launch_month: START - 1,
    };
    const cfg = new IncidentConfig({ CONSOLIDATION_MONTHS: 5 });
    const whole = new IncidentEngine(twoMonths, { config: cfg });
    whole.stepMonth(START);
    expect(whole.state.regions.rb.controller).toBe('a');
    expect(isCollapsed(whole.state, 'b')).toBe(false);
    expect(relations.relationKind(whole.state, 'b', 'c')).toBe('alliance');
    const resumed = IncidentEngine.fromSnapshot(JSON.parse(JSON.stringify(whole.toSnapshot(false))));
    whole.stepMonth(START + 1);
    resumed.stepMonth(START + 1);
    expect(isCollapsed(resumed.state, 'b')).toBe(true);
    expect(resumed.state).toStrictEqual(whole.state);
    const monthEvents = (e: IncidentEngine) => e.chronicle.filter((i) => i.month_index === START + 1);
    expect(monthEvents(resumed)).toStrictEqual(monthEvents(whole));
    const [laterDissolved] = monthEvents(resumed).filter((i) => i.kind === 'relation_changed');
    const [laterRetreat] = monthEvents(resumed).filter((i) => i.kind === 'retreat');
    expect(laterDissolved.causal_links).toStrictEqual([laterRetreat.incident_id]);
  });

  it('解消の月をまたぐ履歴なしスナップショット再開と勢力ID入れ替えで結果が一致する', () => {
    const first = new IncidentEngine(collapseWorld());
    const snap = JSON.parse(JSON.stringify(first.toSnapshot(false)));
    first.stepMonth(START);
    const resumed = IncidentEngine.fromSnapshot(snap);
    resumed.stepMonth(START);
    expect(resumed.toSnapshot()).toStrictEqual(first.toSnapshot());

    const anon = anonymizedWorld(collapseWorld(), []);
    const hidden = new IncidentEngine(anon.world);
    hidden.stepMonth(START);
    expect(restoreIds(hidden.chronicle, anon.maps)).toStrictEqual(first.chronicle);
  });
});

describe('交戦の関係化（§11-60）', () => {
  /** a の家臣 aide が b の r2（守備が厚く落ちない）へ進軍する合戦を、指定月に1回起こす。 */
  const clash = (engine: IncidentEngine, month: number, cid: string) => {
    engine.state.campaigns[cid] = {
      attacker: 'a', commander: 'aide', origin: 'r1', target: 'r2', troops_active: 600, supply_carried: 999,
      supply_line_ok: true, phase: 'marching', contested: false, objective_outcome: null, launch_month: month,
    };
    engine.state.persons.aide.active_campaign_id = cid;
    engine.ctx.month_index = month;
    processes.resolveCampaignsAndBattles(engine.ctx);
  };
  const setup = (relation: string | null, derivation: number) => {
    const state = court();
    state.relations = relation === null ? [] : [{ between: ['a', 'b'], kind: relation }];
    state.regions.r2.garrison = 2000;
    return new IncidentEngine(state, {
      config: new IncidentConfig({ BATTLE_HOSTILE_DERIVATION: derivation }),
    });
  };

  it('1回だけの交戦では hostile は立たない', () => {
    const engine = setup(null, 1);
    clash(engine, START, 'c1');
    expect(ofKind(engine, 'battle')).toHaveLength(1);
    expect(relations.relationKind(engine.state, 'a', 'b')).toBeNull();
  });

  it('窓の内に繰り返し交戦すると hostile が立つ', () => {
    const engine = setup(null, 1);
    clash(engine, START, 'c1');
    clash(engine, START + 1, 'c2');
    expect(ofKind(engine, 'battle')).toHaveLength(2);
    expect(relations.relationKind(engine.state, 'a', 'b')).toBe('hostile');
    validateInvariants(engine.state);
  });

  it('窓を空けた2回目では立たない', () => {
    const engine = setup(null, 1);
    clash(engine, START, 'c1');
    clash(engine, START + 13, 'c2');
    expect(ofKind(engine, 'battle')).toHaveLength(2);
    expect(relations.relationKind(engine.state, 'a', 'b')).toBeNull();
  });

  it('既定（導出なし）では繰り返し交戦しても関係は生まれない', () => {
    const engine = setup(null, 0);
    clash(engine, START, 'c1');
    clash(engine, START + 1, 'c2');
    expect(ofKind(engine, 'battle')).toHaveLength(2);
    expect(relations.relationKind(engine.state, 'a', 'b')).toBeNull();
  });

  it('既存の war は繰り返し交戦しても格下げしない', () => {
    const engine = setup('war', 1);
    clash(engine, START, 'c1');
    clash(engine, START + 1, 'c2');
    expect(ofKind(engine, 'battle')).toHaveLength(2);
    expect(relations.relationKind(engine.state, 'a', 'b')).toBe('war');
  });
});

describe('調略の対象から離反可能域を外す（§11-61）', () => {
  /** a（当主の知略90）が b の家臣 ret_b（知略40）を狙える世界。ret_b の忠誠だけを差し替える。 */
  const world = (loyalty: number) => {
    const state = twoSides();
    state.relations = [{ between: ['a', 'b'], kind: 'hostile' }];
    state.persons.head_a.stats.intellect = 90;
    state.persons.ret_b = {
      ...person('b'), role: 'retainer',
      stats: { ambition: 50, leadership: 50, valor: 50, intellect: 40, politics: 50, loyalty },
    };
    return state;
  };
  const plannedIntrigue = (state: State, exclusion: number) =>
    repertoire.evaluateIntents(state, new IncidentConfig({ INTRIGUE_SUBVERTED_EXCLUSION: exclusion }),
      new PurposeRNG(0), 0, START).filter((i) => i.kind === 'intrigue');

  it('計画: 離反可能域（忠誠が離反閾値以下）の人物は対象にならない', () => {
    expect(plannedIntrigue(world(30), 1)).toHaveLength(0);
  });

  it('計画: 閾値の上にいる人物は従来どおり対象になる', () => {
    const intents = plannedIntrigue(world(50), 1);
    expect(intents).toHaveLength(1);
    expect(intents[0]).toMatchObject({ kind: 'intrigue', actor_id: 'a', target_id: 'ret_b' });
  });

  it('計画: 既定（除外なし）では離反可能域の人物も対象になる', () => {
    expect(plannedIntrigue(world(30), 0)).toHaveLength(1);
  });

  /** a と c が同じ月に ret_b（忠誠50）を狙う。同月の重なりの再現。 */
  const pileOn = (exclusion: number) => {
    const state = world(50);
    state.factions.c = faction('head_c');
    state.persons.head_c = { ...person('c'), stats: { ...person('c').stats, intellect: 90 } };
    state.relations.push({ between: ['c', 'b'], kind: 'hostile' });
    const engine = new IncidentEngine(state, {
      config: new IncidentConfig({ INTRIGUE_SUBVERTED_EXCLUSION: exclusion }),
    });
    engine.ctx.month_index = START;
    repertoire.resolveIntrigues(engine.ctx, [
      { kind: 'intrigue', actor_id: 'a', deciding_head_id: 'head_a', target_kind: 'person', target_id: 'ret_b', priority_score: 200 },
      { kind: 'intrigue', actor_id: 'c', deciding_head_id: 'head_c', target_kind: 'person', target_id: 'ret_b', priority_score: 190 },
    ]);
    return engine;
  };

  it('解決: 最初の成功で離反可能域に入ったら、同月の追随は止まり移籍先も固定される', () => {
    const engine = pileOn(1);
    expect(engine.chronicle.filter((i) => i.kind === 'intrigue_succeeded')).toHaveLength(1);
    expect(engine.chronicle.some((i) => i.kind === 'intent_rejected'
      && i.outcome.reason === 'target_unavailable' && i.roles.actor === 'c')).toBe(true);
    expect(engine.state.persons.ret_b.stats.loyalty).toBe(25);
    expect(engine.state.persons.ret_b.subverted_by).toBe('a');
    expect(engine.state.factions.c.treasury_supply).toBe(100);
    validateInvariants(engine.state);
  });

  it('解決: 既定（除外なし）では同月に重なって忠誠0になり、移籍先は後勝ちになる', () => {
    const engine = pileOn(0);
    expect(engine.chronicle.filter((i) => i.kind === 'intrigue_succeeded')).toHaveLength(2);
    expect(engine.state.persons.ret_b.stats.loyalty).toBe(0);
    expect(engine.state.persons.ret_b.subverted_by).toBe('c');
  });
});

describe('同盟の解消（§11-63）', () => {
  const allied = (troopsA: number, troopsB: number, kind = 'alliance', baseline = 80) => {
    const state = twoSides();
    state.relations = [{ between: ['a', 'b'], kind, alliance_baseline_percent: baseline }];
    state.regions.r1.garrison = troopsA;
    state.regions.r2.garrison = troopsB;
    return state;
  };
  const dissolve = (state: State, cfg: Record<string, number> = {}) => {
    const engine = new IncidentEngine(state, { interventions: [], config: new IncidentConfig({ ALLIANCE_DISSOLUTION: 1, ...cfg }) });
    repertoire.resolveAllianceDissolutions(engine.ctx);
    return engine;
  };

  it('弱い方が25%未満に落ちた同盟は解消され、記録が残る', () => {
    const engine = dissolve(allied(200, 1000), { ALLIANCE_DISSOLUTION_PERCENT: 25 });
    expect(engine.state.relations).toStrictEqual([]);
    const [record] = ofKind(engine, 'alliance_dissolved');
    expect(record.roles.factions).toStrictEqual(['a', 'b']);
    expect(record.outcome).toMatchObject({ weaker: 'a', stronger: 'b', ratio_percent: 20 });
  });

  it('ちょうど25%では解消しない（未満が条件）', () => {
    const engine = dissolve(allied(250, 1000), { ALLIANCE_DISSOLUTION_PERCENT: 25 });
    expect(engine.state.relations).toHaveLength(1);
    expect(ofKind(engine, 'alliance_dissolved')).toStrictEqual([]);
  });

  it('最初から小さい同盟は解消しない（静的な弱小は弱体化ではない）', () => {
    // 形成時の比20%のまま15%へ: 絶対水準は解消線未満でも、低下条件（形成時の半分未満）に届かない
    const engine = dissolve(allied(150, 1000, 'alliance', 20));
    expect(engine.state.relations).toHaveLength(1);
    expect(ofKind(engine, 'alliance_dissolved')).toStrictEqual([]);
  });

  it('基準が無い同盟は初回観測で基準を記録し、解消しない', () => {
    const state = allied(200, 1000);
    delete state.relations[0].alliance_baseline_percent;
    const engine = dissolve(state);
    expect(engine.state.relations).toHaveLength(1);
    expect(engine.state.relations[0].alliance_baseline_percent).toBe(20);
    expect(ofKind(engine, 'alliance_dissolved')).toStrictEqual([]);
  });

  it('比が保たれている同盟は解消しない', () => {
    const engine = dissolve(allied(600, 1000));
    expect(engine.state.relations).toHaveLength(1);
  });

  it('設定OFFでは解消しない', () => {
    const engine = new IncidentEngine(allied(200, 1000), { interventions: [], config: new IncidentConfig({ ALLIANCE_DISSOLUTION: 0 }) });
    repertoire.resolveAllianceDissolutions(engine.ctx);
    expect(engine.state.relations).toHaveLength(1);
  });

  it('同盟以外の関係には触らない', () => {
    const engine = dissolve(allied(10, 1000, 'war'));
    expect(engine.state.relations).toHaveLength(1);
    expect(ofKind(engine, 'alliance_dissolved')).toStrictEqual([]);
  });
});

describe('集中の規則（§11-68）', () => {
  const concWorld = (): State => ({
    period: { start: [1, 1], end: [3, 12] },
    factions: { a: faction('head_a'), b: faction('head_b'), c: faction('head_c') },
    persons: {
      head_a: person('a'), head_c: person('c'),
      head_b: { ...person('b'), active_campaign_id: 'occ3' },
    },
    regions: {
      // 起点 r1（動員400）。隣接は自領 r2（動員400）、占領中の自領 r3、敵の本拠 r4、中立 r5
      r1: region('a', ['r2', 'r3', 'r4', 'r5'], { garrison: 300, mobilizable_troops: 400, supply_stock: 500 }),
      r2: region('a', ['r1'], { garrison: 200, mobilizable_troops: 400, supply_stock: 100 }),
      r3: region('a', ['r1'], {
        garrison: 100, mobilizable_troops: 400, occupier: 'b', occupying_campaign_id: 'occ3', occupation_months: 1,
      }),
      r4: region('b', ['r1'], { garrison: 600, mobilizable_troops: 0 }),
      r5: region('c', ['r1'], { garrison: 200, mobilizable_troops: 400 }),
    },
    relations: [{ between: ['a', 'b'], kind: 'war' }],
    campaigns: {
      occ3: {
        attacker: 'b', commander: 'head_b', origin: 'r4', target: 'r3', troops_active: 100, supply_carried: 10,
        supply_line_ok: true, phase: 'occupying', contested: false, objective_outcome: 'occupied', launch_month: START - 1,
      },
    },
  });

  it('編成プール: 無効時は起点だけ、有効時は隣接する自領（占領中・他領を除く）が加わる', () => {
    const state = concWorld();
    expect(processes.concentrationShares(state, new IncidentConfig({ CONCENTRATION: 0 }), 'a', 'r1'))
      .toStrictEqual([['r1', 300]]);
    expect(processes.concentrationShares(state, new IncidentConfig({ CONCENTRATION: 1 }), 'a', 'r1'))
      .toStrictEqual([['r1', 300], ['r2', 300]]);
  });

  it('起動時の引き落とし: 有効時は起点→隣接の順に上限まで引き、無効時は起点だけ', () => {
    const intent: InvasionIntent = {
      kind: 'invasion', attacker_id: 'a', deciding_head_id: 'head_a', commander_id: 'head_a',
      origin_region: 'r1', target_region: 'r4', troops_requested: 600, supply_requested: 50, priority_score: 100,
    };
    const on = new IncidentEngine(concWorld(), { config: new IncidentConfig({ CONCENTRATION: 1 }) });
    on.ctx.month_index = START;
    processes.resolveConflictsAndLaunch(on.ctx, [intent]);
    const launched = Object.values(on.state.campaigns).filter((c) => c.attacker === 'a');
    expect(launched).toHaveLength(1);
    expect(launched[0].troops_active).toBe(600);
    expect(on.state.regions.r1.mobilizable_troops).toBe(100);
    expect(on.state.regions.r2.mobilizable_troops).toBe(100);
    expect(on.state.regions.r3.mobilizable_troops).toBe(400);

    // 後方からの合力（既定で有効、§11-98）は同じ兵を寄せるので切る
    const off = new IncidentEngine(concWorld(), { config: new IncidentConfig({ CONCENTRATION: 0, REAR_LEVY_ENABLED: 0 }) });
    off.ctx.month_index = START;
    processes.resolveConflictsAndLaunch(off.ctx, [intent]);
    const launchedOff = Object.values(off.state.campaigns).filter((c) => c.attacker === 'a');
    expect(launchedOff).toHaveLength(1);
    expect(launchedOff[0].troops_active).toBe(400);
    expect(off.state.regions.r1.mobilizable_troops).toBe(0);
    expect(off.state.regions.r2.mobilizable_troops).toBe(400);
  });
});

describe('離反失敗の収束（§11-69）', () => {
  // 忠誠34・野望65の家臣 p（勢力 a）。margin = (35-34)×2 + 65 - 当主政治50 = 17 で成功線20に届かず失敗する。
  const defectWorld = () => {
    const s = twoSides();
    s.persons.p = { ...person('a'), role: 'retainer', stats: { ...person('a').stats, loyalty: 34, ambition: 65 } };
    return s;
  };
  const playDef = (state: State, config: Record<string, number>) => {
    const engine = new IncidentEngine(state, { config: new IncidentConfig(config) });
    engine.stepMonth(START);
    engine.stepMonth(START + 1);
    return engine;
  };

  it('設定0では、失敗しても本人の状態は変わらず翌月も同じ失敗をくり返す', () => {
    const engine = playDef(defectWorld(), { DEFECTION_FAILURE_SETTLES: 0 });
    const fails = ofKind(engine, 'defection_failed').filter((i) => i.roles.person === 'p');
    expect(fails).toHaveLength(2);
    expect(fails[0].outcome.margin).toBe(17);
    expect(engine.state.persons.p.stats.loyalty).toBe(34);
  });

  it('有効時は、失敗で忠誠が「閾値＋届かなかった分」へ戻り、翌月は試みない', () => {
    const engine = playDef(defectWorld(), { DEFECTION_FAILURE_SETTLES: 1 });
    const fails = ofKind(engine, 'defection_failed').filter((i) => i.roles.person === 'p');
    expect(fails).toHaveLength(1);
    expect(fails[0].outcome.margin).toBe(17);
    // 35 + (20 - 17) = 38。離反可能域（<=35）を抜ける
    expect(engine.state.persons.p.stats.loyalty).toBe(38);
    // 失敗税は従来どおり一度だけ（設定0の2回との差がちょうど税1回分になる）
    const off = playDef(defectWorld(), { DEFECTION_FAILURE_SETTLES: 0 });
    expect(off.state.factions.a.exhaustion - engine.state.factions.a.exhaustion).toBe(5);
  });
});

describe('友好度（§11-70、Issue #201 第1段）', () => {
  const affEngine = (state: State, cfg: Record<string, number> = {}) => {
    const engine = new IncidentEngine(state, { config: new IncidentConfig({ AFFINITY_ENABLED: 1, ...cfg }) });
    engine.ctx.month_index = START;
    return engine;
  };

  it('設定0では何も記録されず、有効時は増減が±100で丸められ差分が残る', () => {
    const off = new IncidentEngine(twoSides(), { config: new IncidentConfig({ AFFINITY_ENABLED: 0 }) });
    repertoire.addAffinity(off.ctx, [], 'a', 'b', -15);
    expect(off.state.affinities).toBeUndefined();

    const engine = affEngine(twoSides());
    const diffs: { path: string; before: unknown; after: unknown }[] = [];
    repertoire.addAffinity(engine.ctx, diffs, 'a', 'b', -15);
    expect(engine.state.affinities).toStrictEqual({ 'a|b': -15 });
    expect(diffs).toStrictEqual([{ path: 'affinities.a|b', before: 0, after: -15 }]);
    repertoire.addAffinity(engine.ctx, null, 'a', 'b', -200);
    expect(engine.state.affinities?.['a|b']).toBe(-100);
  });

  it('同盟の下限引き上げ: 現在値が下限未満なら下限まで上がる', () => {
    const engine = affEngine(twoSides());
    repertoire.addAffinity(engine.ctx, null, 'a', 'b', -10);
    repertoire.raiseAffinityFloor(engine.ctx, null, 'a', 'b', 50);
    expect(engine.state.affinities?.['a|b']).toBe(50);
  });

  it('減衰: 背中合わせでないペアは0へ向けて戻る', () => {
    const state = twoSides();
    state.relations = [];
    state.affinities = { 'a|b': 10 };
    const engine = affEngine(state);
    repertoire.advanceAffinity(engine.ctx);
    expect(engine.state.affinities?.['a|b']).toBe(9);

    const state2 = twoSides();
    state2.relations = [];
    state2.affinities = { 'a|b': -10 };
    const engine2 = affEngine(state2);
    repertoire.advanceAffinity(engine2.ctx);
    expect(engine2.state.affinities?.['a|b']).toBe(-9);
  });

  it('背中合わせ: 互いに交戦せず双方が第三者と戦争中の隣接ペアだけが積もる', () => {
    const state = twoSides();
    state.factions.c = faction('head_c');
    state.persons.head_c = person('c');
    state.regions.r3 = region('c', ['r1'], { garrison: 200 });
    state.regions.r1.neighbors = ['r2', 'r3'];
    state.relations = [
      { between: ['a', 'c'], kind: 'war' },
      { between: ['b', 'c'], kind: 'war' },
    ];
    const engine = affEngine(state);
    repertoire.advanceAffinity(engine.ctx);
    // a―b は背中合わせで +1。a―c・b―c は当事者同士が戦争中なので積もらない
    expect(engine.state.affinities).toStrictEqual({ 'a|b': 1 });
    repertoire.advanceAffinity(engine.ctx);
    expect(engine.state.affinities?.['a|b']).toBe(2);
  });

  it('同盟の解消（§11-63）で友好度が下がる', () => {
    const state = twoSides();
    state.relations = [{ between: ['a', 'b'], kind: 'alliance', alliance_baseline_percent: 80 }];
    state.regions.r1.garrison = 200;
    state.regions.r2.garrison = 1000;
    state.affinities = { 'a|b': 50 };
    const engine = affEngine(state, { ALLIANCE_DISSOLUTION: 1, ALLIANCE_DISSOLUTION_PERCENT: 25 });
    repertoire.resolveAllianceDissolutions(engine.ctx);
    expect(engine.state.relations).toStrictEqual([]);
    expect(engine.state.affinities?.['a|b']).toBe(30);
  });
});

describe('関係ゲート（§11-71、Issue #203）', () => {
  const gateWorld = (relations: State['relations']) => {
    const state = twoSides({ r1: { mobilizable_troops: 400 }, r2: { garrison: 0 } });
    state.factions.a.maintainable_troops = 2000;
    state.relations = relations;
    return state;
  };
  const evaluate = (state: State, cfg: IncidentConfig) => {
    const engine = new IncidentEngine(state, { config: cfg });
    const candidates: probes.InvasionEvaluation[] = [];
    const [intents] = processes.evaluateDecisions(engine.state, cfg, engine.ctx.rng, 0, START, undefined,
      (c) => candidates.push(c));
    return { engine, candidates, intents };
  };

  it('関係のない相手への動機なき侵攻は、理由つきで却下される', () => {
    const cfg = new IncidentConfig({ RELATION_GATE: 1, COMMIT_RATIO_PERCENT: 50 });
    const { candidates, intents } = evaluate(gateWorld([]), cfg);
    expect(candidates).toHaveLength(1);
    expect(candidates[0].reason).toBe('no_relation_no_motive');
    expect(intents.filter((i) => i.kind === 'invasion')).toHaveLength(0);
  });

  it('設定0では、関係のない相手への侵攻も従来どおり通る', () => {
    const cfg = new IncidentConfig({ RELATION_GATE: 0, COMMIT_RATIO_PERCENT: 50 });
    const { candidates } = evaluate(gateWorld([]), cfg);
    expect(candidates[0].reason).toBe('selected');
  });

  it('戦争中の相手には、動機が無くても従来どおり通る', () => {
    const cfg = new IncidentConfig({ RELATION_GATE: 1, COMMIT_RATIO_PERCENT: 50 });
    const { candidates } = evaluate(gateWorld([{ between: ['a', 'b'], kind: 'war' }]), cfg);
    expect(candidates[0].reason).toBe('selected');
  });

  it('動機（大義）があれば、関係のない相手への侵攻も通る', () => {
    const state = gateWorld([]);
    state.invasion_motives = [
      { kind: 'justification', attacker: 'a', defender: 'b', target: 'r2', start_month: START - 1,
        expires_month: START + 2, points: 7, source: 'test' },
    ];
    const cfg = new IncidentConfig({ RELATION_GATE: 1, COMMIT_RATIO_PERCENT: 50 });
    const { candidates } = evaluate(state, cfg);
    expect(candidates[0].terms.justification).toBe(7);
    expect(candidates[0].reason).toBe('selected');
  });

  it('関係のない相手への動機なき浸透は開始できないが、戦争中なら開始できる', () => {
    const infWorld = (relations: State['relations']) => {
      const state = twoSides();
      state.relations = relations;
      state.persons.agent = { ...person('a'), role: 'retainer',
        stats: { ambition: 50, leadership: 50, valor: 50, intellect: 70, politics: 50, loyalty: 80 } };
      return state;
    };
    const intent = { kind: 'infiltration', actor_id: 'a', deciding_head_id: 'head_a', agent_id: 'agent',
      target_region: 'r2', priority_score: 100 } as const;
    const gated = new IncidentEngine(infWorld([]), { config: new IncidentConfig({ RELATION_GATE: 1 }) });
    gated.ctx.month_index = START;
    repertoire.resolveInfiltrations(gated.ctx, [{ ...intent }]);
    expect(ofKind(gated, 'infiltration_started')).toHaveLength(0);
    expect(ofKind(gated, 'intent_rejected')[0]?.outcome.reason).toBe('no_relation_no_motive');

    const atWar = new IncidentEngine(infWorld([{ between: ['a', 'b'], kind: 'war' }]),
      { config: new IncidentConfig({ RELATION_GATE: 1 }) });
    atWar.ctx.month_index = START;
    repertoire.resolveInfiltrations(atWar.ctx, [{ ...intent }]);
    expect(ofKind(atWar, 'infiltration_started')).toHaveLength(1);
  });
});

describe('帰還先のない作戦の兵糧（Issue #208）', () => {
  /** a が全地域を失い、帰る先のない作戦 c1 だけが残った状態。 */
  const landless = () => {
    const state = twoSides({ r1: { controller: 'b' } });
    state.campaigns.c1 = {
      attacker: 'a', commander: 'head_a', origin: 'r1', target: 'r2', troops_active: 300,
      supply_carried: 120, supply_line_ok: false, phase: 'marching', contested: false,
      objective_outcome: null, launch_month: START,
    };
    state.persons.head_a = { ...person('a'), active_campaign_id: 'c1' };
    return state;
  };

  it('生存勢力では兵糧は国庫へ戻り、離散として記録されない（兵は離散する）', () => {
    const engine = new IncidentEngine(landless());
    const diffs: { path: string }[] = [];
    returnCampaignForces(engine.ctx, diffs as never, 'c1', 'retreated');
    expect(engine.state.factions.a.treasury_supply).toBe(220);
    const paths = diffs.map((d) => d.path);
    expect(paths).toContain('factions.a.treasury_supply');
    expect(paths).toContain('campaigns.c1.dispersed_troops');
    expect(paths).not.toContain('campaigns.c1.dispersed_supply');
  });

  it('勢力が消滅していれば兵糧も離散し、国庫へは入らない', () => {
    // 消滅と作戦の後始末は同じ工程の中で起きうるため、構築後に消滅状態へ倒してから呼ぶ
    const engine = new IncidentEngine(landless());
    Object.assign(engine.state.factions.a, { exists: false, status: 'extinct', head: null });
    const diffs: { path: string }[] = [];
    returnCampaignForces(engine.ctx, diffs as never, 'c1', 'retreated');
    expect(engine.state.factions.a.treasury_supply).toBe(100);
    const paths = diffs.map((d) => d.path);
    expect(paths).toContain('campaigns.c1.dispersed_supply');
    expect(paths).not.toContain('factions.a.treasury_supply');
  });
});

describe('設定の一般検証（Issue #211 の監査）', () => {
  it('個別検証のない数値キーも、小数・NaN は弾く', () => {
    expect(() => new IncidentConfig({ REGION_SUPPLY_SHARE_PERCENT: 1.5 })).toThrow(/REGION_SUPPLY_SHARE_PERCENT/);
    expect(() => new IncidentConfig({ INVASION_THRESHOLD: Number.NaN })).toThrow(/INVASION_THRESHOLD/);
    expect(() => new IncidentConfig({ AFFINITY_BATTLE_LOSS: 2.5 })).toThrow(/AFFINITY_BATTLE_LOSS/);
  });

  it('閾値類の負の値は探査用に許す（符号は縛らない）', () => {
    expect(() => new IncidentConfig({ INVASION_THRESHOLD: -999 })).not.toThrow();
    expect(() => new IncidentConfig({ ALLIANCE_ACCEPT_THRESHOLD: -1000 })).not.toThrow();
  });

  it('個別検証の無かった 0/1 フラグは 0/1 以外を弾く', () => {
    for (const key of ['AFFINITY_ENABLED', 'RELATION_GATE', 'CONCENTRATION', 'MORTALITY_AGE_INIT',
      'INTRIGUE_SUBVERTED_EXCLUSION', 'BATTLE_HOSTILE_DERIVATION', 'DEFECTION_FAILURE_SETTLES',
      'INFILTRATION_KEEP_MOBILIZABLE', 'SEAT_RESIST_ENABLED'] as const) {
      expect(() => new IncidentConfig({ [key]: 2 }), key).toThrow(new RegExp(key));
      expect(() => new IncidentConfig({ [key]: -1 }), key).toThrow(new RegExp(key));
      expect(() => new IncidentConfig({ [key]: 1 }), key).not.toThrow();
    }
  });

  it('真偽値キーは真偽値だけを受ける', () => {
    expect(() => new IncidentConfig({ INVASION_ATTACK_SUPPLY_EVAL: 1 } as unknown as Partial<ConfigValues>))
      .toThrow(/INVASION_ATTACK_SUPPLY_EVAL/);
    expect(() => new IncidentConfig({ INVASION_ATTACK_SUPPLY_EVAL: true })).not.toThrow();
  });

  it('レコード型キーは、値が非負の安全整数であることだけを見る（部分的な上書きは許す）', () => {
    expect(() => new IncidentConfig({ TERRAIN_DEFENSE: { plain: -5 } })).toThrow(/TERRAIN_DEFENSE/);
    expect(() => new IncidentConfig({ TERRAIN_DEFENSE: { plain: 1.5 } })).toThrow(/TERRAIN_DEFENSE/);
    expect(() => new IncidentConfig({ CROSSING_DEFENSE: { none: 0, river: 10 } })).not.toThrow();
  });
});
