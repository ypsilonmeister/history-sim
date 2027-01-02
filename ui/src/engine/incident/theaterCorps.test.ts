/** 継続的な方面軍（Issue #32）の単体・E4・不変条件・変換テスト。人工世界のみ。 */
import { describe, expect, it } from 'vitest';
import { anonymizedWorld, restoreIds, restoreMonths, timeShiftedWorld } from '../integration/transforms.ts';
import { faction, person, region, START, twoSides } from '../../test-fixtures/twoSides.ts';
import {
  canonicalStateHash, IncidentConfig, IncidentEngine, IncidentValueError, InvariantViolationError,
  validateInvariants, type ConfigValues, type State,
} from './index.ts';
import { advanceLoyalty } from './loyalty.ts';
import { concentrationShares, evaluateDecisions, rearLevy, resolveCampaignsAndBattles, resolveConflictsAndLaunch } from './processes.ts';
import { evaluateIntents, resolveDefections, resolveRebellions } from './repertoire.ts';
import { PurposeRNG } from './rng.ts';
import { corpsAttackBlockedByDiplomacy, corpsAutonomyDecay, corpsOfCommander, corpsOfRegion, corpsTroopShare, syncTheaterCorps } from './theaterCorps.ts';

// #497 の4地域の人工盤面は従来と同じ編成条件で検査する。
const ON: Partial<ConfigValues> = { THEATER_CORPS_ENABLED: 1, THEATER_CORPS_MIN_REGIONS: 4 };

/** a が r0(本拠)-r1-r2-r3 の4地域を持ち、r2-r3 が外縁方面（enemy b の r4 と接する）。 */
function corpsWorld(overrides: Partial<State> = {}): State {
  const s = twoSides();
  s.factions = {
    a: { ...faction('head_a'), house: 'house_a', home_region: 'r0', seat_region: 'r0', exhaustion: 0 },
    b: { ...faction('head_b'), house: 'house_b', home_region: 'r4', seat_region: 'r4', exhaustion: 0 },
  };
  s.persons = {
    head_a: { ...person('a'), stats: { leadership: 60, valor: 60, intellect: 60, politics: 60, loyalty: 100, ambition: 70 } },
    gen_a: { ...person('a'), role: 'retainer', stats: { leadership: 85, valor: 80, intellect: 75, politics: 70, loyalty: 80, ambition: 80 } },
    ret_a: { ...person('a'), role: 'retainer', stats: { leadership: 50, valor: 50, intellect: 50, politics: 50, loyalty: 85, ambition: 30 } },
    head_b: { ...person('b'), stats: { leadership: 40, valor: 40, intellect: 40, politics: 40, loyalty: 100, ambition: 30 } },
  };
  s.regions = {
    r0: region('a', ['r1'], { kokudaka: 2000, garrison: 300, mobilizable_troops: 300, supply_stock: 500 }),
    r1: region('a', ['r0', 'r2'], { kokudaka: 1000, garrison: 200, mobilizable_troops: 200, supply_stock: 500 }),
    r2: region('a', ['r1', 'r3'], { kokudaka: 1200, garrison: 200, mobilizable_troops: 200, supply_stock: 500 }),
    r3: region('a', ['r2', 'r4'], { kokudaka: 1000, garrison: 150, mobilizable_troops: 400, supply_stock: 500 }),
    r4: region('b', ['r3'], { kokudaka: 1000, garrison: 120, mobilizable_troops: 0, supply_stock: 300 }),
  };
  s.relations = [{ between: ['a', 'b'], kind: 'hostile' }];
  s.lineage = { parentage: {}, memberships: [], unions: [] };
  return { ...s, ...overrides };
}

function engineOf(state: State, cfg: Partial<ConfigValues> = ON) {
  const eng = new IncidentEngine(state, { config: new IncidentConfig(cfg) });
  eng.ctx.month_index = START;
  return eng;
}

function corpsOrder(eng: IncidentEngine) {
  eng.state.factions.a.maintainable_troops = 5000;
  syncTheaterCorps(eng.ctx);
  const [intents] = evaluateDecisions(eng.state, eng.config, new PurposeRNG(0), 0, START);
  const order = intents.find((i): i is import('./types.ts').InvasionIntent => 'corps_id' in i && i.target_region === 'r4');
  expect(order).toBeDefined();
  return order!;
}

