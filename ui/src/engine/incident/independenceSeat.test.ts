import { describe, expect, it } from 'vitest';
import { person, region, START, twoSides } from '../../test-fixtures/twoSides.ts';
import { anonymizedWorld, restoreIds, restoreMonths, timeShiftedWorld } from '../integration/transforms.ts';
import { IncidentEngine, validateInvariants, type State, type TheaterCorps } from './index.ts';
import { independenceSites, rememberReleasedHqs } from './independenceSeat.ts';
import { resolveDefections } from './repertoire.ts';
import { syncTheaterCorps } from './theaterCorps.ts';

function world(): State {
  const s = twoSides();
  Object.assign(s.factions.a, { seat_region: 'central', home_region: 'ancestral' });
  s.persons.general = { ...person('a'), role: 'retainer', stats: { ...person('a').stats, loyalty: 10, ambition: 80 } };
  s.persons.second = { ...person('a'), role: 'retainer' };
  s.regions = {
    central: region('a', ['ancestral', 'east', 'sub'], { kokudaka: 10, garrison: 600 }),
    ancestral: region('a', ['central'], { kokudaka: 100, garrison: 500 }),
    east: region('a', ['central', 'sub'], { kokudaka: 1000, garrison: 120, mobilizable_troops: 50 }),
    sub: region('a', ['central', 'east'], { garrison: 140 }),
    other: region('b', []),
  };
  return s;
}
const corps = (commander = 'general', hq = 'east'): TheaterCorps => ({
  id: 'wing', faction: 'a', commander, hq, regions: [hq, 'sub'], formed_month: START - 1, commander_since: START - 1,
});
function release(s: State): void {
  s.theater_corps = { wing: corps() };
  // 当主がいない同家での解散。後見が有効な幼主とは別の条件。
  s.factions.a.head = null;
  s.factions.a.status = 'regency';
  const e = new IncidentEngine(s); e.ctx.month_index = START;
  syncTheaterCorps(e.ctx);
  Object.assign(s, e.state);
}
const at = (s: State, m = START + 1) => independenceSites(s, 'a', 'general', m).site;
function resolve(s: State) {
  const e = new IncidentEngine(s); e.ctx.month_index = START + 1;
  resolveDefections(e.ctx, [{ kind: 'defection', person_id: 'general', origin_faction_id: 'a',
    mode: 'independence', target_faction_id: null, priority_score: 140 }]);
  return e;
}

