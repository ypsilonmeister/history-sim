/** 1574〜1582年に向けた織田家臣団の台帳と1558年生3名の配置（Issue #448・#503）。 */
import { describe, expect, it } from 'vitest';
import rawWorld from '@data/national/world_1560.json';
import ledger from '@data/national/sources/oda_1582.json';
import { IncidentEngine, validateInvariants, type State } from '../engine/incident/index';
import { kinHeirs } from '../engine/incident/lineage';

const world = rawWorld as any;
const records = ledger.records as any[];
const people = records.filter((r) => r.kind === 'person');
const START = world.period.start[0] * 12 + world.period.start[1];

describe('織田1582家臣団の台帳と1558年生3名（Issue #448・#503）', () => {
  it('人物・能力値・血縁の記録が1件ずつあり、盤面の値と一致する', () => {
    expect(people.map((r) => r.id)).toEqual(['oda-nobukatsu', 'oda-nobutaka', 'mori-nagayoshi']);
    for (const r of people) {
      const p = world.persons[r.id];
      expect(p, r.id).toMatchObject({ name: r.name, faction: r.faction, role: r.role, alive: true });
      expect(records.filter((x) => x.id === r.id).map((x) => x.kind), r.id).toEqual(['person', 'stats', 'kinship']);

      const stats = records.find((x) => x.id === r.id && x.kind === 'stats');
      expect(stats).toMatchObject({ evidence_type: 'model', confidence: null, basis: 'model' });
      expect(p.stats, r.id).toEqual(stats.values);

      const { birth_year: year, birth_month: month } = r.life_history;
      const expected = year * 12 + (r.month_assumed ? 1 : month);
      expect(p.birth_month, r.id).toBe(expected);
      expect(expected, r.id).toBeLessThanOrEqual(START);

      const kin = records.find((x) => x.id === r.id && x.kind === 'kinship');
      expect(world.lineage.parentage[r.id] ?? { father: null, mother: null }, r.id).toEqual({
        father: kin.father,
        mother: kin.mother,
      });
      const expectedMemberships = kin.house === null
        ? []
        : [{ person: r.id, house: kin.house, kind: kin.membership, from: null, to: null }];
      expect(world.lineage.memberships.filter((m: any) => m.person === r.id), r.id).toEqual(expectedMemberships);
    }
  });

  it('heirs と没年は盤面に置かず、保留7名は非配置、出典はすべて閲覧済み非 Wikipedia', () => {
    const heirs = Object.values<any>(world.factions).flatMap((f) => f.heirs);
    for (const r of people) {
      expect(heirs, r.id).not.toContain(r.id);
      expect(Object.keys(world.persons[r.id]).filter((k) => /died|death|succession|life_history/.test(k)), r.id).toEqual([]);
    }
    expect(ledger.held_candidates.map((h: any) => h.id)).toEqual([
      'akechi-mitsuhide', 'hashiba-hidenaga', 'akechi-hidemitsu', 'saito-toshimitsu',
      'kawajiri-hidetaka', 'sassa-narimasa', 'maeda-toshiie',
    ]);
    for (const h of ledger.held_candidates as any[]) {
      expect(h.reason, h.id).toBeTruthy();
      expect(h.source_ids.length, h.id).toBeGreaterThan(0);
      expect(world.persons, h.id).not.toHaveProperty(h.id);
    }
    for (const s of ledger.sources as any[]) {
      expect(s.access, s.id).toBe('viewed');
      expect(s.evidence_type, s.id).toBe('compiled');
      expect(s.url, s.id).not.toContain('wikipedia.org');
    }
  });

  it('信長・信忠がともに没した場合、信雄・信孝が織田の一門継承候補（tier 1）になる', () => {
    expect(() => validateInvariants(structuredClone(world) as State)).not.toThrow();
    const state = new IncidentEngine(structuredClone(world) as State, { worldSeed: 0, amplitude: 0 }).state;
    // 1560-05時点では幼児であり、信忠が存命のあいだは信忠が先頭
    expect(state.persons['oda-nobukatsu'].minor).toBe(true);
    expect(state.persons['oda-nobutaka'].minor).toBe(true);
    expect(state.persons['mori-nagayoshi'].minor).toBe(true);
    state.persons['oda-nobunaga'].alive = false;
    state.persons['oda-nobutada'].alive = false;
    expect(kinHeirs(state, 'oda', 'oda-nobunaga', START)).toEqual([
      { person: 'oda-nobukatsu', tier: 1 },
      { person: 'oda-nobutaka', tier: 1 },
    ]);
  });
});