describe('方面軍の設定・編成・永続性（#32）', () => {
  it('既定は 1/3/20 で初期状態は theater_corps を持たず、不正値を拒否する', () => {
    const cfg = new IncidentConfig();
    expect(cfg.THEATER_CORPS_ENABLED).toBe(1);
    expect(cfg.THEATER_CORPS_MIN_REGIONS).toBe(3);
    expect(cfg.THEATER_CORPS_MIN_SHARE_PERCENT).toBe(20);
    expect(new IncidentEngine(corpsWorld()).state.theater_corps).toBeUndefined();
    for (const bad of [
      { THEATER_CORPS_ENABLED: 2 },
      { THEATER_CORPS_MIN_REGIONS: 1 },
      { THEATER_CORPS_MIN_SHARE_PERCENT: 0 },
      { THEATER_CORPS_MIN_SHARE_PERCENT: 101 },
    ] as Partial<ConfigValues>[]) {
      expect(() => new IncidentConfig(bad)).toThrow(IncidentValueError);
    }
  });

  it('既定で実効2地域では編成せず、3地域になれば軍団長が出陣する', () => {
    const s = corpsWorld();
    for (const rid of ['r1', 'r2']) {
      Object.assign(s.regions[rid], { kokudaka: 100, garrison: 0, mobilizable_troops: 0 });
    }
    const eng = engineOf(s, {});
    syncTheaterCorps(eng.ctx);
    expect(Object.keys(eng.state.theater_corps ?? {})).toHaveLength(0);
    eng.state.regions.r2.garrison = 200;
    const order = corpsOrder(eng);
    expect(order.commander_id).toBe('gen_a');
    resolveConflictsAndLaunch(eng.ctx, [order]);
    expect(Object.values(eng.state.campaigns)).toContainEqual(expect.objectContaining({
      commander: 'gen_a', origin: 'r3', target: 'r4',
    }));
  });

  it('当主の父と父方の祖父を中央に残し、ほかの家臣を任じる', () => {
    const s = corpsWorld();
    s.persons.elder = { ...person('a'), alive: false, died_month: START - 1 };
    for (const father of ['gen_a', 'elder']) {
      s.lineage = { parentage: { head_a: { father }, elder: { father: 'gen_a' } } };
      const eng = engineOf(s, {});
      syncTheaterCorps(eng.ctx);
      expect(corpsOfCommander(eng.state, 'gen_a')).toBeNull();
      expect(corpsOfCommander(eng.state, 'ret_a')?.faction).toBe('a');
    }
  });

  it('当主が軍団長の子に交代すれば父を再任しない', () => {
    const s = corpsWorld();
    s.persons.child = person('a');
    s.lineage = { parentage: { child: { father: 'gen_a' } } };
    const eng = engineOf(s, {});
    syncTheaterCorps(eng.ctx);
    expect(corpsOfCommander(eng.state, 'gen_a')).not.toBeNull();
    eng.state.factions.a.head = 'child';
    eng.ctx.month_index++;
    syncTheaterCorps(eng.ctx);
    expect(corpsOfCommander(eng.state, 'gen_a')).toBeNull();
  });

  it('外縁連結成分で方面軍を編成し、拠点持ちを優先し、軍団長を継続する', () => {
    const s = corpsWorld();
    s.regions.r2.resource_bases = ['ret_a'];
    // 規模未満（MIN_REGIONS=5）では編成されない
    const small = engineOf(structuredClone(s), { THEATER_CORPS_ENABLED: 1, THEATER_CORPS_MIN_REGIONS: 5 });
    syncTheaterCorps(small.ctx);
    expect(Object.keys(small.state.theater_corps ?? {})).toHaveLength(0);

    // 編成（拠点持ち ret_a を gen_a より優先）
    const eng = engineOf(s);
    syncTheaterCorps(eng.ctx);
    const c = corpsOfRegion(eng.state, 'r3')!;
    expect(c).toMatchObject({ faction: 'a', commander: 'ret_a', hq: 'r2', regions: ['r2', 'r3'] });
    expect(() => validateInvariants(eng.state)).not.toThrow();

    // 翌月も既存軍団長が継続する（忠誠が55未満に落ちても即交代しない）
    eng.state.persons.ret_a.stats.loyalty = 40;
    eng.ctx.month_index = START + 1;
    syncTheaterCorps(eng.ctx);
    expect(corpsOfCommander(eng.state, 'ret_a')?.id).toBe(c.id);
    expect(corpsOfCommander(eng.state, 'ret_a')?.commander_since).toBe(START);

    // 軍団長死亡で gen_a に交代
    eng.state.persons.ret_a.alive = false;
    eng.state.persons.ret_a.died_month = START + 2;
    eng.ctx.month_index = START + 2;
    syncTheaterCorps(eng.ctx);
    expect(corpsOfRegion(eng.state, 'r3')?.commander).toBe('gen_a');
  });

  it('validateInvariants が重複軍団長・重複地域・非支配地域を拒否する', () => {
    const eng = engineOf(corpsWorld());
    syncTheaterCorps(eng.ctx);
    const c = Object.values(eng.state.theater_corps!)[0];

    const dupCmd = structuredClone(eng.state);
    dupCmd.theater_corps!['corps-a-r0'] = { ...c, id: 'corps-a-r0', hq: 'r0', regions: ['r0'] };
    expect(() => validateInvariants(dupCmd)).toThrow(InvariantViolationError);

    const dupReg = structuredClone(eng.state);
    dupReg.theater_corps!['corps-a-r0'] = { ...c, id: 'corps-a-r0', commander: 'ret_a', hq: 'r2', regions: ['r2'] };
    expect(() => validateInvariants(dupReg)).toThrow(InvariantViolationError);

    const badCtrl = structuredClone(eng.state);
    badCtrl.regions.r3.controller = 'b';
    expect(() => validateInvariants(badCtrl)).toThrow(InvariantViolationError);
  });
});

