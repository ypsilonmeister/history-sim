import { describe, expect, it } from 'vitest';
import world1560 from '@data/national/world_1560.json';
import { worlds } from '../../data/worlds.ts';
import { factionFullLabel, factionLabel, regionLabel } from './text.ts';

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

describe('勢力名ラベル（factionLabel）', () => {
  it('全世界の全勢力が、内部 ID ではなく日本語の名前になる', () => {
    for (const def of Object.values(worlds())) {
      for (const [id, faction] of Object.entries(def.world.factions)) {
        expect(factionLabel(id, def.world), `${def.id} ${id}`).not.toMatch(/[A-Za-z_]/);
        // 仮勢力でない勢力は、状態を渡さない呼び出し（比較表など）でも名前になる
        if (faction.stub == null) expect(factionLabel(id), `${def.id} ${id}`).not.toMatch(/[A-Za-z_]/);
      }
    }
  });
});

describe('地域名ラベル（regionLabel）', () => {
  it('world_1560.json の全 72 地域が重複のない日本語ラベル（漢字を含む）に解決される', () => {
    const ids = Object.keys(world1560.regions);
    expect(ids).toHaveLength(72);
    const labels = ids.map((id) => regionLabel(id));
    for (const [i, id] of ids.entries()) {
      expect(labels[i], id).not.toBe(id);
      expect(labels[i], id).not.toBe('所在不明');
      expect(labels[i], id).toMatch(/\p{Script=Han}/u);
    }
    expect(new Set(labels).size).toBe(ids.length);
  });
  it('混同しやすい awa と awa_boso を正しく区別する', () => {
    expect(regionLabel('awa')).toBe('阿波');
    expect(regionLabel('awa_boso')).toBe('安房');
  });
});

it('通常勢力になった毛利・尼子を仮表示なしで呼ぶ', () => {
  expect(factionLabel('mori', world1560)).toBe('毛利');
  expect(factionLabel('amago', world1560)).toBe('尼子');
});
