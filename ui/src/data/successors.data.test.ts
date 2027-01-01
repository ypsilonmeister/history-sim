/** 期間を1582年まで延ばす準備の後継者（Issue #448、docs/decisions/2027-01-01_issue-448_successors.md）。 */
import { describe, expect, it } from 'vitest';
import rawWorld from '@data/national/world_1560.json';
import ledger from '@data/national/sources/successors.json';
import { IncidentEngine, validateInvariants, type State } from '../engine/incident/index';
import { kinHeirs } from '../engine/incident/lineage';

const world = rawWorld as any;
const records = ledger.records as any[];
const people = records.filter((r) => r.kind === 'person');
const START = world.period.start[0] * 12 + world.period.start[1];

/** 景勝の養子入りは1564年より後。月は不明のため1565年1月の仮置き */
const ADOPTION = { person: 'uesugi-kagekatsu', house: 'nagao-fuchu-house', kind: 'adoption', from: 1565 * 12 + 1, to: null };

describe('後継者の束（Issue #448）', () => {
  it('人物・能力値・血縁の記録が1件ずつあり、盤面の値と一致する', () => {
    expect(people).toHaveLength(12);
    for (const r of people) {
      const p = world.persons[r.id];
      expect(p, r.id).toMatchObject({ name: r.name, faction: r.faction, role: r.role, alive: true });
      expect(records.filter((x) => x.id === r.id).map((x) => x.kind), r.id).toEqual(['person', 'stats', 'kinship', ...(r.id === 'uesugi-kagekatsu' ? ['later_adoption'] : [])]);
      const { birth_year: year, birth_month: month } = r.life_history;
      const expected = year * 12 + (r.month_assumed ? 1 : month);
      expect(p.birth_month, r.id).toBe(expected);
      // 生年を確かめた、1560年5月に生まれている者だけを置く（生年を欠くと成人として扱われる）
      expect(expected, r.id).toBeLessThanOrEqual(START);

      const kin = records.find((x) => x.id === r.id && x.kind === 'kinship');
      expect(world.lineage.parentage[r.id] ?? { father: null, mother: null }, r.id).toEqual({ father: kin.father, mother: kin.mother });
      expect(world.lineage.memberships.filter((m: any) => m.person === r.id), r.id)
        .toEqual([{ person: r.id, house: kin.house, kind: kin.membership, from: null, to: null }, ...(r.id === 'uesugi-kagekatsu' ? [ADOPTION] : [])]);
    }
  });

  it('1560年の後継指定は主張しない。一覧に入れず、没年と継承年は盤面に渡さない', () => {
    const heirs = Object.values<any>(world.factions).flatMap((f) => f.heirs);
    for (const r of people) {
      expect(heirs, r.id).not.toContain(r.id);
      expect(Object.keys(world.persons[r.id]).filter((k) => /died|death|succession/.test(k)), r.id).toEqual([]);
    }
    expect(world).not.toHaveProperty('historical_successions');
    for (const h of ledger.held_candidates as any[]) {
      expect(h.reason, h.name).toBeTruthy();
      if (h.id) expect(world.persons, h.id).not.toHaveProperty(h.id);
    }
  });

  it('当主を失ったとき、置いた一門が最初の候補になる', () => {
    expect(() => validateInvariants(structuredClone(world) as State)).not.toThrow();
    const state = new IncidentEngine(structuredClone(world) as State, { worldSeed: 0, amplitude: 0 }).state;
    for (const r of people) {
      const head = world.factions[r.faction].head;
      const month = r.id === ADOPTION.person ? ADOPTION.from : START;
      expect(kinHeirs(state, r.faction, head, month)[0]?.person, r.faction).toBe(r.id);
    }
    // 養子に入る前の景勝は、上杉の候補にならない
    expect(kinHeirs(state, 'uesugi', 'uesugi-kenshin', ADOPTION.from - 1)).toEqual([]);
  });
});