describe('半自律出兵・外交規律・兵力分離・現地防衛（#32）', () => {
  it('中央が別戦線で抑制されても非交戦方面の軍団が独自に出兵し、兵力と指揮官を分ける', () => {
    const s = corpsWorld();
    // c を本拠 r0 に隣接させて war 状態にし、中央を前線抑制にする
    s.factions.c = { ...faction('head_c'), home_region: 'r5', seat_region: 'r5' };
    s.persons.head_c = person('c');
    s.regions.r5 = region('c', ['r0'], { garrison: 300, mobilizable_troops: 300 });
    s.regions.r0.neighbors.push('r5');
    s.relations.push({ between: ['a', 'c'], kind: 'war' });
    s.campaigns.prev_c = {
      attacker: 'c', commander: 'head_c', origin: 'r5', target: 'r0', troops_active: 0, supply_carried: 0,
      supply_line_ok: false, phase: 'completed', contested: false, objective_outcome: 'repulsed', launch_month: START - 1,
    };
    const eng = engineOf(s);
    eng.state.factions.a.maintainable_troops = 5000;
    syncTheaterCorps(eng.ctx);
    const corps = corpsOfRegion(eng.state, 'r3')!;
    const [intents] = evaluateDecisions(eng.state, eng.config, new PurposeRNG(0), 0, START);
    const corpsIntent = intents.find((i): i is import('./types.ts').InvasionIntent => 'corps_id' in i && i.corps_id === corps.id);
    expect(corpsIntent).toBeDefined();
    expect(corpsIntent!.commander_id).toBe(corps.commander);
    expect(corpsIntent!.target_region).toBe('r4');

    // rearLevy の分離: 中央 r1 からは軍団地域 r2 を寄せず、軍団 r3 は r2 のみ寄せる
    const onlyCorps = rearLevy(eng.state, eng.config, 'a', 'r3', 'r4', 'gen_a', 300, START, (rid) => corps.regions.includes(rid));
    expect(onlyCorps.every((d) => corps.regions.includes(d.rid))).toBe(true);
    const onlyCentral = rearLevy(eng.state, eng.config, 'a', 'r1', 'r0', 'head_a', 200, START, (rid) => !corps.regions.includes(rid));
    expect(onlyCentral.every((d) => !corps.regions.includes(d.rid))).toBe(true);

    // 実際に起動しても軍団長が上書きされない
    resolveConflictsAndLaunch(eng.ctx, [corpsIntent!]);
    const launched = Object.values(eng.state.campaigns).find((c) => c.target === 'r4');
    expect(launched?.commander).toBe(corps.commander);
  });

  it('同盟相手とその従属勢力への攻撃を軍団長は自制する', () => {
    const s = corpsWorld();
    s.factions.v = { ...faction('head_v'), overlord: 'b' };
    s.persons.head_v = person('v');
    s.relations = [
      { between: ['a', 'b'], kind: 'alliance' },
      { between: ['b', 'v'], kind: 'subordinate' },
    ];
    expect(corpsAttackBlockedByDiplomacy(s, 'a', 'b')).toBe(true);
    expect(corpsAttackBlockedByDiplomacy(s, 'a', 'v')).toBe(true);
  });

  it('同月の同盟成立で従属勢力が保護されたら、先に決めた軍団の出兵を取り消す', () => {
    const s = corpsWorld();
    s.factions.v = { ...faction('head_v'), home_region: 'r5', seat_region: 'r5' };
    s.persons.head_v = person('v');
    s.persons.head_v.stats.politics = 100;
    s.persons.head_v.stats.ambition = 0;
    s.regions.r5 = region('v', []);
    s.factions.b.overlord = 'v';
    s.relations.push({ between: ['v', 'b'], kind: 'subordinate' });
    const eng = engineOf(s);
    const order = corpsOrder(eng);
    resolveConflictsAndLaunch(eng.ctx, [order, {
      kind: 'alliance', proposer_id: 'a', deciding_head_id: 'head_a', target_id: 'v', priority_score: 100,
    }]);
    expect(corpsAttackBlockedByDiplomacy(eng.state, 'a', 'b')).toBe(true);
    expect(eng.ctx.chronicle.some(e => e.kind === 'intent_rejected')).toBe(true);
    expect(Object.values(eng.state.campaigns)).toHaveLength(0);
  });

  it.each(['解散', '軍団長交代'])('%s後に旧軍団長の命令を実行しない', change => {
    const eng = engineOf(corpsWorld());
    const order = corpsOrder(eng);
    if (change === '解散') eng.state.theater_corps = {};
    else eng.state.theater_corps![order.corps_id!]!.commander = 'ret_a';
    resolveConflictsAndLaunch(eng.ctx, [order]);
    expect(eng.ctx.chronicle.some(e => e.kind === 'intent_rejected')).toBe(true);
    expect(Object.values(eng.state.campaigns)).toHaveLength(0);
  });

  it('兵力集中でも中央と軍団の供出元を分け、出陣時の引落しも中央に限る', () => {
    const s = corpsWorld();
    s.regions.r1.neighbors.push('r4');
    s.regions.r4.neighbors.push('r1');
    s.regions.r0.mobilizable_troops = 0;
    s.regions.r1.mobilizable_troops = 400;
    const eng = engineOf(s, { ...ON, CONCENTRATION: 1 });
    syncTheaterCorps(eng.ctx);
    expect(corpsOfRegion(eng.state, 'r2')).toBeTruthy();
    const pool = (rid: string) => concentrationShares(eng.state, eng.config, 'a', rid, START).map(([id]) => id);
    expect(pool('r1')).not.toContain('r2');
    expect(pool('r2')).not.toContain('r1');
    expect(pool('r2')).toContain('r3');
    resolveConflictsAndLaunch(eng.ctx, [{
      attacker_id: 'a', commander_id: 'head_a', deciding_head_id: 'head_a', origin_region: 'r1',
      target_region: 'r4', troops_requested: 400, supply_requested: 80, priority_score: 300,
    }]);
    expect(Object.values(eng.state.campaigns)).toHaveLength(1);
    expect(eng.state.regions.r1.mobilizable_troops).toBeLessThan(400);
    expect(eng.state.regions.r2.mobilizable_troops).toBe(200);
  });

  it('防衛戦では担当方面の軍団長が最優先で守将になる', () => {
    const s = corpsWorld();
    // ret_a より gen_a が軍団長になるよう確認し、さらに強い空き家臣 strong_a を置く
    s.persons.strong_a = { ...person('a'), role: 'retainer', stats: { leadership: 95, valor: 95, intellect: 95, politics: 95, loyalty: 90, ambition: 20 } };
    const eng = engineOf(s);
    syncTheaterCorps(eng.ctx);
    // 軍団長を ret_a に固定して、能力最上位 strong_a がいても ret_a が r3 を守ることを検証
    const cid = Object.keys(eng.state.theater_corps!)[0];
    eng.state.theater_corps![cid].commander = 'ret_a';
    eng.state.campaigns.atk_b = {
      attacker: 'b', commander: 'head_b', origin: 'r4', target: 'r3', troops_active: 300, supply_carried: 200,
      supply_line_ok: true, phase: 'marching', contested: false, objective_outcome: null, launch_month: START,
    };
    eng.state.persons.head_b.active_campaign_id = 'atk_b';
    resolveCampaignsAndBattles(eng.ctx);
    const battle = eng.chronicle.find((i) => i.kind === 'battle')!;
    expect(battle.roles.defender_commander).toBe('ret_a');
  });
});

