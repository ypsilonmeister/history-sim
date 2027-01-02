/** 代替わり後の家の分裂（Issue #280）。人工世界のみ。 */
import { describe, expect, it } from 'vitest';
import { chronicleMargins } from '../integration/margins.ts';
import { anonymizedWorld, restoreIds } from '../integration/transforms.ts';
import { faction, person, region, START, twoSides } from '../../test-fixtures/twoSides.ts';
import { resolveHouseSplits } from './houseSplit.ts';
import { IncidentConfig, IncidentEngine, IncidentValueError, validateInvariants, type ConfigValues, type State } from './index.ts';

const stats = (sum: number, loyalty = 80) =>
  ({ leadership: sum / 2, valor: 50, intellect: 50, politics: sum / 2, loyalty, ambition: 40 });

/** 本拠 r0 の両側に、一門の地盤 r1-r2 と、家外の vassal の地盤 r3-r4 がある。先代は死に、甥が継いだ。r5 は外の家。 */
function world(edit: (s: State) => void = () => {}): State {
  const s = twoSides();
  s.factions = {
    a: { ...faction('nephew'), house: 'house_a', home_region: 'r0', leadership_head_changed_month: START },
    b: { ...faction('head_b'), house: 'house_b', home_region: 'r5' },
  };
  s.persons = {
    old_head: { ...person('a'), alive: false, role: 'former_head', died_month: START, stats: stats(160) },
    nephew: { ...person('a'), stats: stats(100) },
    uncle: { ...person('a'), role: 'retainer', stats: stats(150) },
    vassal: { ...person('a'), role: 'retainer', stats: stats(140) },
    follower: { ...person('a'), role: 'retainer', stats: stats(80) },
    head_b: { ...person('b'), stats: stats(80) },
  };
  const land = (owner: string, neighbors: string[], bases: string[] = []) =>
    region(owner, neighbors, { kokudaka: 1000, garrison: 200, mobilizable_troops: 100, supply_stock: 500, resource_bases: bases });
  s.regions = {
    r0: land('a', ['r1', 'r3']), r1: land('a', ['r0', 'r2']), r2: land('a', ['r1'], ['uncle']),
    r3: land('a', ['r0', 'r4'], ['vassal']), r4: land('a', ['r3', 'r5'], ['follower']), r5: land('b', ['r4']),
  };
  s.relations = [{ between: ['a', 'b'], kind: 'truce', expires_month: START + 12 }];
  s.lineage = { parentage: {}, unions: [], memberships: ['old_head', 'nephew', 'uncle']
    .map((id) => ({ person: id, house: 'house_a', kind: 'birth', from: null, to: null })) };
  edit(s);
  return s;
}

function split(state: State, cfg: Partial<ConfigValues> = { HOUSE_SPLIT: 1 }) {
  const eng = new IncidentEngine(state, { config: new IncidentConfig(cfg) });
  eng.ctx.month_index = START;
  resolveHouseSplits(eng.ctx);
  validateInvariants(eng.state);
  return eng;
}
const owners = (eng: IncidentEngine) => Object.values(eng.state.regions).map((r) => r.controller).join(' ');
const troops = (eng: IncidentEngine) => Object.values(eng.state.regions).reduce((n, r) => n + r.garrison + r.mobilizable_troops, 0);
const KEPT = 'a a a a a b';
const SPLIT = 'a a a fac_ind_vassal fac_ind_vassal b';

