/** E2 統合の完走と、標本の再現条件（L4 統合）。IndexedDB への保存は src/state/specimenDb.browser.test.ts。 */
import { describe, expect, it } from 'vitest';
import { defaultRegistry } from '../engine/naming/index.ts';
import { WORLD } from '../engine/integration/world.ts';
import { makeIncidentSpecimen } from '../state/specimens.ts';
import { runWithNaming } from './realRuns.ts';

const settings = { worldSeed: 0, amplitude: 0, interventions: [] };
const run = runWithNaming(WORLD, settings);

describe('E2 統合の完走', () => {
  it('1560-05 から 1562-12 まで実行して命名つき年代記を作る', () => {
    expect([run.first, run.last, run.stateHashes.length]).toStrictEqual([18725, 18756, 32]);
    expect(run.namingReport!.matches.find((m) => m.pattern_id === 'pat-1560-okehazama' && m.resolution_state === 'accepted'))
      .toMatchObject({ status: 'exact' });
  });
});

describe('標本の再現条件', () => {
  it('保存した再現条件だけで同じ世界線になる', () => {
    const specimen = makeIncidentSpecimen(run, settings, defaultRegistry(), new Date('2026-01-01T00:00:00Z'));
    const { worldSeed, amplitude, interventions } = specimen.replay;
    expect(runWithNaming(WORLD, { worldSeed, amplitude, interventions }).stateHashes).toStrictEqual(run.stateHashes);
  });
});