describe('方面軍の E4 接続・変換・決定性（#32 #448）', () => {
  it('自一門ガードレールが効き、非一門は疲弊・代替わり・調略で忠誠が下がる', () => {
    const s = corpsWorld();
    s.factions.a.exhaustion = 80;
    s.factions.a.leadership_head_changed_month = START - 1;
    const eng = engineOf(s);
    syncTheaterCorps(eng.ctx);
    const c = corpsOfRegion(eng.state, 'r3')!;
    expect(corpsAutonomyDecay(eng.state, eng.config, c, START)).toBe(2);
    advanceLoyalty(eng.ctx);
    expect(eng.state.persons[c.commander].stats.loyalty).toBeLessThan(80);

    // 自一門にすると疲弊+代替わりで上限1（通常時0）
    eng.state.lineage!.memberships = [{ person: c.commander, house: 'house_a', kind: 'birth', from: null, to: null }];
    expect(corpsAutonomyDecay(eng.state, eng.config, c, START)).toBe(1);
    eng.state.factions.a.exhaustion = 0;
    expect(corpsAutonomyDecay(eng.state, eng.config, c, START)).toBe(0);
  });

  it('方面軍長が独立離反すると担当地域をまとめて持ち出し、調略寝返りでは敵へ引き渡す', () => {
    // 1. 独立離反（忠誠が高い時に任命され、その後 loyalty が崩れて離反）
    const sInd = corpsWorld();
    sInd.regions.r1.garrison = 350; // 通常の独立先 r1 と軍団本部 r2 を意図的に分ける
    const eInd = engineOf(sInd);
    syncTheaterCorps(eInd.ctx);
    expect(corpsOfCommander(eInd.state, 'gen_a')).not.toBeNull();
    eInd.state.persons.gen_a.stats.loyalty = 10;
    eInd.state.persons.gen_a.stats.ambition = 90;
    resolveDefections(eInd.ctx, [{
      kind: 'defection', person_id: 'gen_a', origin_faction_id: 'a', mode: 'independence', target_faction_id: null, priority_score: 140,
    }]);
    expect(eInd.ctx.chronicle.find(e => e.kind === 'defection_succeeded')?.region_id).toBe('r2');
    expect(eInd.state.regions.r2.controller).toBe('fac_ind_gen_a');
    expect(eInd.state.regions.r3.controller).toBe('fac_ind_gen_a');
    expect(eInd.state.regions.r0.controller).toBe('a');
    expect(() => validateInvariants(eInd.state)).not.toThrow();

    // 2. 後ろ盾（subverted_by）への寝返り
    const sSw = corpsWorld();
    const eSw = engineOf(sSw);
    syncTheaterCorps(eSw.ctx);
    expect(corpsOfCommander(eSw.state, 'gen_a')).not.toBeNull();
    eSw.state.persons.gen_a.stats.loyalty = 10;
    eSw.state.persons.gen_a.stats.ambition = 50;
    eSw.state.persons.gen_a.subverted_by = 'b';
    resolveDefections(eSw.ctx, [{
      kind: 'defection', person_id: 'gen_a', origin_faction_id: 'a', mode: 'switch_faction', target_faction_id: 'b', priority_score: 100,
    }]);
    expect(eSw.state.persons.gen_a.faction).toBe('b');
    expect(eSw.state.regions.r2.controller).toBe('b');
    expect(eSw.state.regions.r3.controller).toBe('b');
    expect(() => validateInvariants(eSw.state)).not.toThrow();
  });

  it('非一門の方面軍長でも兵力比が REBELLION_BASE_PERCENT 以上なら謀反を起こせる', () => {
    const s = corpsWorld();
    s.persons.gen_a.stats.leadership = 95;
    s.persons.gen_a.stats.intellect = 90;
    const eng = engineOf(s);
    syncTheaterCorps(eng.ctx);
    expect(corpsOfCommander(eng.state, 'gen_a')).not.toBeNull();
    eng.state.persons.gen_a.stats.loyalty = 10;
    eng.state.persons.gen_a.stats.ambition = 80;
    const intents = evaluateIntents(eng.state, eng.config, new PurposeRNG(0), 0, START);
    const reb = intents.find((i): i is import('./types.ts').RebellionIntent => i.kind === 'rebellion' && i.person_id === 'gen_a');
    expect(reb).toBeDefined();
    resolveRebellions(eng.ctx, [reb!]);
    expect(eng.chronicle.some((i) => i.kind === 'rebellion_succeeded')).toBe(true);
    expect(() => validateInvariants(eng.state)).not.toThrow();
  });

  it('スナップショット往復・匿名化・100年移動で結果が一致する', () => {
    const s = corpsWorld();
    s.period = { start: [1560, 5], end: [1561, 4] };
    const startIdx = 1560 * 12 + 5;
    const midIdx = startIdx + 5;
    const endIdx = 1561 * 12 + 4;
    const cfg = new IncidentConfig(ON);

    const eng = new IncidentEngine(s, { config: cfg });
    eng.run(startIdx, midIdx);
    const snap = eng.toSnapshot(false);
    const resumed = IncidentEngine.fromSnapshot(snap);
    eng.run(midIdx + 1, endIdx);
    resumed.run(midIdx + 1, endIdx);
    expect(canonicalStateHash(resumed.state)).toBe(canonicalStateHash(eng.state));

    // 匿名化
    const anon = anonymizedWorld(snap.state);
    const eOrig = new IncidentEngine(snap.state, { config: cfg });
    const eAnon = new IncidentEngine(anon.world, { config: cfg });
    eOrig.run(midIdx + 1, endIdx);
    eAnon.run(midIdx + 1, endIdx);
    const restoredAnon = restoreIds(eAnon.state, anon.maps) as State;
    delete restoredAnon.meta;
    const origNoMeta = structuredClone(eOrig.state);
    delete origNoMeta.meta;
    expect(canonicalStateHash(restoredAnon)).toBe(canonicalStateHash(origNoMeta));

    // 100年移動（初期盤面から全期間走らせて formed_month / commander_since のシフトも含めて一致確認）
    const eFullOrig = new IncidentEngine(s, { config: cfg });
    eFullOrig.run(startIdx, endIdx);
    const shifted = timeShiftedWorld(s, 100);
    const eShift = new IncidentEngine(shifted.world, { config: cfg });
    eShift.run(startIdx + 1200, endIdx + 1200);
    expect(canonicalStateHash(restoreMonths(eShift.state, 100))).toBe(canonicalStateHash(eFullOrig.state));
    expect(Object.keys(eFullOrig.state.theater_corps ?? {}).length).toBeGreaterThan(0);
  });
});

