/** 途中仕官（浪人登用）・上洛要請の分裂奪還修正（#448 / #503 / #280）。人工世界のみ。 */
import { describe, expect, it } from 'vitest';
import { diffLabel, incidentTitle } from '../integration/text.ts';
import { anonymizedWorld, restoreIds, restoreMonths, timeShiftedWorld } from '../integration/transforms.ts';
import { faction, person, region, START, twoSides } from '../../test-fixtures/twoSides.ts';
import { IncidentConfig, IncidentEngine, validateInvariants, type State } from './index.ts';
import { activePassageRequests } from './relations.ts';
import { foundFaction, resolveServiceEntry } from './repertoire.ts';
import { syncTheaterCorps } from './theaterCorps.ts';

const stats = (leadership = 80, politics = 80, ambition = 60, loyalty = 50) =>
  ({ leadership, valor: 70, intellect: 70, politics, loyalty, ambition });

function serviceWorld(edit: (s: State) => void = {} as any): State {
  const s = twoSides();
  s.factions = {
    a: { ...faction('head_a'), house: 'house_a', home_region: 'r0', seat_region: 'r0', exhaustion: 0 },
    b: { ...faction('head_b'), house: 'house_b', home_region: 'r2', seat_region: 'r2', exhaustion: 0 },
  };
  s.persons = {
    head_a: { ...person('a'), stats: stats(80, 75, 80, 100) },
    head_b: { ...person('b'), stats: stats(50, 40, 30, 100) },
    ronin: { ...person('a'), faction: null, role: 'ronin', location: 'r1', stats: stats(85, 70, 75, 50) },
  };
  s.regions = {
    r0: region('a', ['r1'], { kokudaka: 1500, garrison: 300, mobilizable_troops: 100 }),
    r1: region('a', ['r0', 'r2'], { kokudaka: 1200, garrison: 200, mobilizable_troops: 100 }),
    r2: region('b', ['r1'], { kokudaka: 1000, garrison: 200, mobilizable_troops: 100 }),
  };
  s.relations = [];
  s.lineage = { parentage: {}, memberships: [], unions: [] };
  if (typeof edit === 'function') edit(s);
  return s;
}

