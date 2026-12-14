import { expect, it } from 'vitest';
import { eraMonth } from './calendar.ts';
import { getWorld, initialWorldId } from './worlds.ts';
import { FACTIONS } from './metadata.ts';

it('尾張の開始月と改元月を表示できる', () => {
  expect(eraMonth(1552, 4)).toBe('天文二十一年 四月');
  expect(eraMonth(1555, 9)).toBe('天文二十四年 九月');
  expect(eraMonth(1555, 10)).toBe('弘治元年 十月');
  expect(eraMonth(1558, 1)).toBe('弘治四年 一月');
  expect(eraMonth(1558, 2)).toBe('永禄元年 二月');
  expect(eraMonth(1560, 4)).toBe('永禄三年 四月');
});

it('尾張八圏と境界の地図、名義の家を含む勢力の凡例', () => {
  const id = initialWorldId('?world=owari_1552');
  expect(id).toBe('owari_1552');
  const { world, geo } = getWorld(id)!;
  expect(Object.keys(geo.sites)).toHaveLength(10);
  for (const region of Object.keys(world.regions)) {
    expect(geo.sites[region].region).toBe(region);
    expect(geo.shapes[region]).toBeTruthy();
  }
  for (const faction of Object.keys(world.factions)) {
    expect(FACTIONS[faction].short).toBeTruthy();
    expect(geo.anchors[faction]).toBeDefined();
  }
});
