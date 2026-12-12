import { describe, expect, it } from 'vitest';
import { factionFullLabel, factionLabel } from './text.ts';

const m = (y: number, mo: number) => y * 12 + mo;
const state = (head: string, month: number | null, withLineage = true) => ({
  persons: {},
  factions: { uesugi: { name: '越後長尾', stub: {}, head } },
  current_month: month,
  ...(withLineage ? { lineage: { memberships: [
    { person: 'uesugi-kenshin', house: 'nagao-fuchu-house', kind: 'birth', from: null, to: null },
    { person: 'uesugi-kenshin', house: 'uesugi-house', kind: 'adoption', from: m(1561, 4), to: null },
    { person: 'successor', house: 'nagao-fuchu-house', kind: 'birth', from: null, to: null },
  ] } } : {}),
});

describe('名跡継承による勢力の表示名（STR-02、§11-33）', () => {
  it('当主の所属で切り替わる（1561-03 は越後長尾、1561-04 から上杉）', () => {
    expect(factionLabel('uesugi', state('uesugi-kenshin', m(1561, 3)))).toBe('越後長尾（仮）');
    expect(factionLabel('uesugi', state('uesugi-kenshin', m(1561, 4)))).toBe('上杉（仮）');
    expect(factionFullLabel('uesugi', state('uesugi-kenshin', m(1561, 3)))).toBe('越後長尾家（仮）');
    expect(factionFullLabel('uesugi', state('uesugi-kenshin', m(1562, 1)))).toBe('上杉家（仮）');
  });
  it('名跡継承の所属を持たない後継が当主なら、1561-04 以降も切り替わらない', () => {
    expect(factionLabel('uesugi', state('successor', m(1562, 1)))).toBe('越後長尾（仮）');
  });
  it('lineage や current_month が無い状態（標本の要約など）は静的な名前（切替なし）', () => {
    expect(factionLabel('uesugi', state('uesugi-kenshin', m(1562, 1), false))).toBe('越後長尾（仮）');
    expect(factionLabel('uesugi', state('uesugi-kenshin', null))).toBe('越後長尾（仮）');
  });
});
