import { describe, expect, it } from 'vitest';
import ledger from '@data/national/sources/shikoku.json';
import { nationalWorld } from './worlds/national.ts';

const pid = 'kosokabe-chikayasu';
const world = nationalWorld().world;
const draft = ledger.review_draft_20261227;

describe('親泰の実父と養家（#264、全国版の読込口）', () => {
  it('出自と養家を区別し、長宗我部の後継順位を増やさない', () => {
    expect(world.persons[pid]).toMatchObject({ name: '香宗我部親泰', alive: true, faction: 'chosokabe', role: 'lord' });
    expect(world.lineage?.houses).toHaveProperty('kosokabe-house');
    expect(world.lineage?.parentage?.[pid]).toEqual({ father: 'chosokabe-kunichika', mother: null });
    expect(world.lineage?.memberships?.filter(m => m.person === pid)).toEqual([
      { person: pid, house: 'kosokabe-house', kind: 'adoption', from: null, to: null },
    ]);
    expect(world.factions.chosokabe.heirs).toEqual(['chosokabe-motochika']);
    expect(world.persons[pid]).not.toHaveProperty('birth_month');
  });
  it('家督だけでは国・城・兵の所有権は生じない', () => {
    expect(world.factions).not.toHaveProperty('kosokabe');
    expect(world.regions.tosa.controller).toBeNull();
    expect(world.regions.tosa_aki.controller).toBe('aki-tosa');
    expect(Object.values(world.regions).some(r => r.resource_bases?.includes(pid))).toBe(false);
    expect(world.persons).not.toHaveProperty('kosokabe-chikahide');
  });
  it('W-166の保留、新史料の解釈、同roleのモデル値を区別する', () => {
    expect(ledger.placements.find(p => p.judgment_id === pid)).toMatchObject({ allowed: false });
    expect(ledger.records.find(r => r.kind === 'person' && r.id === pid)).toMatchObject({ verdict: 'held', in_world: false });
    for (const claim of draft.claims) {
      for (const sid of claim.source_ids) expect(ledger.sources.find(s => s.id === sid)?.access, sid).toBe('viewed');
      if (claim.basis !== 'model') expect(claim.source_ids.length).toBeGreaterThan(0);
    }
    expect(draft.claims.find(c => c.field === 'succession_by_snapshot')).toMatchObject({ basis: 'inference', confidence: 'probable' });
    expect(draft.claims.find(c => c.field === 'persons.stats')?.value).toEqual(world.persons[pid].stats);
  });
  it('W-779の史料査読とオーナー採否を区別し、保留項目を確定扱いしない', () => {
    expect(draft.status).toBe('source_reviewed_owner_decision_pending');
    expect(draft.independent_review).toMatchObject({
      work_id: 'W-779', reviewer: 'つむぎ',
      verdicts: { birth_family_and_father: 'adopt', adoptive_membership: 'adopt',
        succession_circa_1558: 'adopt_with_note', omit_castle_and_resource_base: 'adopt', lord_mapping: 'model_only' },
    });
    expect(draft.independent_review.notes.succession_circa_1558).toContain('未確認');
  });
});