describe('独立先は親家の座と将の在地を区別する (#503)', () => {
  it('石高最大の地を本領と決めつけず、実効本領を保護。既知の自前拠点が優先する', () => {
    const s = world();
    s.regions.east.resource_bases = ['general'];
    s.regions.central.resource_bases = ['general'];
    expect(at(s)).toBe('east');
    const e = resolve(s);
    expect(e.chronicle.find(x => x.kind === 'defection_succeeded')?.region_id).toBe('east');
    expect(e.state.regions.central.controller).toBe('a');
  });
  it('本領喪失・未記載では、残る本拠、最後に石高最大の順で保護する', () => {
    const s = world(); s.regions.central.controller = 'b'; s.regions.ancestral.resource_bases = ['general'];
    expect(independenceSites(s, 'a', 'general', START).capital).toBe('ancestral');
    delete s.factions.a.home_region;
    expect(independenceSites(s, 'a', 'general', START).capital).toBe('east');
    s.regions.east.controller = s.regions.sub.controller = 'b';
    expect(at(s)).toBeNull();
  });
  it('独立の選択は収益権だけでは変えない。拠点が複数なら既存の守備・石高順', () => {
    const s = world(); s.regions.east.resource_holder = { kind: 'person', person: 'general' };
    expect(at(s)).toBe('ancestral');
    delete s.regions.east.resource_holder;
    s.regions.east.resource_bases = s.regions.sub.resource_bases = ['general'];
    expect(at(s)).toBe('sub');
  });
  it('解散前の指揮官が旧本部だけで独立。旧管区は移らず現地の守備兵と共有資源を増やさない', () => {
    const s = world(); release(s);
    expect(s.theater_corps).toEqual({});
    expect(s.released_corps_hqs).toEqual({ general: { faction: 'a', hq: 'east', released_month: START } });
    rememberReleasedHqs(s, {}, {}, START);
    expect(at(s)).toBe('east');
    const before = Object.values(s.regions).reduce((n, r) => n + r.garrison + r.mobilizable_troops, 0);
    const e = resolve(JSON.parse(JSON.stringify(s)));
    expect(e.state.regions.east).toMatchObject({ controller: 'fac_ind_general', garrison: 60, mobilizable_troops: 0 });
    expect(e.state.regions.sub.controller).toBe('a');
    expect(e.state.regions.central.controller).toBe('a');
    expect(e.state.released_corps_hqs).toBeUndefined();
    expect(Object.values(e.state.regions).reduce((n, r) => n + r.garrison + r.mobilizable_troops, 0)).toBe(before);
  });
  it('解散当月、二か月後、旧所属の記録、他人の本部、占領中は優先しない', () => {
    const s = world(); release(s);
    expect(at(s, START)).toBe('ancestral');
    expect(at(s, START + 2)).toBe('ancestral');
    expect(independenceSites(s, 'a', 'second', START + 1).site).toBe('ancestral');
    s.released_corps_hqs!.general.faction = 'b'; expect(at(s)).toBe('ancestral');
    s.released_corps_hqs!.general.faction = 'a'; s.regions.east.occupier = 'b'; expect(at(s)).toBe('ancestral');
  });
  it('安定した成人当主の通常再編と、継承当月の解散を区別する', () => {
    const s = world();
    rememberReleasedHqs(s, { wing: corps() }, {}, START);
    expect(s.released_corps_hqs).toBeUndefined();
    s.factions.a.head_changed_month = START;
    rememberReleasedHqs(s, { wing: corps() }, {}, START);
    expect(s.released_corps_hqs?.general?.hq).toBe('east');
  });
  it('解散した将の旧本部が別の軍団に引き継がれれば、記録しない', () => {
    const s = world(); s.factions.a.head = null; s.factions.a.status = 'regency';
    rememberReleasedHqs(s, { wing: corps() }, { replacement: corps('second') }, START);
    expect(s.released_corps_hqs).toBeUndefined();
    expect(at(s)).toBe('ancestral');
  });
  it('旧本部の喪失・同月奪還、旧所属からの転出・同月帰参で復活しない', () => {
    for (const kind of ['region', 'person']) {
      const s = world(); release(s);
      const e = new IncidentEngine(s);
      for (const f of ['b', 'a']) {
        if (kind === 'region') e.ctx.set(null, 'regions', 'east', 'controller', f);
        else e.ctx.set(null, 'persons', 'general', 'faction', f);
      }
      expect(e.state.released_corps_hqs).toBeUndefined();
      expect(at(e.state)).toBe('ancestral');
    }
  });
  it('解決直前に中央の座が現役管区内へ移っても、本領をまとめて切り取らない', () => {
    const s = world(); s.theater_corps = { wing: corps() };
    s.factions.a.seat_region = 'east';
    const e = resolve(s);
    expect(e.state.regions.east.controller).toBe('a');
    expect(e.state.regions.sub.controller).toBe('fac_ind_general');
    expect(e.chronicle.find(x => x.kind === 'defection_succeeded')?.region_id).toBe('sub');
  });
  it('匿名化・1200か月平行移動・JSON再開で旧本部と優先順位が保存される', () => {
    const s = world(); release(s);
    const a = anonymizedWorld(s), shifted = timeShiftedWorld(a.world, 100).world;
    const resumed = JSON.parse(JSON.stringify(shifted)) as State; validateInvariants(resumed);
    const result = independenceSites(resumed, a.maps.factions.a, a.maps.persons.general, START + 1201);
    expect(restoreIds(result.site, a.maps)).toBe('east');
    expect(restoreMonths(restoreIds(resumed.released_corps_hqs, a.maps), 100)).toEqual(s.released_corps_hqs);
  });
  it('二人に同じ旧本部を充てた曖昧な記録を受け入れない', () => {
    const s = world(); release(s);
    s.released_corps_hqs!.second = { ...s.released_corps_hqs!.general };
    expect(() => validateInvariants(s)).toThrow(/released_corps_hqs/);
  });
});
