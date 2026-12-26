/**
 * 配布物から、世界データの調査メモ（meta の *note）を外す（Issue #314）。
 * エンジンも画面も読まないので、正本の data/ はそのままにして、ビルドのときだけ落とす。
 * テストと CLI（build ではない実行）は data/ をそのまま読む。
 */
import type { Plugin } from 'vite';

const WORLD_JSON = /\/data\/(national\/world_1560|owari\/world_1552|integration\/okehazama_world)\.json$/;
export const isNoteKey = (key: string): boolean => key === 'note' || key.endsWith('_note');

export function stripNotes<T extends { meta?: unknown }>(world: T): T {
  if (!world.meta || typeof world.meta !== 'object') return world;
  return { ...world, meta: Object.fromEntries(Object.entries(world.meta).filter(([key]) => !isNoteKey(key))) };
}

export const stripDataNotes = (): Plugin => ({
  name: 'history-sim:strip-data-notes',
  apply: 'build',
  enforce: 'pre',
  transform(code, id) {
    if (!WORLD_JSON.test(id.replaceAll('\\', '/'))) return null;
    return { code: JSON.stringify(stripNotes(JSON.parse(code))), map: null };
  },
});
