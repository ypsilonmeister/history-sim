import { describe, expect, it } from 'vitest';
import { person, START, twoSides } from '../../test-fixtures/twoSides.ts';
import { incidentTitle, diffLabel } from '../integration/text.ts';
import { IncidentEngine, validateInvariants, type Person, type State } from './index.ts';
import { kinHeirs } from './lineage.ts';
import * as processes from './processes.ts';
import { killPerson, resolveDeathsAndSuccession } from './succession.ts';

type Kin = { father?: string; houses?: [string, string][]; extra?: Partial<Person> };

/** a 家（house_a）に、当主 head_a と渡した一門を置く。 */
function world(kin: Record<string, Kin>, status = 'known'): State {
  const s = twoSides();
  s.relations = [];
  Object.assign(s.factions.a, { house: 'house_a', heirs: [], heir_status: status });
  s.lineage = { parentage: {}, memberships: [{ person: 'head_a', house: 'house_a', kind: 'birth' }], unions: [] };
  for (const [pid, { father, houses = [['house_a', 'birth']], extra }] of Object.entries(kin)) {
    s.persons[pid] = { ...person('a'), role: 'retainer', ...extra };
    if (father) s.lineage.parentage![pid] = { father, mother: null };
    s.lineage.memberships!.push(...houses.map(([house, kind]) => ({ person: pid, house, kind })));
  }
  return s;
}

function die(state: State, ...pids: string[]) {
  const engine = new IncidentEngine(state);
  engine.ctx.month_index = START;
  for (const pid of pids) killPerson(engine.ctx, pid, null, 'illness');
  resolveDeathsAndSuccession(engine.ctx);
  validateInvariants(engine.state);
  return engine;
}

function pendingBirth(state: State, father: string) {
  state.lineage!.unions!.push({ a: father, b: 'wife', from: START - 30, to: null });
  state.births = {
    child: { status: 'pending', father, mother: 'wife', house: 'house_a', heir_to: 'a',
      window: [START + 2, START + 2], stats: person('a').stats } as NonNullable<State['births']>[string],
  };
}

const order = (state: State) => kinHeirs(state, 'a', 'head_a', START).map((k) => `${k.tier}:${k.person}`);
const last = (engine: IncidentEngine, kind: string) => engine.chronicle.filter((i) => i.kind === kind).at(-1);

