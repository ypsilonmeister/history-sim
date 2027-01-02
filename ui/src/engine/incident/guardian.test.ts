/** 幼い当主の後見（Issue #384）。人工の家で、成立する条件と外れる条件を調べる。 */
import { describe, expect, it } from 'vitest';
import { person, START, twoSides } from '../../test-fixtures/twoSides.ts';
import { incidentTitle } from '../integration/text.ts';
import { anonymizedWorld } from '../integration/transforms.ts';
import { IncidentEngine, type Intervention, type Person, type State } from './index.ts';
import { invasionDecisionMaker } from './state.ts';

const ADULT = 15 * 12;

/** a 家の当主 head_a は、あと months か月で成人する子。father_a、grand_a は父と祖父。 */
function world(months: number, people: Record<string, Partial<Person>> = { father_a: { alive: false }, grand_a: {} }): State {
  const s = twoSides();
  s.relations = [];
  Object.assign(s.factions.a, { heirs: ['heir_a'], heir_status: 'known' });
  s.persons.head_a = { ...person('a'), role: 'head', birth_month: START - ADULT + months };
  s.persons.heir_a = { ...person('a'), role: 'retainer' };
  for (const [pid, extra] of Object.entries(people)) s.persons[pid] = { ...person('a'), role: 'retainer', ...extra };
  s.lineage = { parentage: { head_a: { father: 'father_a', mother: null }, father_a: { father: 'grand_a', mother: null } } };
  return s;
}

function play(state: State, months: number, interventions: Intervention[] = []) {
  const engine = new IncidentEngine(state, { interventions });
  for (let m = START; m < START + months; m++) engine.stepMonth(m);
  return engine;
}
const kill = (person_id: string, month = START): Intervention => ({ kind: 'kill_person', month_index: month, person_id });
const transfers = (engine: IncidentEngine) => engine.chronicle.filter((i) => i.kind === 'authority_transferred')
  .map((i) => [i.month_index - START, i.roles.predecessor, i.roles.successor, i.outcome?.reason ?? null]);

