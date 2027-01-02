/** #503: 家督の優先順位と、生き残った旧家の血縁請求を区別する。 */
import { describe, expect, it } from 'vitest';
import { person, START, twoSides } from '../../test-fixtures/twoSides.ts';
import { IncidentEngine, validateInvariants, type State } from './index.ts';
import { evaluateIntents, resolveRebellions } from './repertoire.ts';
import { killPerson, resolveDeathsAndSuccession } from './succession.ts';
import { PurposeRNG } from './rng.ts';
import { pregnantHeirs, resolveBirths } from './lineage.ts';

function court(): State {
  const s = twoSides();
  Object.assign(s.factions.a, { house: 'dynasty', heirs: ['old_choice'], heir_status: 'known' });
  for (const id of ['commander', 'old_choice', 'a_sibling']) s.persons[id] = { ...person('a'), role: 'retainer' };
  s.persons.commander.stats.loyalty = 10;
  s.persons.commander.stats.ambition = 90;
  s.lineage = {
    parentage: { old_choice: { father: 'head_a' }, a_sibling: { father: 'head_a' } },
    memberships: ['head_a', 'old_choice', 'a_sibling'].map(person => ({ person, house: 'dynasty', kind: 'birth' })),
  };
  s.theater_corps = { corps: { id: 'corps', commander: 'commander', faction: 'a', hq: 'r1', regions: ['r1'],
    formed_month: START, commander_since: START } };
  return s;
}

function coup(s: State) {
  const e = new IncidentEngine(s);
  e.ctx.month_index = START;
  const intents = evaluateIntents(e.state, e.config, new PurposeRNG(0), 0, START)
    .filter(i => i.kind === 'rebellion' && i.person_id === 'commander');
  expect(intents).toHaveLength(1);
  const i = intents[0];
  if (i.kind !== 'rebellion') throw new Error('non-rebellion intent');
  resolveRebellions(e.ctx, [i]);
  expect(e.chronicle[0].kind).toBe('rebellion_succeeded');
  validateInvariants(e.state);
  return e;
}

describe('謀反後の後継指名 (#503)', () => {
  it.each(['known', 'partial'])('非一門が旧主を討っても、%s の旧指名は新当主からの指名にはならない', status => {
    const s = court();
    s.factions.a.heir_status = status;
    const before = structuredClone(s.lineage);
    const e = coup(s);
    expect(e.chronicle[0].outcome.fate).toBe('killed');
    expect(e.state.factions.a).toMatchObject({ head: 'commander', house: 'dynasty', heirs: [], heir_status: 'unknown' });
    expect(e.state.lineage).toEqual(before);
    expect(e.state.persons.old_choice).toMatchObject({ alive: true, faction: 'a' });

    // 指名されていた子より、実際の家所属から再評価した一門が継ぐ（復位は禁止しない）。
    const resumed = IncidentEngine.fromSnapshot(e.toSnapshot());
    resumed.ctx.month_index = START + 1;
    killPerson(resumed.ctx, 'commander', null, 'intervention');
    resolveDeathsAndSuccession(resumed.ctx);
    expect(resumed.state.factions.a.head).toBe('a_sibling');
    expect(resumed.chronicle.filter(r => r.kind === 'succession').at(-1)?.outcome)
      .toMatchObject({ candidates: [], kin: [{ person: 'a_sibling', tier: 2 }, { person: 'old_choice', tier: 2 }] });
    validateInvariants(resumed.state);
  });

  it.each([false, true])('出生予約は血縁と別。旧指名を保持するのは一門の交代だけ（一門=%s）', inside => {
    const s = court();
    if (inside) s.lineage!.memberships!.push({ person: 'commander', house: 'dynasty', kind: 'adoption' });
    s.persons.mother = { ...person('a'), role: 'wife' };
    s.lineage!.unions = [{ a: 'head_a', b: 'mother' }];
    const birth = { status: 'pending', father: 'head_a', mother: 'mother', house: 'dynasty',
      window: [START + 1, START + 1], stats: person('a').stats, heir_to: 'a' };
    s.factions.b.heirs = [];
    s.births = { baby: birth, elsewhere: { ...birth, heir_to: 'b' },
      old_choice: { ...birth, status: 'born' } };
    const e = coup(s);
    const gestation = e.config.GESTATION_MONTHS;
    expect(pregnantHeirs(e.state, 'a', START, gestation)).toEqual(inside ? ['baby'] : []);
    expect(e.state.births!.elsewhere.heir_to).toBe('b');
    expect(e.state.births!.old_choice.heir_to).toBe('a');
    e.ctx.month_index++;
    resolveBirths(e.ctx);
    expect(e.state.lineage!.parentage!.baby).toEqual({ father: 'head_a', mother: 'mother' });
    expect(e.state.lineage!.memberships).toContainEqual(expect.objectContaining({ person: 'baby', house: 'dynasty' }));
    expect(e.state.persons.baby).toMatchObject({ alive: true, faction: 'a' });
    expect(e.state.factions.a.heirs).toEqual(inside ? ['old_choice', 'baby'] : []);
    expect(e.state.factions.b.heirs).toContain('elsewhere');
    validateInvariants(e.state);
  });

  it('旧家の一門が一人も確認できなければ、簒奪者の死後は断絶せず継承不明', () => {
    const s = court();
    delete s.factions.a.house;
    s.lineage = {};
    const e = coup(s);
    e.ctx.month_index++;
    killPerson(e.ctx, 'commander', null, 'intervention');
    resolveDeathsAndSuccession(e.ctx);
    expect(e.state.factions.a).toMatchObject({ exists: true, status: 'regency', head: null });
    expect(e.chronicle.at(-1)?.kind).toBe('succession_unknown');
  });

  it.each(['birth', 'adoption'])('現に旧家の %s 一門なら家督争いなので旧指名が続く', kind => {
    const s = court();
    s.lineage!.memberships!.push({ person: 'commander', house: 'dynasty', kind });
    const e = coup(s);
    expect(e.state.factions.a).toMatchObject({ heirs: ['old_choice'], heir_status: 'known' });
  });

  it('家所属がない場合も、旧主が登録した適格候補自身の交代なら指名が続く', () => {
    const s = court();
    delete s.factions.a.house;
    s.factions.a.heirs!.push('commander');
    const e = coup(s);
    expect(e.state.factions.a).toMatchObject({ heirs: ['old_choice'], heir_status: 'known' });
  });

  it('既に終わった家所属では旧指名を引き継がない', () => {
    const s = court();
    s.lineage!.memberships!.push({ person: 'commander', house: 'dynasty', kind: 'adoption', to: START - 1 });
    expect(coup(s).state.factions.a.heirs).toEqual([]);
  });

  it('旧主が追放され存命なら、殺害分岐の規則を適用しない', () => {
    const s = court();
    s.persons.commander.stats.loyalty = 25;
    const e = coup(s);
    expect(e.chronicle[0].outcome.fate).toBe('exiled');
    expect(e.state.factions.a).toMatchObject({ heirs: ['old_choice'], heir_status: 'known' });
    expect(e.state.persons.head_a.alive).toBe(true);
  });
});