describe('後継ぎを失った家は一門から次の当主を立てる（Issue #280）', () => {
  it('当主の子、家の成人、家の未成年、家の外の血縁の順に並べる', () => {
    expect(order(world({
      a_nephew: { father: 'c_brother', houses: [['house_x', 'birth']] },
      b_minor: { extra: { minor: true } },
      c_brother: {},
      d_son: { father: 'head_a', extra: { minor: true } },
    }))).toEqual(['1:d_son', '2:c_brother', '3:b_minor', '4:a_nephew']);
  });

  it('同じ段は、養子に出ていない者、成人、年長、ID の順。生年不明は後', () => {
    expect(order(world({
      a_away: { houses: [['house_a', 'birth'], ['house_x', 'adoption']], extra: { birth_month: -500 } },
      b_unknown: {},
      c_unknown: {},
      d_young: { extra: { birth_month: -300 } },
      e_old: { extra: { birth_month: -400 } },
    }))).toEqual(['2:e_old', '2:d_young', '2:b_unknown', '2:c_unknown', '2:a_away']);
    expect(order(world({
      a_child: { father: 'head_a', extra: { minor: true } }, b_adult: { father: 'head_a' },
    }))).toEqual(['1:b_adult', '1:a_child']);
  });

  it('婚姻で入った者、血縁のない家臣、他家の者、他家の当主、死者は選ばない', () => {
    const state = world({
      wife: { houses: [['house_a', 'marriage']] },
      retainer: { houses: [] },
      gone: { extra: { faction: 'b' } },
      other_head: {},
      dead: { extra: { alive: false } },
    });
    state.factions.b.head = 'other_head';
    expect(kinHeirs(state, 'a', 'head_a', START)).toEqual([]);
  });

  it('養子を認めない家と、除外された所属の者は、家の外の血縁として拾わない', () => {
    const outside = world({ son: { father: 'head_a', houses: [] } });
    expect(order(outside)).toEqual(['4:son']);
    outside.factions.a.heir_membership_kinds = ['birth'];
    expect(order(outside)).toEqual([]);
    const excluded = world({ son: { father: 'head_a' } });
    excluded.factions.a.heir_membership_kinds = ['adoption'];
    expect(order(excluded)).toEqual([]);
  });

  it.each(['known', 'partial', 'unknown', 'none'])('一覧が尽きた家（%s）は一門が継ぎ、選んだ段と並びを残す', (status) => {
    const engine = die(world({ brother: {} }, status), 'head_a');
    expect(engine.state.factions.a).toMatchObject({ exists: true, status: 'active', head: 'brother' });
    expect(engine.state.persons.brother.role).toBe('head');
    expect(last(engine, 'succession')!.outcome).toEqual({ candidates: [], kin: [{ person: 'brother', tier: 2 }] });
    expect(last(engine, 'faction_extinct')).toBeUndefined();
  });

  it('一覧の後継ぎがいれば一門を見ない。同じ月に死んだ一門は選ばない', () => {
    const listed = world({ heir: { extra: { minor: true } }, brother: {} });
    listed.factions.a.heirs = ['heir'];
    const engine = die(listed, 'head_a');
    expect(engine.state.factions.a.head).toBe('heir');
    expect(last(engine, 'succession')!.outcome).not.toHaveProperty('kin');
    expect(die(world({ brother: {}, uncle: {} }), 'head_a', 'brother').state.factions.a.head).toBe('uncle');
  });

  it('家の外の甥は養子として家に入る', () => {
    const engine = die(world({ brother: {}, nephew: { father: 'brother', houses: [['house_x', 'birth']] } }), 'brother', 'head_a');
    expect(engine.state.factions.a.head).toBe('nephew');
    const adoption = { person: 'nephew', house: 'house_a', kind: 'adoption', from: START, to: null };
    expect(engine.state.lineage!.memberships).toContainEqual(adoption);
    const record = last(engine, 'succession')!;
    expect(record.state_diffs).toContainEqual({ path: 'lineage.memberships', before: null, after: adoption });
    for (const line of [incidentTitle(record, engine.state), ...record.state_diffs.map((d) => diffLabel(d, engine.state))]) {
      expect(line).not.toMatch(/\[object|undefined|NaN/);
    }
    expect(IncidentEngine.fromSnapshot(engine.toSnapshot()).state).toEqual(engine.state);
  });

  it('一門がいなければ、一覧が確定した家は断絶し、不明な家は当主不在になる', () => {
    expect(die(world({ retainer: { houses: [] } }), 'head_a').state.factions.a.exists).toBe(false);
    expect(die(world({ retainer: { houses: [] } }, 'unknown'), 'head_a').state.factions.a)
      .toMatchObject({ exists: true, status: 'regency', head: null });
  });

  it('当主不在の家に一門が現れると、死んだ当主から見た順で継ぐ', () => {
    const state = world({ a_brother: { extra: { faction: 'b' } }, b_son: { father: 'head_a', extra: { faction: 'b' } } }, 'unknown');
    const engine = die(state, 'head_a');
    expect(engine.state.factions.a.status).toBe('regency');
    for (const pid of ['a_brother', 'b_son']) engine.state.persons[pid].faction = 'a';
    engine.ctx.month_index++;
    processes.resolveBirthsAndRegencies(engine.ctx);
    expect(engine.state.factions.a).toMatchObject({ status: 'active', head: 'b_son' });
  });

  it('後継ぎの出生を待つ家は、一門がいても待つ', () => {
    const state = world({ wife: { houses: [['house_a', 'marriage']] }, brother: {} });
    pendingBirth(state, 'head_a');
    expect(die(state, 'head_a').state.factions.a).toMatchObject({ status: 'regency', head: null });
  });

  it.each(['a_head', 'z_head'])('同月に二代が死亡し、出生待ちが解消したら最後の当主（%s）の子が継ぐ', (head) => {
    const state = world({
      [head]: {},
      old_child: { father: 'head_a' },
      new_child: { father: head, extra: { minor: true } },
      wife: { houses: [['house_a', 'marriage']] },
    });
    state.factions.a.heirs = [head];
    pendingBirth(state, head);
    const engine = die(state, 'head_a');
    expect(engine.state.factions.a.head).toBe(head);
    killPerson(engine.ctx, head, null, 'battle');
    resolveDeathsAndSuccession(engine.ctx);
    expect(engine.state.factions.a).toMatchObject({ status: 'regency', head: null });

    for (const e of [engine, IncidentEngine.fromSnapshot(engine.toSnapshot(false))]) {
      e.ctx.month_index = START + 1;
      killPerson(e.ctx, 'wife', null, 'illness');
      resolveDeathsAndSuccession(e.ctx);
      processes.resolveBirthsAndRegencies(e.ctx);
      validateInvariants(e.state);
      expect(e.state.births!.child.status).toBe('cancelled');
      expect(e.state.factions.a.head).toBe('new_child');
      expect(last(e, 'succession')!.outcome.kin).toEqual([
        { person: 'new_child', tier: 1 }, { person: 'old_child', tier: 2 },
      ]);
    }
  });
});
