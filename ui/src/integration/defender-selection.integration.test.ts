import { expect, it } from 'vitest';
import worldData from '@data/national/world_1560.json';
import { type State } from '../engine/incident/index';
import { runWithNaming } from './realRuns';

it('振幅0の全国版では斎藤義龍が1560年8月に戦死しない（Issue #61）', () => {
  const world = worldData as State;
  const yoshitatsu = 'saito-yoshitatsu';
  const august1560 = 1560 * 12 + 8;
  expect(world.persons[yoshitatsu]?.alive).toBe(true);

  // 振幅 > 0 の侵攻判断と当主の戦死は Issue #65 で扱う。
  for (let worldSeed = 0; worldSeed < 20; worldSeed++) {
    const { chronicle } = runWithNaming(world, { worldSeed, amplitude: 0, enableNaming: false });
    const battleIds = new Set(chronicle.filter((i) => i.kind === 'battle').map((i) => i.incident_id));
    const battleDeaths = chronicle.filter((i) =>
      i.kind === 'person_died' && i.roles.person === yoshitatsu && i.month_index === august1560
      && (i.outcome.reason === 'battle' || i.outcome.reason === 'wipeout'
        || i.causal_links.some((id) => battleIds.has(id))));
    expect(battleDeaths, `seed ${worldSeed}`).toEqual([]);
  }
});
