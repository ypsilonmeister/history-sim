/** #503: 死亡介入は合成盤面の比較だけに使う。軍団表の手動復元は行わない。 */
import { describe, expect, it } from 'vitest';
import { person, region, START, twoSides } from '../../test-fixtures/twoSides.ts';
import { IncidentEngine, type State, validateInvariants } from './index.ts';
import { evaluateDecisions, resolveConflictsAndLaunch } from './processes.ts';
import { PurposeRNG } from './rng.ts';
import { factionTotalTroops } from './state.ts';
import { syncTheaterCorps } from './theaterCorps.ts';

const wings = ['east', 'west'];
function setup({ linked = true, adult = false, noHeir = false } = {}) {
  const s = twoSides();
  Object.assign(s.factions.a, { seat_region: 'seat', heirs: noHeir ? [] : ['ward'], heir_status: noHeir ? 'partial' : 'known' });
  s.persons.ward = { ...person('a'), role: 'retainer', birth_month: START - 15 * 12 + (adult ? -1 : 5) };
  s.persons.elder = { ...person('a'), role: 'retainer' };
  if (!noHeir) s.lineage = { parentage: { ward: { father: 'head_a' }, ...(linked ? { head_a: { father: 'elder' } } : {}) } };
  s.regions = { seat: region('a', ['near']), near: region('a', ['seat', ...wings]) };
  for (const id of wings) {
    s.persons[id] = { ...person('a'), role: 'retainer' };
    s.regions[id] = region('a', ['near', id + 'Target'], { resource_bases: [id], garrison: 400 });
    s.regions[id + 'Target'] = region('b', [id]);
  }
  return s;
}

function transition(opts?: Parameters<typeof setup>[0]) {
  const e = new IncidentEngine(setup(opts), { interventions: [{ kind: 'kill_person', person_id: 'head_a', month_index: START + 1 }] });
  e.stepMonth(START);
  const old = structuredClone(e.state.theater_corps);
  expect(commanders(e.state)).toEqual(wings);
  e.stepMonth(START + 1);
  return { e, old };
}
const commanders = (s: State) => Object.values(s.theater_corps ?? {}).filter(c => c.faction === 'a').map(c => c.commander).sort();

