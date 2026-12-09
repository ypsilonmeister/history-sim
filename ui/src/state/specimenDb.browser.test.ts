/** IndexedDB への標本の保存（L3。実ブラウザだけで検証する。世界は走らせず fixture から標本を作る）。 */
import { describe, expect, it, vi } from 'vitest';
import { defaultRegistry } from '../engine/naming/index.ts';
import { EMPTY_RESULT } from '../test-fixtures/uiState.ts';
import { clearSpecimens, deleteSpecimen, isPersistent, listSpecimens, saveSpecimen } from './specimenDb.ts';
import { makeIncidentSpecimen } from './specimens.ts';

const settings = { worldSeed: 0, amplitude: 0, interventions: [] };
const run = EMPTY_RESULT;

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
    await deleteSpecimen(newer.id);
    expect((await listSpecimens()).map((s) => s.id)).toStrictEqual([older.id]);
    await clearSpecimens();
    expect(await listSpecimens()).toStrictEqual([]);
  });

  it('書き込みに失敗した標本が残る間は、再読込しても非永続のまま', async () => {
    await clearSpecimens();
    const lost = makeIncidentSpecimen(run, settings, defaultRegistry(), new Date('2026-01-01T00:00:00Z'));
    const kept = makeIncidentSpecimen(run, settings, defaultRegistry(), new Date('2026-02-01T00:00:00Z'));
    const put = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(() => {
      throw new DOMException('full', 'QuotaExceededError');
    });
    try {
      expect(await saveSpecimen(lost)).toBe(false);
    } finally {
      put.mockRestore();
    }
    expect((await listSpecimens()).map((s) => s.id)).toStrictEqual([lost.id]);
    expect(isPersistent()).toBe(false);
    // 後から成功した保存は「保存できた」と返すが、一時保存が残る限り警告は出し続ける
    expect(await saveSpecimen(kept)).toBe(true);
    expect(isPersistent()).toBe(false);
    await deleteSpecimen(lost.id);
    expect(isPersistent()).toBe(true);
    await clearSpecimens();
  });
});
