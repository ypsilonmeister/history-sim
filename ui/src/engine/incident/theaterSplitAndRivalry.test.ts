/** 方面軍の方面別分割（#32）と継承危機下の分裂対立（#503）。人工世界のみ。 */
import { describe, expect, it } from 'vitest';
import { anonymizedWorld, restoreIds, restoreMonths, timeShiftedWorld } from '../integration/transforms.ts';
import { faction, person, region, START, twoSides } from '../../test-fixtures/twoSides.ts';
import { IncidentEngine, validateInvariants, type State } from './index.ts';
import { allianceTerms, evaluateIntents, foundFaction, resolveDefections } from './repertoire.ts';
import { factionTotalTroops } from './state.ts';
import { reconcileTheaterCorps, syncTheaterCorps } from './theaterCorps.ts';

const stats = (leadership = 80, loyalty = 80, ambition = 50, politics = 60) =>
  ({ leadership, valor: 70, intellect: 70, politics, loyalty, ambition });

const totalAllTroops = (s: State) => Object.keys(s.factions).reduce((n, f) => n + factionTotalTroops(s, f), 0);

function baseMultiWorld(): State {
  const s = twoSides();
  s.factions = {
    a: { ...faction('head_a'), house: 'house_a', home_region: 'seat', seat_region: 'seat', exhaustion: 0 },
    b: { ...faction('head_b'), house: 'house_b', home_region: 'enemy_e', seat_region: 'enemy_e', exhaustion: 0 },
    c: { ...faction('head_c'), house: 'house_c', home_region: 'enemy_w', seat_region: 'enemy_w', exhaustion: 0 },
  };
  s.persons = {
    head_a: { ...person('a'), stats: stats(70, 100, 50, 70) },
    cmd_e: { ...person('a'), role: 'retainer', stats: stats(85, 80, 60, 60) },
    cmd_w: { ...person('a'), role: 'retainer', stats: stats(80, 80, 60, 60) },
    cmd_m: { ...person('a'), role: 'retainer', stats: stats(75, 80, 60, 60) },
    head_b: { ...person('b'), stats: stats(50, 100, 40, 50) },
    head_c: { ...person('c'), stats: stats(50, 100, 40, 50) },
  };
  s.regions = {
    seat: region('a', ['near'], { kokudaka: 2000, garrison: 300, mobilizable_troops: 200, supply_stock: 600 }),
    near: region('a', ['seat', 'mid'], { kokudaka: 1000, garrison: 200, mobilizable_troops: 100, supply_stock: 500 }),
    east: region('a', ['mid', 'enemy_e'], { kokudaka: 1200, garrison: 250, mobilizable_troops: 250, supply_stock: 600, resource_bases: ['cmd_e'] }),
    mid: region('a', ['near', 'east', 'west'], { kokudaka: 900, garrison: 200, mobilizable_troops: 100, supply_stock: 500 }),
    west: region('a', ['mid', 'enemy_w'], { kokudaka: 1100, garrison: 250, mobilizable_troops: 250, supply_stock: 600, resource_bases: ['cmd_w'] }),
    enemy_e: region('b', ['east'], { kokudaka: 800, garrison: 120, mobilizable_troops: 0, supply_stock: 300 }),
    enemy_w: region('c', ['west'], { kokudaka: 800, garrison: 120, mobilizable_troops: 0, supply_stock: 300 }),
  };
  s.relations = [
    { between: ['a', 'b'], kind: 'war' },
    { between: ['a', 'c'], kind: 'war' },
  ];
  s.lineage = { parentage: {}, memberships: [], unions: [] };
  return s;
}