describe('#503: 後見中の方面軍は既任者・既任地だけ継続', () => {
  it('同じ父の死亡後、成人継承・後見あり・後見なし・当主不明の4つを分ける', () => {
    const adult = transition({ adult: true });
    const minor = transition();
    const unguarded = transition({ linked: false });
    const vacant = transition({ noHeir: true });
    expect(adult.e.state.factions.a).toMatchObject({ head: 'ward', status: 'active' });
    expect(minor.e.state.factions.a).toMatchObject({ head: 'ward', guardian: { ward: 'ward', person: 'elder' } });
    expect(unguarded.e.state.factions.a.de_facto_leader ?? null).toBeNull();
    expect(vacant.e.state.factions.a).toMatchObject({ head: null, status: 'regency' });
    expect(adult.e.state.theater_corps).toEqual(adult.old);
    expect(minor.e.state.theater_corps).toEqual(minor.old);
    expect(commanders(unguarded.e.state)).toEqual([]);
    expect(commanders(vacant.e.state)).toEqual([]);
    const sum = (s: State) => factionTotalTroops(s, 'a');
    expect(sum(minor.e.state)).toBe(sum(unguarded.e.state));
    expect(() => validateInvariants(minor.e.state)).not.toThrow();
    const resumed = IncidentEngine.fromSnapshot(JSON.parse(JSON.stringify(minor.e.toSnapshot())));
    for (let m = START + 2; m <= START + 5; m++) { resumed.stepMonth(m); minor.e.stepMonth(m); }
    expect(resumed.state).toEqual(minor.e.state);
    expect(resumed.state.factions.a.guardian ?? null).toBeNull();
    expect(resumed.state.persons.ward.minor).toBe(false);
    expect(resumed.state.theater_corps).toEqual(minor.old);
  });

  it.each(['missing', 'wrong ward', 'different authority', 'no role', 'dead', 'minor', 'foreign'] as const)(
    '無効な後見で既任二軍の継続は認めない: %s', (invalid) => {
      const { e } = transition();
      expect(commanders(e.state)).toEqual(wings);
      const f = e.state.factions.a, p = e.state.persons.elder;
      if (invalid === 'missing') f.guardian = null;
      if (invalid === 'wrong ward') f.guardian!.ward = 'head_a';
      if (invalid === 'different authority') f.de_facto_leader = null;
      if (invalid === 'no role') p.role = 'retainer';
      if (invalid === 'dead') p.alive = false;
      if (invalid === 'minor') p.minor = true;
      if (invalid === 'foreign') p.faction = 'b';
      syncTheaterCorps(e.ctx);
      expect(commanders(e.state)).toEqual([]);
    },
  );

  it('後見で新任・再任・担当拡大はせず、所属を失った軍団長は続投しない', () => {
    const { e } = transition();
    const { state: s } = e;
    // 新しく開けた接続辺で二つの旧委任を併合したり、その先の新領を加えたりしない。
    s.regions.east.neighbors.push('west', 'new');
    s.regions.west.neighbors.push('east');
    s.regions.new = region('a', ['east'], { garrison: 250 });
    syncTheaterCorps(e.ctx);
    expect(Object.values(s.theater_corps!).map(c => c.regions)).toEqual([['east'], ['west']]);
    s.persons.east.faction = 'b';
    syncTheaterCorps(e.ctx);
    expect(commanders(s)).toEqual(['west']);
    s.regions.west.controller = 'b';
    syncTheaterCorps(e.ctx);
    expect(commanders(s)).toEqual([]);
    s.regions.west.controller = 'a';
    s.persons.east.faction = 'a';
    syncTheaterCorps(e.ctx);
    expect(commanders(s)).toEqual([]);
  });

  it('後見が決裁し二将が異なる方面で発進する。決裁者の変更後、古い命令は発進しない', () => {
    const { e } = transition();
    for (const id of wings) {
      // 出兵可能性の検査だけ、各方面の兵総数は保存したまま動員分を増やす。
      const r = e.state.regions[id], total = r.garrison + r.mobilizable_troops;
      expect(total).toBeGreaterThanOrEqual(360);
      Object.assign(r, { mobilizable_troops: 350, garrison: total - 350, supply_stock: 600 });
    }
    e.state.factions.a.maintainable_troops = 2000;
    const [intents] = evaluateDecisions(e.state, e.config, new PurposeRNG(0), 0, START + 2);
    const orders = intents.filter((i): i is import('./types.ts').InvasionIntent => 'corps_id' in i);
    expect(orders.map(i => [i.deciding_head_id, i.commander_id, i.origin_region])).toEqual([
      ['elder', 'east', 'east'], ['elder', 'west', 'west'],
    ]);
    const stale = IncidentEngine.fromSnapshot(e.toSnapshot());
    stale.state.factions.a.de_facto_leader = null;
    resolveConflictsAndLaunch(stale.ctx, orders);
    expect(Object.keys(stale.state.campaigns)).toHaveLength(0);
    // 決裁者IDが同じでも、当主が交代した古い命令は再利用しない。
    const nextWard = IncidentEngine.fromSnapshot(e.toSnapshot());
    nextWard.state.persons.anotherWard = { ...nextWard.state.persons.ward };
    nextWard.state.factions.a.head = 'anotherWard';
    nextWard.state.factions.a.guardian!.ward = 'anotherWard';
    resolveConflictsAndLaunch(nextWard.ctx, orders);
    expect(Object.keys(nextWard.state.campaigns)).toHaveLength(0);
    const revoked = IncidentEngine.fromSnapshot(e.toSnapshot());
    revoked.state.factions.a.guardian = null; // 単なる実権者の資格は残っている。
    const [revokedIntents] = evaluateDecisions(revoked.state, revoked.config, new PurposeRNG(0), 0, START + 2);
    expect(revokedIntents.some(i => 'corps_id' in i)).toBe(false);
    resolveConflictsAndLaunch(revoked.ctx, orders);
    expect(Object.keys(revoked.state.campaigns)).toHaveLength(0);
    resolveConflictsAndLaunch(e.ctx, orders);
    expect(Object.values(e.state.campaigns).map(c => c.commander).sort()).toEqual(wings);
  });
});