describe('代替わり後の家の分裂（#280）', () => {
  it('実子でない者が継ぐと、当主を上回る家外の有力者が、一門の地盤のない側を持って分かれる', () => {
    const before = troops(new IncidentEngine(world()));
    const eng = split(world());
    expect(owners(eng)).toBe(SPLIT);
    expect(eng.state.factions.a).toMatchObject({ exists: true, head: 'nephew' });
    expect(eng.state.factions.fac_ind_vassal).toMatchObject({ head: 'vassal', home_region: 'r3' });
    expect(eng.state.persons.follower.faction).toBe('fac_ind_vassal');
    expect(eng.state.persons.uncle.faction).toBe('a');
    expect(troops(eng)).toBe(before);
    const [record] = eng.ctx.chronicle;
    expect(chronicleMargins([record], new IncidentConfig())).toEqual([]);
    expect(record).toMatchObject({ kind: 'defection_succeeded', outcome: { mode: 'house_split', regions: ['r3', 'r4'], followers: ['follower'] } });
  });

  it('分かれた家は元の家と敵対し、外との停戦は期限ごと続く', () => {
    const { relations } = split(world()).state;
    const kind = (x: string, y: string) => relations.find((r) => r.between.includes(x) && r.between.includes(y));
    expect(kind('fac_ind_vassal', 'a')?.kind).toBe('hostile');
    expect(kind('fac_ind_vassal', 'b')).toMatchObject({ kind: 'truce', expires_month: START + 12 });
    expect(kind('a', 'b')?.kind).toBe('truce');
  });

  it('分かれた土地で進む他家の浸透は、新しい家を相手に半分の進み具合から続く', () => {
    const eng = split(world((s) => {
      Object.assign(s.relations[0], { kind: 'hostile', expires_month: undefined });
      s.persons.agent = { ...person('b'), role: 'retainer', stats: stats(100) };
      s.infiltrations = { inf1: { actor: 'b', target_region: 'r4', target_faction: 'a', agent: 'agent', progress: 60,
        phase: 'active', start_month: START - 2, months_active: 2, last_incident_id: null } };
    }));
    expect(eng.state.infiltrations!.inf1).toMatchObject({ target_faction: 'fac_ind_vassal', progress: 30, phase: 'active' });
  });

  it('占領されている孤立拠点は持ち出さない', () => {
    const lone = (occupied: boolean) => {
      const eng = new IncidentEngine(world((s) => { s.regions.r6 = { ...structuredClone(s.regions.r3), neighbors: [] }; }),
        { config: new IncidentConfig({ HOUSE_SPLIT: 1 }) });
      eng.ctx.month_index = START;
      if (occupied) eng.state.regions.r6.occupier = 'b';
      resolveHouseSplits(eng.ctx);
      return owners(eng);
    };
    expect(lone(false)).toBe(`${SPLIT} fac_ind_vassal`);
    expect(lone(true)).toBe(`${SPLIT} a`);
  });

  it('条件つきの和睦は無期限の停戦にせず、分かれた家の当主で条件を見直す', () => {
    const { relations } = split(world((s) => {
      s.relations = [{ between: ['a', 'b'], kind: 'truce', mutual_peace: { from_war: true, heads: ['nephew', 'head_b'], ahead: false } }];
    })).state;
    expect(relations.find((r) => r.between.includes('fac_ind_vassal') && r.between.includes('b')))
      .toMatchObject({ kind: 'truce', mutual_peace: { from_war: true, heads: [null, null] } });
  });

  const stays: [string, (s: State) => void][] = [
    ['先代の実子が継いだ', (s) => { s.lineage!.parentage!.nephew = { father: 'old_head', mother: null }; }],
    ['有力者が当主を上回らない', (s) => { s.persons.nephew.stats = stats(140); }],
    ['上回る後見がいる', (s) => { s.persons.uncle.role = 'de_facto_leader'; s.factions.a.de_facto_leader = 'uncle'; }],
    ['有力者が地盤を持たない', (s) => { s.regions.r3.resource_bases = []; s.regions.r4.resource_bases = []; }],
    ['有力者の地盤が本拠にしかない', (s) => { s.regions.r0.resource_bases = ['vassal']; s.regions.r3.resource_bases = []; s.regions.r4.resource_bases = []; }],
    ['有力者の地盤が一門と同じ側にしかない', (s) => { s.regions.r2.resource_bases = ['uncle', 'vassal']; s.regions.r3.resource_bases = []; }],
    ['代替わりが前の月', (s) => { s.factions.a.leadership_head_changed_month = START - 1; }],
    ['離れた側にも一門の地盤がある', (s) => { s.regions.r2.resource_bases = []; s.regions.r4.resource_bases = ['uncle']; s.regions.r1.resource_bases = ['follower']; s.regions.r1.neighbors = ['r0', 'r2', 'r4']; s.regions.r4.neighbors = ['r1', 'r3', 'r5']; }],
    ['兵のある地域が3つに足りない', (s) => { for (const r of ['r1', 'r2', 'r4']) Object.assign(s.regions[r], { garrison: 0, mobilizable_troops: 0 }); }],
  ];
  it.each(stays)('割れない: %s', (_, edit) => {
    expect(owners(split(world(edit)))).toBe(KEPT);
  });

  it('幼い当主は後見がいなければ割れる', () => {
    expect(owners(split(world((s) => { Object.assign(s.persons.nephew, { minor: true, stats: stats(180) }); })))).toBe(SPLIT);
  });

  it('死んだ一門の地盤は一門の側に残り、支配が替われば記録も消える', () => {
    const eng = new IncidentEngine(world((s) => { s.regions.r3.resource_bases = []; s.regions.r2.kokudaka = 3000; }), { config: new IncidentConfig({ HOUSE_SPLIT: 1 }) });
    eng.ctx.month_index = START;
    eng.ctx.set(null, 'persons', 'uncle', 'alive', false);
    expect(eng.state.regions.r2).toMatchObject({ resource_bases: [], late_base: 'uncle' });
    eng.state.regions.r4.resource_bases = ['vassal'];
    resolveHouseSplits(eng.ctx);
    expect(owners(eng)).toBe(SPLIT);
    eng.ctx.set(null, 'regions', 'r2', 'controller', 'b');
    expect(eng.state.regions.r2.late_base).toBeNull();
  });

  it('0 なら何もせず、死んだ者の地盤も残さない。0 と 1 以外は拒む', () => {
    const eng = split(world(), { HOUSE_SPLIT: 0 });
    expect(owners(eng)).toBe(KEPT);
    eng.ctx.set(null, 'persons', 'uncle', 'alive', false);
    expect(eng.state.regions.r2).not.toHaveProperty('late_base');
    expect(() => new IncidentConfig({ HOUSE_SPLIT: 2 })).toThrow(IncidentValueError);
  });

  it('名前を替えても同じ割れ方をする（死んだ者の地盤を含む）', () => {
    const late = () => world((s) => {
      Object.assign(s.persons.uncle, { alive: false, role: 'retired', died_month: START });
      Object.assign(s.regions.r2, { resource_bases: [], late_base: 'uncle', kokudaka: 3000 });
    });
    expect(owners(split(late()))).toBe(SPLIT);
    const { world: anon, maps } = anonymizedWorld(late());
    expect(restoreIds(split(anon).state.regions, maps)).toEqual(split(late()).state.regions);
  });
});