describe('方面軍の方面別分割（#32）', () => {
  it('異なる敵と距離2以上で接する3地域外縁は2方面軍に分かれ、単一前線3地域回廊は1軍団のまま維持する', () => {
    const twoFront = new IncidentEngine(baseMultiWorld());
    twoFront.ctx.month_index = START;
    syncTheaterCorps(twoFront.ctx);
    const corps = Object.values(twoFront.state.theater_corps ?? {}).sort((x, y) => x.hq.localeCompare(y.hq));
    expect(corps).toHaveLength(2);
    expect(corps.map((c) => [c.hq, c.commander, c.regions])).toEqual([
      ['east', 'cmd_e', ['east', 'mid']],
      ['west', 'cmd_w', ['west']],
    ]);
    validateInvariants(twoFront.state);

    // 単一前線の3地域回廊（r2-r3-r4、直径2・前線1種類）は分割しない
    const single = baseMultiWorld();
    delete single.factions.c;
    delete single.persons.head_c;
    delete single.regions.enemy_w;
    single.regions.west.neighbors = ['mid'];
    single.regions.east.neighbors = ['mid'];
    single.regions.mid.neighbors = ['near', 'east', 'west'];
    single.regions.mid.neighbors.push('enemy_e');
    single.regions.enemy_e.neighbors = ['mid'];
    single.relations = [{ between: ['a', 'b'], kind: 'war' }];
    const engSingle = new IncidentEngine(single);
    engSingle.ctx.month_index = START;
    syncTheaterCorps(engSingle.ctx);
    expect(Object.values(engSingle.state.theater_corps ?? {})).toHaveLength(1);
    expect(Object.values(engSingle.state.theater_corps ?? {})[0].regions).toEqual(['east', 'mid', 'west']);
  });

  it('直径3の4地域外縁は2軍団、5地域弧は3軍団に分かれ、翌月もHQが継続する', () => {
    const arc4 = baseMultiWorld();
    delete arc4.factions.b;
    delete arc4.factions.c;
    delete arc4.persons.head_b;
    delete arc4.persons.head_c;
    arc4.regions = {
      seat: region('a', ['near'], { kokudaka: 2000, garrison: 300, mobilizable_troops: 100 }),
      near: region('a', ['seat', 'r1'], { kokudaka: 1000, garrison: 200, mobilizable_troops: 100 }),
      r1: region('a', ['near', 'r2'], { kokudaka: 1400, garrison: 200, mobilizable_troops: 100, resource_bases: ['cmd_e'] }),
      r2: region('a', ['r1', 'r3'], { kokudaka: 1000, garrison: 200, mobilizable_troops: 100 }),
      r3: region('a', ['r2', 'r4'], { kokudaka: 1000, garrison: 200, mobilizable_troops: 100 }),
      r4: region('a', ['r3'], { kokudaka: 1200, garrison: 200, mobilizable_troops: 100, resource_bases: ['cmd_w'] }),
    };
    arc4.relations = [];
    const e4 = new IncidentEngine(arc4);
    e4.ctx.month_index = START;
    syncTheaterCorps(e4.ctx);
    expect(Object.values(e4.state.theater_corps!).map((c) => [c.hq, c.regions]).sort()).toEqual([
      ['r1', ['r1', 'r2']],
      ['r4', ['r3', 'r4']],
    ]);
    // 翌月もHQ・軍団長が維持される
    e4.ctx.month_index = START + 1;
    syncTheaterCorps(e4.ctx);
    expect(Object.values(e4.state.theater_corps!).map((c) => [c.hq, c.commander, c.formed_month]).sort()).toEqual([
      ['r1', 'cmd_e', START],
      ['r4', 'cmd_w', START],
    ]);

    // 5地域弧（r1-r2-r3-r4-r5）は3軍団に分割
    const arc5 = structuredClone(arc4);
    arc5.regions.r3.garrison = 450;
    arc5.regions.r3.mobilizable_troops = 150;
    arc5.regions.r4.neighbors = ['r3', 'r5'];
    arc5.regions.r5 = region('a', ['r4'], { kokudaka: 1300, garrison: 200, mobilizable_troops: 100, resource_bases: ['cmd_m'] });
    const e5 = new IncidentEngine(arc5);
    e5.ctx.month_index = START;
    syncTheaterCorps(e5.ctx);
    expect(Object.values(e5.state.theater_corps!).map((c) => c.hq).sort()).toEqual(['r1', 'r3', 'r5']);
  });

  it('正式な後見中の幼主では、外縁が拡大しても既存1軍団を再分割しない（#545 不変条件）', () => {
    const s = baseMultiWorld();
    s.regions.near.neighbors.push('east', 'west');
    s.regions.east.neighbors.push('near');
    s.regions.west.neighbors.push('near');
    s.factions.a.head = 'ward';
    s.factions.a.de_facto_leader = 'elder';
    s.factions.a.guardian = { person: 'elder', role: 'retainer', ward: 'ward' };
    s.persons.ward = { ...person('a'), minor: true, birth_month: START - 10 * 12 };
    s.persons.elder = { ...person('a'), role: 'de_facto_leader', stats: stats(70, 100, 30, 80) };
    s.theater_corps = {
      'corps-a-east': {
        id: 'corps-a-east', faction: 'a', commander: 'cmd_e', hq: 'east',
        regions: ['east', 'mid', 'west'], formed_month: START - 2, commander_since: START - 2,
      },
    };
    const eng = new IncidentEngine(s);
    eng.ctx.month_index = START;
    syncTheaterCorps(eng.ctx);
    expect(Object.values(eng.state.theater_corps!)).toHaveLength(1);
    expect(Object.values(eng.state.theater_corps!)[0].regions).toEqual(['east', 'mid', 'west']);
  });
});

