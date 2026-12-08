/** 報告を Python 版と同じ数値・表記にするための道具（和の丸め、float の整形、repr）。 */

/** CPython 3.12+ の sum()。float は Neumaier の補償加算になるので、素朴な加算とは末尾がずれる。 */
export function pySum(values: Iterable<number | boolean>): number {
  let sum = 0;
  let lost = 0;
  for (const value of values) {
    const x = Number(value);
    const next = sum + x;
    lost += Math.abs(sum) >= Math.abs(x) ? (sum - next) + x : (x - next) + sum;
    sum = next;
  }
  return lost && Number.isFinite(lost) ? sum + lost : sum;
}

export const mean = (values: (number | boolean)[]): number | null =>
  (values.length ? pySum(values) / values.length : null);

/** Python の f"{x:.4f}"。ちょうど中間の値は偶数へ丸める（toFixed は切り上げる）。 */
export function fixed4(x: number): string {
  const sign = x < 0 || Object.is(x, -0) ? '-' : '';
  const a = Math.abs(x);
  // 小数第4位でちょうど中間になる2進小数は j/32（j は奇数）だけ
  if (Number.isInteger(a * 32) && (a * 32) % 2 === 1) {
    let n = Math.floor(a * 10000);
    if (n % 2) n += 1;
    return `${sign}${Math.floor(n / 10000)}.${String(n % 10000).padStart(4, '0')}`;
  }
  return sign + a.toFixed(4);
}

/** Python の f"{x:+.4f}"。 */
export function signed4(x: number): string {
  const text = fixed4(x);
  return text.startsWith('-') ? text : `+${text}`;
}

/** Python の repr(float)。 */
export function floatRepr(x: number): string {
  if (!Number.isFinite(x)) throw new RangeError(`non-finite number in report: ${x}`);
  if (Object.is(x, -0)) return '-0.0';
  const a = Math.abs(x);
  if (a !== 0 && (a < 1e-4 || a >= 1e16)) {
    return x.toExponential().replace(/e([+-])(\d)$/, 'e$10$2');
  }
  const text = String(x);
  return text.includes('.') ? text : `${text}.0`;
}

/** floatKeys に挙げたキーの数値は float として表記する（JS は 1 と 1.0 を区別できない）。 */
export type FloatKeys = (key: string) => boolean;

/** Python の str(dict / list / bool / str / None)。引用符を含む文字列は扱わない。 */
export function pyRepr(value: unknown, isFloat: FloatKeys = () => false, key = ''): string {
  if (value === null || value === undefined) return 'None';
  if (typeof value === 'boolean') return value ? 'True' : 'False';
  if (typeof value === 'number') return isFloat(key) ? floatRepr(value) : String(value);
  if (typeof value === 'string') return `'${value}'`;
  if (Array.isArray(value)) return `[${value.map((v) => pyRepr(v, isFloat, key)).join(', ')}]`;
  return `{${Object.entries(value).map(([k, v]) => `'${k}': ${pyRepr(v, isFloat, k)}`).join(', ')}}`;
}

/** Python の json.dumps(value, ensure_ascii=False, indent=2)。キー順は保つ。 */
export function pyJsonIndent(value: unknown, isFloat: FloatKeys = () => false, key = '', depth = 0): string {
  if (typeof value === 'number') return isFloat(key) ? floatRepr(value) : String(value);
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  const array = Array.isArray(value);
  const entries = Object.entries(value);
  if (!entries.length) return array ? '[]' : '{}';
  const pad = '  '.repeat(depth + 1);
  const items = entries.map(([k, v]) =>
    pad + (array ? '' : `${JSON.stringify(k)}: `) + pyJsonIndent(v, isFloat, array ? key : k, depth + 1));
  return `${array ? '[' : '{'}\n${items.join(',\n')}\n${'  '.repeat(depth)}${array ? ']' : '}'}`;
}
