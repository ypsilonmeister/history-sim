/**
 * L4（統合）用の実走行キャッシュ。`vitest.integration.config.ts` は isolate:false・ファイル直列なので、
 * 同じワーカー内の全テストファイルでこのモジュールが共有され、同一キーの実行は 1 回だけ計算される。
 *
 * - 返すのは共有オブジェクト。テスト側は結果を破壊的に変更しないこと（変更するなら structuredClone してから）。
 * - fitParameters は決定論を検査するテストがあるのでキャッシュしない。
 * - onRuns など関数を渡す呼び出しはキャッシュしない（副作用が目的のため）。
 */
import { evaluateFourAxes as evaluateFourAxesRaw } from '../engine/integration/gates.ts';
import { runWithNaming as runWithNamingRaw } from '../engine/integration/runner.ts';

export { fitParameters } from '../engine/integration/fitting.ts';

const ids = new WeakMap<object, number>();
let nextId = 0;
const idOf = (o: object) => {
  if (!ids.has(o)) ids.set(o, ++nextId);
  return ids.get(o)!;
};

export const memoStats = { hits: 0, misses: 0 };

function memo<A extends [object, ...unknown[]], R>(tag: string, fn: (...a: A) => R, idArgs: string[]) {
  const cache = new Map<string, R>();
  return (...args: A): R => {
    let cacheable = true;
    const key = JSON.stringify(args, function (this: unknown, k, v) {
      if (typeof v === 'function') { cacheable = false; return undefined; }
      // 巨大な参照オブジェクトは同一性で区別する
      if (v && typeof v === 'object' && (this === args ? idArgs.includes(k) : k === 'registry')) return `#${idOf(v)}`;
      return v;
    });
    if (!cacheable) return fn(...args);
    const hit = cache.get(tag + key);
    if (hit !== undefined) { memoStats.hits += 1; return hit; }
    memoStats.misses += 1;
    const result = fn(...args);
    cache.set(tag + key, result);
    return result;
  };
}

export const runWithNaming = memo('run', runWithNamingRaw, ['0']);
export const evaluateFourAxes = memo('gate', evaluateFourAxesRaw, ['0', '1']);
