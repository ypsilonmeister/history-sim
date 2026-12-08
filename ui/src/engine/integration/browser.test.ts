/** node:* なしの完走と、IndexedDB への保存。npm test（Node）でも拾われるので DB の検証は実ブラウザだけで行う。 */
import { describe, expect, it } from 'vitest';
import { clearSpecimens, deleteSpecimen, isPersistent, listSpecimens, saveSpecimen } from '../../state/specimenDb.ts';
import { makeIncidentSpecimen } from '../../state/specimens.ts';
import { defaultRegistry } from '../naming/index.ts';
import { runWithNaming, WORLD } from './index.ts';

const settings = { worldSeed: 0, amplitude: 0, interventions: [] };
const run = runWithNaming(WORLD, settings);

describe('E2 統合の完走', () => {
  it('1560-05 から 1562-12 まで実行して命名つき年代記を作る', () => {
    expect([run.first, run.last, run.stateHashes.length]).toStrictEqual([18725, 18756, 32]);
    expect(run.namingReport!.matches.find((m) => m.resolution_state === 'accepted'))
      .toMatchObject({ pattern_id: 'pat-1560-okehazama', status: 'partial' });
  });
});

describe.skipIf(typeof indexedDB === 'undefined')('標本の IndexedDB 保存', () => {
  it('保存・一覧・復元・削除ができる', async () => {
    await clearSpecimens();
    const older = makeIncidentSpecimen(run, settings, defaultRegistry(), new Date('2026-01-01T00:00:00Z'));
    const newer = makeIncidentSpecimen(run, settings, defaultRegistry(), new Date('2026-02-01T00:00:00Z'));
    await saveSpecimen(older);
    await saveSpecimen(newer);
    expect(isPersistent()).toBe(true);
    const listed = await listSpecimens();
    expect(listed.map((s) => s.id)).toStrictEqual([newer.id, older.id]);
    expect(listed[0]).toStrictEqual(newer);
    // 保存した再現条件だけで同じ世界線になる
    const { worldSeed, amplitude, interventions } = listed[0].replay;
    expect(runWithNaming(WORLD, { worldSeed, amplitude, interventions }).stateHashes).toStrictEqual(run.stateHashes);
    await deleteSpecimen(newer.id);
    expect((await listSpecimens()).map((s) => s.id)).toStrictEqual([older.id]);
    await clearSpecimens();
    expect(await listSpecimens()).toStrictEqual([]);
  });
});
