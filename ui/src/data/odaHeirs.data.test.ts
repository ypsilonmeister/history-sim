/** 織田家の次の世代（Issue #384、docs/decisions/2027-01-02_issue-384_guardian.md）。 */
import { describe, expect, it } from 'vitest';
import rawWorld from '@data/national/world_1560.json';
import ledger from '@data/national/sources/oda_heirs.json';
import { IncidentEngine, type Intervention, type State } from '../engine/incident/index';

const world = rawWorld as any;
const records = ledger.records as any[];
const sourceIds = new Set((ledger.sources as any[]).map((s) => s.id));
const at = (year: number, month: number) => year * 12 + month;

describe('織田家の次の世代（Issue #384）', () => {
  it('台帳の人物・出生・能力値・血縁が盤面と一致し、出典がある', () => {
    expect(records.filter((r) => r.kind === 'person').map((r) => r.id).sort()).toEqual(['oda-nobukatsu', 'oda-nobutaka', 'sanboshi-mother']);
    for (const r of records) for (const id of r.source_ids) expect(sourceIds, r.id).toContain(id);
    for (const r of records.filter((x) => x.kind === 'person')) {
      const p = world.persons[r.id];
      expect(p, r.id).toMatchObject({ name: r.name, faction: r.faction, role: r.role, alive: true });
      // 仮の人物は、調略や離反の対象にならないよう勢力に属させない
      expect(r.faction, r.id).toBe(r.basis === 'model' ? null : 'oda');
      expect(p.birth_month, r.id).toBe(r.life_history.birth_year === undefined ? undefined : at(r.life_history.birth_year, 1));
    }
    for (const id of ['oda-nobukatsu', 'oda-nobutaka']) {
      const kin = records.find((r) => r.id === id && r.kind === 'kinship');
      expect(world.lineage.parentage[id]).toEqual({ father: kin.father, mother: kin.mother });
      // 1560年の後継指定は主張しない
      expect(world.factions.oda.heirs).not.toContain(id);
    }
    const birth = records.find((r) => r.kind === 'birth');
    const kin = records.find((r) => r.id === birth.id && r.kind === 'kinship');
    expect(Object.keys(world.births)).toEqual([birth.id]);
    expect(world.births[birth.id]).toMatchObject({ status: 'pending', name: birth.name, father: kin.father, mother: kin.mother,
      house: kin.house, heir_to: birth.heir_to, window: birth.window });
    expect(birth.window).toEqual([at(birth.birth_year, 1), at(birth.birth_year, 12)]);
  });

  /** 1579-12 から始め、信長と信忠を指定の月に失う。 */
  const oda = (deaths: [string, number][]) => {
    const state = structuredClone(world) as State;
    state.period = { start: [1579, 12], end: [1582, 6] };
    const interventions: Intervention[] = deaths.map(([person_id, month_index]) => ({ kind: 'kill_person', month_index, person_id }));
    return new IncidentEngine(state, { worldSeed: 0, amplitude: 0, interventions });
  };

  it('三法師が生まれた後に信長と信忠を同じ月に失うと、三法師が継ぎ、叔父が後見になる', () => {
    const engine = oda([['oda-nobunaga', at(1580, 2)], ['oda-nobutada', at(1580, 2)]]);
    engine.run([1579, 12], [1580, 2]);
    expect(engine.state.factions.oda).toMatchObject({ exists: true, status: 'active', head: 'oda-hidenobu',
      de_facto_leader: 'oda-nobukatsu', guardian: { person: 'oda-nobukatsu', role: 'retainer', ward: 'oda-hidenobu' } });
  });

  it('信忠が先に死ねば三法師は生まれず、信長の後は成人した次男が継ぐ', () => {
    const engine = oda([['oda-nobutada', at(1579, 12)], ['oda-nobunaga', at(1580, 11)]]);
    engine.state.births!['oda-hidenobu'].window = [at(1580, 11), at(1580, 12)];
    engine.run([1579, 12], [1580, 12]);
    expect(engine.state.persons).not.toHaveProperty('oda-hidenobu');
    expect(engine.state.factions.oda.head).toBe('oda-nobukatsu');
    expect(engine.state.factions.oda.de_facto_leader ?? null).toBeNull();
  });
});