describe('幼い当主の後見', () => {
  it('父がいなければ祖父が実権を持ち、当主が成人した月に返して元の役へ戻る', () => {
    const engine = play(world(6, { father_a: { alive: false }, grand_a: { role: 'castellan' } }), 3);
    expect(engine.state.factions.a).toMatchObject({ head: 'head_a', de_facto_leader: 'grand_a' });
    expect(invasionDecisionMaker(engine.state, 'a')).toBe('grand_a');
    for (let m = START + 3; m < START + 8; m++) engine.stepMonth(m);
    expect(transfers(engine)).toStrictEqual([[0, 'head_a', 'grand_a', 'guardian'], [6, 'grand_a', 'head_a', null]]);
    expect(engine.state.factions.a).toMatchObject({ de_facto_leader: null, guardian: null });
    expect(engine.state.persons.grand_a.role).toBe('castellan');
    expect(engine.rngCounters).toStrictEqual({});
  });

  it('父と祖父がいれば、近い父がなる', () => {
    expect(play(world(6, { father_a: {}, grand_a: {} }), 1).state.factions.a.de_facto_leader).toBe('father_a');
  });

  it('後見が死ねば、次に近い祖先が継ぐ', () => {
    const engine = play(world(12, { father_a: {}, grand_a: {} }), 4, [kill('father_a', START + 2)]);
    expect(engine.state.factions.a).toMatchObject({ head: 'head_a', de_facto_leader: 'grand_a' });
    expect(engine.state.persons.father_a.role).toBe('deceased');
  });

  it('当主が死んで成人が継げば、後見は終わる', () => {
    const engine = play(world(12), 4, [kill('head_a', START + 2)]);
    expect(engine.state.factions.a).toMatchObject({ head: 'heir_a', de_facto_leader: null, guardian: null });
    expect(engine.state.persons.grand_a.role).toBe('retainer');
  });

  it('幼い当主が後継ぎなしで死ねば、後見が当主になる', () => {
    const state = world(12);
    state.factions.a.heirs = [];
    const engine = play(state, 4, [kill('head_a', START + 2)]);
    expect(engine.state.factions.a).toMatchObject({ head: 'grand_a', de_facto_leader: null, guardian: null });
    expect(engine.state.persons.grand_a.role).toBe('head');
  });

  it.each([
    ['当主が成人', world(0)],
    ['祖先が死んでいる', world(6, { father_a: { alive: false }, grand_a: { alive: false } })],
    ['祖先が未成年', world(6, { father_a: { minor: true } })],
    ['祖先が別の家にいる', world(6, { father_a: { alive: false }, grand_a: { faction: 'b' } })],
    ['祖先が家中権力者', world(6, { father_a: { alive: false }, grand_a: { role: 'house_authority' } })],
    ['当主の生年が分からない', (() => { const s = world(6); delete s.persons.head_a.birth_month; s.persons.head_a.minor = true; return s; })()],
    ['祖先の記録が無い', { ...world(6), lineage: {} }],
  ])('%sなら後見は立たない', (_, state) => {
    const engine = play(state as State, 2);
    expect(transfers(engine)).toStrictEqual([]);
    expect(engine.state.factions.a).not.toHaveProperty('guardian');
  });

  /** 父と祖父を失った家。祖父の子 uncle_*、父の子 brother_a、血縁のない家臣 elder_a を置く。 */
  const orphan = (people: Record<string, Partial<Person>>) => {
    const state = world(6, { father_a: { alive: false }, grand_a: { alive: false }, ...people });
    for (const pid of Object.keys(people)) {
      if (!pid.startsWith('elder')) state.lineage!.parentage![pid] = { father: pid.startsWith('brother') ? 'father_a' : 'grand_a', mother: null };
    }
    return state;
  };
  it.each([
    ['年長の叔父', { uncle_a: { birth_month: START - 400 }, uncle_b: { birth_month: START - 500 }, uncle_c: {} }, 'uncle_b'],
    ['叔父より近い兄', { uncle_a: { birth_month: START - 500 }, brother_a: { birth_month: START - 200 } }, 'brother_a'],
    ['未成年と他家の者を除いた叔父', { uncle_a: { minor: true }, uncle_b: { faction: 'b' }, uncle_c: {} }, 'uncle_c'],
  ])('直系の祖先がいなければ、%sが後見になり、成人した当主に返す', (_, people, expected) => {
    const engine = play(orphan(people), 8);
    expect(transfers(engine)).toStrictEqual([[0, 'head_a', expected, 'guardian'], [6, expected, 'head_a', null]]);
  });

  it('血縁のない家臣は後見にならない', () => {
    expect(transfers(play(orphan({ elder_a: {} }), 2))).toStrictEqual([]);
  });

  it('当主と成人の後継ぎを同じ月に失うと、幼い孫が家を継ぎ、次男が後見になる（清洲会議の形）', () => {
    const state = twoSides();
    state.relations = [];
    Object.assign(state.factions.a, { heirs: ['first_a', 'grandson_a'], heir_status: 'known' });
    for (const [pid, birth] of [['first_a', -320], ['second_a', -290], ['third_a', -289], ['grandson_a', -26]] as const) {
      state.persons[pid] = { ...person('a'), role: 'retainer', birth_month: START + birth };
    }
    state.lineage = { parentage: {
      first_a: { father: 'head_a', mother: null }, second_a: { father: 'head_a', mother: null },
      third_a: { father: 'head_a', mother: null }, grandson_a: { father: 'first_a', mother: null },
    } };
    const engine = play(state, 3, [kill('head_a', START + 1), kill('first_a', START + 1)]);
    expect(engine.state.factions.a).toMatchObject({ status: 'active', head: 'grandson_a', de_facto_leader: 'second_a' });
    expect(invasionDecisionMaker(engine.state, 'a')).toBe('second_a');
  });

  it('既に実権者がいる家には立てない', () => {
    const state = world(6, { father_a: { alive: false }, grand_a: {}, retired_a: { role: 'de_facto_leader' } });
    state.factions.a.de_facto_leader = 'retired_a';
    const engine = play(state, 2);
    expect(engine.state.factions.a.de_facto_leader).toBe('retired_a');
    expect(transfers(engine)).toStrictEqual([]);
  });

  it('表記に後見と示し、途中から再開しても、名前を変えても同じ結果になる', () => {
    const engine = play(world(6), 3);
    const [record] = engine.chronicle.filter((i) => i.kind === 'authority_transferred');
    expect(incidentTitle(record, engine.state)).toMatch(/実権移行: .* → .*（後見）$/);
    const resumed = IncidentEngine.fromSnapshot(engine.toSnapshot());
    for (let m = START + 3; m < START + 8; m++) { engine.stepMonth(m); resumed.stepMonth(m); }
    expect(resumed.state).toStrictEqual(engine.state);
    expect(JSON.stringify(anonymizedWorld(play(world(6), 3).state).world)).not.toMatch(/head_a|grand_a/);
  });
});
