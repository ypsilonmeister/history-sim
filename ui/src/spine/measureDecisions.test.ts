import { expect, it } from 'vitest';
import { BOARD_PARTS } from '../../scripts/measure-decisions.ts';
import { worlds } from '../data/worlds.ts';
import { IncidentEngine } from '../engine/incident/index.ts';

it('共通盤面で大友を有効にしても、全国版の毛利・大友関係を重複させない', () => {
  const world = structuredClone(worlds().national_1560.world);
  const pair = () => world.relations.filter(r => r.between.includes('mori') && r.between.includes('otomo'));
  const original = structuredClone(pair());
  expect(original).toHaveLength(1);
  for (const change of Object.values(BOARD_PARTS)) change(world);
  expect(pair()).toEqual(original);
  expect(() => new IncidentEngine(world)).not.toThrow();
});