describe('継承危機下の分裂対立と変換一致（#503）', () => {
  it('継承不安定中の分裂は split_origin を記録し、兄弟同士が敵対し共通敵同盟を結ばない', () => {
    const s = baseMultiWorld();
    s.factions.a.leadership_head_changed_month = START;
    const eng = new IncidentEngine(s);
    eng.ctx.month_index = START;
    foundFaction(eng.ctx, [], 'cmd_e', 'a', 'east', ['east', 'mid']);
    foundFaction(eng.ctx, [], 'cmd_w', 'a', 'west', ['west']);
    validateInvariants(eng.state);

    expect(eng.state.factions.fac_ind_cmd_e.split_origin).toEqual({ faction: 'a', since_month: START });
    expect(eng.state.factions.fac_ind_cmd_w.split_origin).toEqual({ faction: 'a', since_month: START });
    const rel = eng.state.relations.find((r) => r.between.includes('fac_ind_cmd_e') && r.between.includes('fac_ind_cmd_w'));
    expect(rel?.kind).toBe('hostile');
    expect(allianceTerms(eng.state, eng.config, 'fac_ind_cmd_e', 'fac_ind_cmd_w').common_enemy).toBe(false);
    expect(allianceTerms(eng.state, eng.config, 'fac_ind_cmd_e', 'fac_ind_cmd_w').hostile).toBe(true);

    // 安定期の成人当主下では split_origin も兄弟敵対も立てない
    const calm = baseMultiWorld();
    calm.factions.a.leadership_head_changed_month = START - 100;
    const ec = new IncidentEngine(calm);
    ec.ctx.month_index = START;
    foundFaction(ec.ctx, [], 'cmd_e', 'a', 'east', ['east', 'mid']);
    foundFaction(ec.ctx, [], 'cmd_w', 'a', 'west', ['west']);
    expect(ec.state.factions.fac_ind_cmd_e.split_origin).toBeUndefined();
    expect(ec.state.relations.find((r) => r.between.includes('fac_ind_cmd_e') && r.between.includes('fac_ind_cmd_w'))).toBeUndefined();
  });

  it('継承危機下の2方面軍が隣接分裂すると互いに交戦し、兵力保存・不変条件を保つ（賤ヶ岳型）', () => {
    const s = baseMultiWorld();
    s.regions.near.neighbors.push('east', 'west');
    s.regions.east.neighbors.push('near');
    s.regions.west.neighbors.push('near');
    s.factions.a.head = 'ward';
    s.factions.a.leadership_head_changed_month = START;
    s.persons.ward = { ...person('a'), minor: true, birth_month: START - 8 * 12 };
    s.persons.cmd_e.stats = stats(85, 10, 90, 60);
    s.persons.cmd_w.stats = stats(82, 10, 90, 60);
    s.regions.mid = region('a', ['near', 'east', 'west'], { kokudaka: 1200, garrison: 200, mobilizable_troops: 350, supply_stock: 1000, population: 60000 });
    s.regions.west = region('a', ['near', 'mid', 'enemy_w'], { kokudaka: 1100, garrison: 220, mobilizable_troops: 100, supply_stock: 1000, population: 60000, resource_bases: ['cmd_w'] });
    s.regions.near.garrison = 600;
    s.regions.enemy_e.garrison = 600;
    s.regions.enemy_w.garrison = 600;
    // 方面軍を2つに分けてから分裂を実行
    const eng = new IncidentEngine(s);
    eng.ctx.month_index = START;
    eng.state.theater_corps = {
      'corps-a-east': { id: 'corps-a-east', faction: 'a', commander: 'cmd_e', hq: 'east', regions: ['east', 'mid'], formed_month: START - 1, commander_since: START - 1 },
      'corps-a-west': { id: 'corps-a-west', faction: 'a', commander: 'cmd_w', hq: 'west', regions: ['west'], formed_month: START - 1, commander_since: START - 1 },
    };
    const before = totalAllTroops(eng.state);
    const intents = evaluateIntents(eng.state, eng.config, eng.ctx.rng, 0, START).filter((i) => i.kind === 'defection');
    expect(intents).toHaveLength(2);
    resolveDefections(eng.ctx, intents);
    expect(totalAllTroops(eng.state)).toBe(before);
    validateInvariants(eng.state);

    // 以後12か月で分裂した二家同士が同盟せず交戦する
    for (let m = START + 1; m <= START + 12; m++) eng.stepMonth(m);
    const siblingBattles = eng.chronicle.filter(
      (ev) => ev.kind === 'battle'
        && ((ev.roles.attacker === 'fac_ind_cmd_e' && ev.roles.defender === 'fac_ind_cmd_w')
          || (ev.roles.attacker === 'fac_ind_cmd_w' && ev.roles.defender === 'fac_ind_cmd_e')),
    );
    const siblingAlliances = eng.chronicle.filter(
      (ev) => ev.kind === 'alliance_formed'
        && Array.isArray(ev.roles.factions)
        && ev.roles.factions.includes('fac_ind_cmd_e') && ev.roles.factions.includes('fac_ind_cmd_w'),
    );
    expect(siblingAlliances).toHaveLength(0);
    expect(siblingBattles.length).toBeGreaterThan(0);
    validateInvariants(eng.state);
  });

  it('匿名化・100年シフト・スナップショット往復で分割結果と split_origin が一致する', () => {
    const setup = () => {
      const s = baseMultiWorld();
      s.factions.a.leadership_head_changed_month = START;
      return s;
    };
    const run = (s: State, m0: number) => {
      const eng = new IncidentEngine(s);
      eng.ctx.month_index = m0;
      syncTheaterCorps(eng.ctx);
      foundFaction(eng.ctx, [], 'cmd_e', 'a', 'east', ['east', 'mid']);
      foundFaction(eng.ctx, [], 'cmd_w', 'a', 'west', ['west']);
      reconcileTheaterCorps(eng.ctx);
      return eng;
    };
    const orig = run(setup(), START);
    // snapshot round-trip
    const resumed = IncidentEngine.fromSnapshot(JSON.parse(JSON.stringify(orig.toSnapshot())));
    expect(resumed.state.factions.fac_ind_cmd_e.split_origin).toEqual({ faction: 'a', since_month: START });
    expect(resumed.state.theater_corps).toEqual(orig.state.theater_corps);

    // anonymization round-trip
    const { world: anon, maps } = anonymizedWorld(setup());
    const eAnon = new IncidentEngine(anon);
    eAnon.ctx.month_index = START;
    syncTheaterCorps(eAnon.ctx);
    foundFaction(eAnon.ctx, [], maps.persons.cmd_e, maps.factions.a, maps.regions.east, [maps.regions.east, maps.regions.mid]);
    foundFaction(eAnon.ctx, [], maps.persons.cmd_w, maps.factions.a, maps.regions.west, [maps.regions.west]);
    reconcileTheaterCorps(eAnon.ctx);
    expect(restoreIds(eAnon.state.factions[maps.factions.a], maps)).toEqual(orig.state.factions.a);
    const anonEast = `fac_ind_${maps.persons.cmd_e}`;
    expect(restoreIds(eAnon.state.factions[anonEast].split_origin, maps)).toEqual(orig.state.factions.fac_ind_cmd_e.split_origin);

    // 100-year shift round-trip
    const { world: shifted } = timeShiftedWorld(setup(), 100);
    const eShift = run(shifted, START + 1200);
    expect(restoreMonths(eShift.state.factions.fac_ind_cmd_e.split_origin, 100)).toEqual(orig.state.factions.fac_ind_cmd_e.split_origin);
  });
});