describe('方面軍の継続と中央との分担（#497 のレビュー指摘）', () => {
  const invasions = (eng: IncidentEngine, seed = 0, amplitude = 0) =>
    evaluateDecisions(eng.state, eng.config, new PurposeRNG(seed), amplitude, START)[0]
      .filter((i): i is import('./types.ts').InvasionIntent => 'origin_region' in i && 'target_region' in i);
  const ready = (s: State, cfg: Partial<ConfigValues> = ON) => {
    const eng = engineOf(s, cfg);
    eng.state.factions.a.maintainable_troops = 5000;
    syncTheaterCorps(eng.ctx);
    return eng;
  };
  /** 当主を攻囲中の作戦に出し、中央に代役を探させる。 */
  const sendHeadAway = (s: State) => {
    s.campaigns.away = {
      attacker: 'a', commander: 'head_a', origin: 'r0', target: 'r4', troops_active: 100, supply_carried: 100,
      supply_line_ok: true, phase: 'besieging', contested: false, objective_outcome: null, launch_month: START - 1,
    };
    s.persons.head_a.active_campaign_id = 'away';
  };
  const addTarget = (s: State, id: string, ...origins: string[]) => {
    s.regions[id] = region('b', origins, { garrison: 120, mobilizable_troops: 0, supply_stock: 300 });
    for (const o of origins) s.regions[o].neighbors.push(id);
  };

  it('無効なら、軍団を持つ盤面を渡しても、持たない盤面と同じ結果になる', () => {
    const held = ready(corpsWorld()).state;
    expect(Object.keys(held.theater_corps ?? {})).toHaveLength(1);
    const plain = structuredClone(held);
    delete plain.theater_corps;
    const after = (s: State) => {
      const eng = engineOf(s, { THEATER_CORPS_ENABLED: 0 });
      eng.run(START, START + 12);
      return [eng.state.theater_corps, canonicalStateHash(eng.state), eng.chronicle];
    };
    expect(after(held)).toEqual(after(plain));
    expect(after(held)[0]).toBeUndefined();
  });

  it('石高の高い隣国を取っても、同じ軍団と軍団長が続く', () => {
    const s = corpsWorld();
    s.regions.r2.resource_bases = ['ret_a'];
    s.regions.r4.kokudaka = 3000;
    const eng = ready(s);
    const before = structuredClone(corpsOfRegion(eng.state, 'r3')!);
    expect(before.commander).toBe('ret_a');
    eng.state.regions.r2.resource_bases = [];
    eng.state.regions.r4.controller = 'a';
    eng.ctx.month_index = START + 1;
    syncTheaterCorps(eng.ctx);
    expect(corpsOfRegion(eng.state, 'r4')).toEqual({ ...before, regions: ['r2', 'r3', 'r4'] });
  });

  it('新しい軍団は、続投する軍団長を引き抜かない', () => {
    const eng = ready(corpsWorld());
    expect(corpsOfRegion(eng.state, 'r3')?.commander).toBe('gen_a');
    // 地域IDの順で先に来る飛び地に、2つ目の軍団ができる
    eng.state.regions.q2 = region('a', [], { garrison: 200, mobilizable_troops: 200 });
    addTarget(eng.state, 'q3', 'q2');
    eng.ctx.month_index = START + 1;
    syncTheaterCorps(eng.ctx);
    expect(corpsOfRegion(eng.state, 'r3')?.commander).toBe('gen_a');
    expect(corpsOfRegion(eng.state, 'q2')?.commander).toBe('ret_a');
  });

  it('軍団長を浸透の役に選ばない', () => {
    const agents = (cfg: Partial<ConfigValues>) => {
      const s = corpsWorld();
      s.factions.a.treasury_supply = 5000;
      s.persons.ret_a.stats.intellect = 74;
      const eng = ready(s, { ...cfg, INFILTRATION_THRESHOLD: -1000 });
      return evaluateIntents(eng.state, eng.config, new PurposeRNG(0), 0, START)
        .flatMap((i) => (i.kind === 'infiltration' && i.actor_id === 'a' ? [i.agent_id] : []));
    };
    const plain = corpsWorld();
    plain.factions.a.treasury_supply = 5000;
    const off = engineOf(plain, { THEATER_CORPS_ENABLED: 0, INFILTRATION_THRESHOLD: -1000 });
    expect(evaluateIntents(off.state, off.config, new PurposeRNG(0), 0, START)
      .flatMap((i) => (i.kind === 'infiltration' && i.actor_id === 'a' ? [i.agent_id] : []))).toEqual(['gen_a']);
    expect(agents(ON)).toEqual(['ret_a']);
  });

  it('当主が出陣中でも中央は軍団長を使わず、兵力比に中央の兵を数えない', () => {
    const s = corpsWorld();
    s.regions.r1.mobilizable_troops = 500;
    addTarget(s, 'r5', 'r1');
    sendHeadAway(s);
    const eng = ready(s);
    const corps = corpsOfRegion(eng.state, 'r3')!;
    expect(corps.commander).toBe('gen_a');
    const central = invasions(eng).filter((i) => i.corps_id === undefined);
    expect(central.map((i) => i.commander_id)).toEqual(['ret_a']);
    const share = corpsTroopShare(eng.state, corps);
    eng.state.campaigns.central = { ...eng.state.campaigns.away, commander: 'gen_a', origin: 'r1', troops_active: 250 };
    eng.state.regions.r1.mobilizable_troops -= 250;
    expect(corpsTroopShare(eng.state, corps)).toBe(share);
  });

  it('中央に指揮官がいない月も、軍団は自分で出兵する', () => {
    const s = corpsWorld();
    delete s.persons.ret_a;
    sendHeadAway(s);
    s.campaigns.away.target = 'r6';
    addTarget(s, 'r6', 'r0');
    const eng = ready(s);
    expect(invasions(eng).map((i) => [i.commander_id, i.target_region])).toEqual([['gen_a', 'r4']]);
  });

  it('軍団の評価も振幅で揺れ、乱数の跡が残る', () => {
    const eng = ready(corpsWorld());
    const scores = new Set<number>();
    for (let seed = 0; seed < 10; seed++) for (const i of invasions(eng, seed, 50)) if (i.corps_id) scores.add(i.priority_score);
    expect(scores.size).toBeGreaterThan(1);
    const [, trace] = evaluateDecisions(eng.state, eng.config, new PurposeRNG(0), 50, START);
    expect(trace.find((t) => t.faction === 'a')?.rng_traces).toHaveLength(1);
    // 軍団の目は、中央が同じ標的に引く目の通し番号を進めない
    const rng = new PurposeRNG(0);
    evaluateDecisions(eng.state, eng.config, rng, 50, START);
    expect(Object.keys(rng.counters).filter((k) => k.endsWith(':r4'))).toEqual([`decision:${corpsOfRegion(eng.state, 'r3')!.id}:r4`]);
  });

  it('中央と軍団は、同じ月に同じ標的へ重ねて出兵しない', () => {
    const s = corpsWorld();
    s.regions.r1.mobilizable_troops = 400;
    s.regions.r1.neighbors.push('r4');
    s.regions.r4.neighbors.push('r1');
    addTarget(s, 'r5', 'r3');
    const eng = ready(s);
    const orders = invasions(eng);
    expect(orders.map((i) => i.target_region).sort()).toEqual(['r4', 'r5']);
    resolveConflictsAndLaunch(eng.ctx, orders);
    expect(Object.values(eng.state.campaigns)).toHaveLength(2);
  });

  it('攻囲の優勢は、実際に守る軍団長で測る', () => {
    const phaseAfter = (held: boolean) => {
      const s = corpsWorld();
      s.persons.strong_a = { ...person('a'), role: 'retainer', stats: { leadership: 95, valor: 95, intellect: 95, politics: 95, loyalty: 90, ambition: 20 } };
      Object.assign(s.regions.r3, { garrison: 400, mobilizable_troops: 0 });
      s.regions.r2.mobilizable_troops = 0;
      const eng = ready(s);
      if (held) corpsOfRegion(eng.state, 'r3')!.commander = 'ret_a';
      else eng.state.theater_corps = {};
      eng.state.campaigns.atk = {
        attacker: 'b', commander: 'head_b', origin: 'r4', target: 'r3', troops_active: 800, supply_carried: 400,
        supply_line_ok: true, phase: 'besieging', contested: false, objective_outcome: null, launch_month: START - 1,
      };
      eng.state.persons.head_b.active_campaign_id = 'atk';
      resolveCampaignsAndBattles(eng.ctx);
      return eng.state.campaigns.atk.phase;
    };
    expect(phaseAfter(true)).toBe('besieging'); // 弱い軍団長が守るので囲み続ける
    expect(phaseAfter(false)).toBe('retreated'); // 軍団がなければ、最も強い家臣が守る見込みで囲みを解く
  });

  it.each([false, true])('独立で元の家へ帰す兵は、持ち出す地域へ入らない（軍団長の出陣中: %s）', (campaigning) => {
    const s = corpsWorld();
    // 本部 r2 の隣のうち、持ち出す r3 が中央の r9 よりID順で先に来る
    const w = JSON.parse(JSON.stringify(s).replaceAll('"r1"', '"r9"')) as State;
    const eng = ready(w);
    eng.state.persons.gen_a.stats.loyalty = 10;
    eng.state.persons.gen_a.stats.ambition = 90;
    if (campaigning) {
      eng.state.campaigns.out = {
        attacker: 'a', commander: 'gen_a', origin: 'r3', target: 'r4', troops_active: 200, supply_carried: 0,
        supply_line_ok: true, phase: 'besieging', contested: false, objective_outcome: null, launch_month: START - 1,
      };
      eng.state.persons.gen_a.active_campaign_id = 'out';
    }
    const troops = (rid: string) => eng.state.regions[rid].garrison + eng.state.regions[rid].mobilizable_troops;
    const [front, home] = [troops('r3'), troops('r0') + troops('r9')];
    resolveDefections(eng.ctx, [{
      kind: 'defection', person_id: 'gen_a', origin_faction_id: 'a', mode: 'independence', target_faction_id: null, priority_score: 140,
    }]);
    expect(eng.state.regions.r3.controller).toBe('fac_ind_gen_a');
    expect(troops('r3')).toBe(front);
    expect(troops('r0') + troops('r9')).toBeGreaterThan(home + (campaigning ? 200 : 0));
  });

  it('複数の新軍団を同時に作るとき、地域ID順ではなく規模の大きい方面から強い軍団長を任じ、匿名化でも一致する', () => {
    const s = corpsWorld();
    // 地域IDが先に来る小さな飛び地 a2（兵力200）と、大きい方面 r2-r3（兵力950）
    s.regions.a2 = region('a', ['a3'], { kokudaka: 500, garrison: 100, mobilizable_troops: 100, supply_stock: 500 });
    s.regions.a3 = region('b', ['a2'], { kokudaka: 500, garrison: 100, mobilizable_troops: 0, supply_stock: 300 });
    const eng = ready(s);
    expect(corpsOfRegion(eng.state, 'r2')?.commander).toBe('gen_a');
    expect(corpsOfRegion(eng.state, 'a2')?.commander).toBe('ret_a');

    // 匿名化（地域IDの並びが変わる）でも同じ割り当てになる
    const anon = anonymizedWorld(s);
    const eAnon = engineOf(anon.world);
    syncTheaterCorps(eAnon.ctx);
    const restored = restoreIds(eAnon.state, anon.maps) as State;
    expect(corpsOfRegion(restored, 'r2')?.commander).toBe('gen_a');
    expect(corpsOfRegion(restored, 'a2')?.commander).toBe('ret_a');
  });

  it('軍団長の独立時の home_region / seat_region が state_diffs と一致する', () => {
    const eng = ready(corpsWorld());
    eng.state.persons.gen_a.stats.loyalty = 10;
    eng.state.persons.gen_a.stats.ambition = 90;
    resolveDefections(eng.ctx, [{
      kind: 'defection', person_id: 'gen_a', origin_faction_id: 'a', mode: 'independence', target_faction_id: null, priority_score: 140,
    }]);
    const inc = eng.chronicle.find((i) => i.kind === 'defection_succeeded')!;
    const fDiff = inc.state_diffs.find((d) => d.path === 'factions.fac_ind_gen_a')!;
    expect(fDiff.after).toMatchObject({ home_region: 'r2', seat_region: 'r2' });
    expect(eng.state.factions.fac_ind_gen_a).toMatchObject({ home_region: 'r2', seat_region: 'r2' });
  });

  it('planCorps の pinned は占領中の交戦相手を含め、閉鎖辺の向こうの交戦相手は除外する', () => {
    // 占領者が war 相手なら pinned（hostile 相手への出兵を抑止）
    const occupied = corpsWorld();
    occupied.factions.c = { ...faction('head_c'), house: 'house_c', home_region: 'r5', seat_region: 'r5', exhaustion: 0 };
    occupied.factions.w = { ...faction('head_w'), house: 'house_w', home_region: 'r6', seat_region: 'r6', exhaustion: 0 };
    occupied.persons.head_c = person('c');
    occupied.persons.head_w = person('w');
    occupied.regions.r5 = region('c', ['r3', 'r6'], {
      garrison: 100, occupier: 'w', occupying_campaign_id: 'occ', occupation_months: 1,
    });
    occupied.regions.r6 = region('w', ['r5'], { garrison: 100 });
    occupied.regions.r3.neighbors.push('r5');
    occupied.campaigns.occ = {
      attacker: 'w', commander: 'head_w', origin: 'r6', target: 'r5', troops_active: 100, supply_carried: 100,
      supply_line_ok: true, phase: 'occupying', contested: false, objective_outcome: null, launch_month: START - 1,
    };
    occupied.persons.head_w.active_campaign_id = 'occ';
    occupied.relations = [
      { between: ['a', 'b'], kind: 'hostile' },
      { between: ['a', 'w'], kind: 'war' },
    ];
    const engOcc = ready(occupied, { ...ON, FRONT_SUPPRESSION_GENERAL: 1, FRONT_NEGLIGIBLE_PERCENT: 0 });
    expect(invasions(engOcc).filter((i) => i.corps_id !== undefined && i.target_region === 'r4')).toHaveLength(0);

    // 閉鎖辺（no_route）の向こうの war 相手は pinned にしない
    const closed = corpsWorld();
    closed.factions.w = { ...faction('head_w'), house: 'house_w', home_region: 'r5', seat_region: 'r5', exhaustion: 0 };
    closed.persons.head_w = person('w');
    closed.regions.r5 = region('w', ['r3'], { garrison: 100, crossings: { r3: { obstacle: 'pass', route: 'no_route' } } });
    closed.regions.r3.neighbors.push('r5');
    closed.regions.r3.crossings = { r5: { obstacle: 'pass', route: 'no_route' } };
    closed.relations = [
      { between: ['a', 'b'], kind: 'hostile' },
      { between: ['a', 'w'], kind: 'war' },
    ];
    const engClosed = ready(closed, { ...ON, ROUTE_PASSAGE_ENABLED: 1, FRONT_SUPPRESSION_GENERAL: 1, FRONT_NEGLIGIBLE_PERCENT: 0 });
    expect(invasions(engClosed).filter((i) => i.corps_id !== undefined && i.target_region === 'r4')).toHaveLength(1);
  });
});
