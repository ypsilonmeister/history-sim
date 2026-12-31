/** 数値の一般設定を既定・単独変更・複数変更の順に並べる。設定固有の制約は呼び出し側で検査する。 */
export function parameterGrid(axes: string[], defaults: Record<string, unknown>, maxRuns: number) {
  if (!axes.length) throw new Error('expected at least one axis (KEY=1,2,3)');
  if (!Number.isSafeInteger(maxRuns) || maxRuns < 1) throw new Error('maxRuns must be a positive safe integer');

  const candidates = new Map<string, number[]>();
  let size = 1;
  for (const axis of axes) {
    const match = /^([A-Z][A-Z0-9_]*)=(-?\d+(?:,-?\d+)*)$/.exec(axis);
    if (!match) throw new Error(`expected KEY=1,2,3: ${axis}`);
    const [, key, list] = match;
    if (candidates.has(key)) throw new Error(`duplicate axis: ${key}`);
    if (!Object.hasOwn(defaults, key)) throw new Error(`unknown config key: ${key}`);
    const base = defaults[key];
    const values = list.split(',').map(Number);
    if (typeof base !== 'number' || !Number.isSafeInteger(base) || !values.every(Number.isSafeInteger)) {
      throw new Error(`${key}: expected safe integers for default and candidates`);
    }
    const unique = [...new Set([base, ...values])].sort((a, b) => a - b);
    size *= unique.length;
    if (size > maxRuns) throw new Error(`grid exceeds ${maxRuns} runs including defaults`);
    candidates.set(key, unique);
  }

  // 直積の通し番号を各軸の桁に分ける。隣接点はその桁だけを ±1 した番号。
  const keys = [...candidates.keys()].sort();
  const rows = Array.from({ length: size }, (_, id) => {
    const settings: Record<string, number> = {};
    const neighbors: number[] = [];
    let stride = 1;
    for (const key of keys) {
      const values = candidates.get(key)!;
      const digit = Math.floor(id / stride) % values.length;
      if (values[digit] !== defaults[key]) settings[key] = values[digit];
      if (digit > 0) neighbors.push(id - stride);
      if (digit + 1 < values.length) neighbors.push(id + stride);
      stride *= values.length;
    }
    return { id, settings, neighbors, changes: Object.keys(settings).length };
  });
  rows.sort((a, b) => a.changes - b.changes || a.id - b.id);
  const index: number[] = [];
  rows.forEach(({ id }, i) => { index[id] = i; });
  const points = rows.map(({ settings, neighbors }) => ({
    settings, neighbors: neighbors.map((id) => index[id]).sort((a, b) => a - b),
  }));
  return { keys, points };
}