describe('途中仕官・浪人登用（resolveServiceEntry, #448 #503）', () => {
  it('閾値90以上の所在勢力へ仕官し、service_entered を記録して表示ラベルに内部キーが出ない', () => {
    const eng = new IncidentEngine(serviceWorld());
    eng.ctx.month_index = START;
    resolveServiceEntry(eng.ctx);
    validateInvariants(eng.state);

    expect(eng.state.persons.ronin).toMatchObject({ faction: 'a', role: 'retainer', location: null });
    expect(eng.state.persons.ronin.stats.loyalty).toBeGreaterThanOrEqual(55);
    expect(eng.state.persons.ronin.stats.loyalty).toBeLessThanOrEqual(80);
    const ev = eng.chronicle.find((e) => e.kind === 'service_entered')!;
    expect(ev).toBeDefined();
    expect(ev.roles).toEqual({ person: 'ronin', faction: 'a' });
    expect(incidentTitle(ev, eng.state)).not.toContain('service_entered');
    for (const d of ev.state_diffs) expect(diffLabel(d, eng.state)).not.toMatch(/undefined|\[object/);
  });

  it('疲弊80以上・未成人当主・仮勢力・崩壊・閾値未満には仕官しない', () => {
    const cases: [string, (s: State) => void][] = [
      ['疲弊80', (s) => { s.factions.a.exhaustion = 80; }],
      ['未成人当主', (s) => { s.persons.head_a.minor = true; }],
      ['崩壊', (s) => { s.factions.a.status = 'collapsed'; }],
      ['仮勢力', (s) => { s.factions.a.stub = { replace_with: 'test', schedule: [] }; }],
      ['名目家', (s) => { s.factions.a.nominal_house = { host: null, lean_to: null, lean: 0 }; s.regions.r0.controller = null; s.regions.r1.controller = null; }],
      ['閾値未満', (s) => {
        s.persons.head_a.stats = stats(40, 30, 20, 100);
        s.persons.ronin.stats.ambition = 40;
        s.regions.r1.controller = null;
      }],
    ];
    for (const [label, edit] of cases) {
      const eng = new IncidentEngine(serviceWorld(edit));
      eng.ctx.month_index = START;
      resolveServiceEntry(eng.ctx);
      expect(eng.state.persons.ronin.faction, label).toBeNull();
      expect(eng.state.persons.ronin.location, label).toBe('r1');
    }
  });

  it('隣接する有力勢力へも仕官でき、同じ閾値以上なら所在地の勢力が+30で優先される', () => {
    const neighborOnly = serviceWorld((s) => {
      s.regions.r1.controller = null;
      s.persons.head_b.stats = stats(40, 20, 20, 100);
      s.persons.head_a.stats = stats(80, 75, 80, 100);
    });
    const e1 = new IncidentEngine(neighborOnly);
    e1.ctx.month_index = START;
    resolveServiceEntry(e1.ctx);
    // merit=floor((80+75)/2)=77 + size=5 + ambMatch=20 = 102 >= 90
    expect(e1.state.persons.ronin.faction).toBe('a');

    const preferLocal = serviceWorld((s) => {
      s.regions.r1.controller = 'b';
      s.persons.head_b.stats = stats(60, 60, 60, 100); // same(30)+merit(60)+size(5)+amb(15)=110
      s.persons.head_a.stats = stats(80, 75, 80, 100); // merit(77)+size(5)+amb(20)=102
    });
    const e2 = new IncidentEngine(preferLocal);
    e2.ctx.month_index = START;
    resolveServiceEntry(e2.ctx);
    expect(e2.state.persons.ronin.faction).toBe('b');

    // 初期仮値 politics=50 でも統率が高ければ在国家が隣接の高政治家に優先して登用する
    const placeholderPol = serviceWorld((s) => {
      s.regions.r1.controller = 'b';
      s.persons.ronin.stats.ambition = 45;
      s.persons.head_b.stats = stats(95, 50, 90, 100); // same(30)+merit(72)+size(5)=107
      s.persons.head_a.stats = stats(85, 90, 80, 100); // merit(87)+size(5)=92
    });
    const e3 = new IncidentEngine(placeholderPol);
    e3.ctx.month_index = START;
    resolveServiceEntry(e3.ctx);
    expect(e3.state.persons.ronin.faction).toBe('b');
    expect(e3.state.persons.ronin.stats.loyalty).toBe(71); // 65 + floor((72-45)/4)
  });

  it('拡大後の外縁にいた浪人が仕官して方面軍長に就任し、匿名化・100年シフト・スナップショットが一致する', () => {
    const setup = () => {
      const s = serviceWorld((st) => {
        delete st.factions.b;
        delete st.persons.head_b;
        st.regions = {
          r0: region('a', ['r1'], { kokudaka: 2000, garrison: 300, mobilizable_troops: 100 }),
          r1: region('a', ['r0', 'r2'], { kokudaka: 1000, garrison: 200, mobilizable_troops: 100 }),
          r2: region('a', ['r1', 'r3'], { kokudaka: 1200, garrison: 200, mobilizable_troops: 200 }),
          r3: region('a', ['r2'], { kokudaka: 1200, garrison: 200, mobilizable_troops: 200 }),
        };
        st.persons.ronin.location = 'r3';
      });
      return s;
    };
    const run = (s: State, m: number) => {
      const eng = new IncidentEngine(s);
      eng.ctx.month_index = m;
      resolveServiceEntry(eng.ctx);
      syncTheaterCorps(eng.ctx);
      return eng;
    };
    const orig = run(setup(), START);
    expect(orig.state.persons.ronin.faction).toBe('a');
    const corps = Object.values(orig.state.theater_corps!);
    expect(corps).toHaveLength(1);
    expect(corps[0].commander).toBe('ronin');

    // snapshot
    const resumed = IncidentEngine.fromSnapshot(JSON.parse(JSON.stringify(orig.toSnapshot())));
    expect(resumed.state.theater_corps).toEqual(orig.state.theater_corps);

    // anonymous
    const { world: anon, maps } = anonymizedWorld(setup());
    const eAnon = run(anon, START);
    expect(restoreIds(eAnon.state.persons[maps.persons.ronin], maps)).toEqual(orig.state.persons.ronin);
    expect(restoreIds(eAnon.state.theater_corps, maps)).toEqual(orig.state.theater_corps);

    // time-shifted
    const { world: shifted } = timeShiftedWorld(setup(), 100);
    const eShift = run(shifted, START + 1200);
    expect(restoreMonths(eShift.state.theater_corps, 100)).toEqual(orig.state.theater_corps);
  });
});

describe('上洛要請の分裂奪還修正（PassageRequest.fulfilled_month, #543 × #544）', () => {
  function passageWorld(): State {
    const s = twoSides();
    s.factions = {
      oda: { ...faction('h_oda'), home_region: 'mino', seat_region: 'mino' },
      rokkaku: { ...faction('h_rok'), home_region: 'omi_south', seat_region: 'omi_south' },
      miyoshi: { ...faction('h_miy'), home_region: 'settsu', seat_region: 'settsu', leadership_head_changed_month: START },
    };
    s.persons = {
      h_oda: { ...person('oda'), stats: stats(90, 60, 90, 100) },
      h_rok: { ...person('rokkaku'), stats: stats(50, 50, 50, 100) },
      h_miy: { ...person('miyoshi'), minor: true, birth_month: START - 10 * 12, stats: stats(50, 50, 50, 100) },
      matsunaga: { ...person('miyoshi'), role: 'retainer', stats: stats(80, 75, 70, 50) },
    };
    s.regions = {
      mino: region('oda', ['omi_south'], { garrison: 800, mobilizable_troops: 400 }),
      omi_south: region('rokkaku', ['mino', 'yamashiro'], { garrison: 200 }),
      yamashiro: region('miyoshi', ['omi_south', 'settsu'], { garrison: 300, resource_bases: ['matsunaga'] }),
      settsu: region('miyoshi', ['yamashiro'], { garrison: 500 }),
    };
    s.relations = [{ between: ['miyoshi', 'rokkaku'], kind: 'truce' }];
    s.passage_requests = [{ requester: 'exile', destination: 'yamashiro', start_month: START, source: 'TEST' }];
    s.lineage = { parentage: {}, memberships: [], unions: [] };
    return s;
  }

  it('親家と分裂家の間での目的地奪還は fulfilled_month を書かず、外部勢力の奪取でのみ要請を完了する', () => {
    const cfg = new IncidentConfig({ INFILTRATION_CONTROL_COOLDOWN_MONTHS: 24, PASSAGE_REQUEST_DESTINATION: 1 });
    const eng = new IncidentEngine(passageWorld(), { config: cfg });
    eng.ctx.month_index = START;

    // miyoshi が危機中に yamashiro を matsunaga に分裂
    foundFaction(eng.ctx, [], 'matsunaga', 'miyoshi', 'yamashiro', ['yamashiro']);
    eng.state.relations[0].between = ['fac_ind_matsunaga', 'rokkaku'];
    eng.state.relations.push({ between: ['miyoshi', 'rokkaku'], kind: 'truce' });

    // 親家 miyoshi が分裂家から yamashiro を奪還 -> last_control_change_month は進むが fulfilled_month は書かない
    eng.ctx.month_index = START + 2;
    eng.ctx.takeControl([], 'yamashiro', 'miyoshi');
    expect(eng.state.regions.yamashiro.last_control_change_month).toBe(START + 2);
    expect(eng.state.passage_requests![0].fulfilled_month).toBeUndefined();
    expect(activePassageRequests(eng.state, cfg, START + 2)).toEqual([
      { requester: 'exile', destination: 'yamashiro', acceptor: 'oda', target: 'omi_south', blocker: 'rokkaku', holder: 'miyoshi' },
    ]);

    // 外部勢力 oda が yamashiro を奪取 -> fulfilled_month が記録され要請完了
    eng.ctx.month_index = START + 5;
    eng.ctx.takeControl([], 'yamashiro', 'oda');
    expect(eng.state.passage_requests![0].fulfilled_month).toBe(START + 5);
    expect(activePassageRequests(eng.state, cfg, START + 5)).toEqual([]);

    // 100年シフトで fulfilled_month も平行移動される
    const { world: shifted } = timeShiftedWorld(eng.state, 100);
    expect(shifted.passage_requests![0].fulfilled_month).toBe(START + 5 + 1200);
    expect(restoreMonths(shifted.passage_requests![0], 100).fulfilled_month).toBe(START + 5);
  });
});
