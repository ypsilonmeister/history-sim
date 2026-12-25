/** Python の挙動を写すための最小限の道具。 */
import { sha256 } from '../sha256.ts';

/** Python の ValueError に対応する。 */
export class IncidentValueError extends Error {
  override name = 'IncidentValueError';
}

/** Python の KeyError に対応する。 */
export class MissingKeyError extends Error {
  override name = 'MissingKeyError';
}

/** Python の d[key]。欠落を undefined のまま先へ進めない。 */
export function req<T extends object, K extends keyof T & string>(obj: T, key: K): Exclude<T[K], undefined> {
  if (obj === null || typeof obj !== 'object' || !Object.hasOwn(obj, key)) throw new MissingKeyError(String(key));
  return obj[key] as Exclude<T[K], undefined>;
}

/** 安全整数でなければ例外。-0 は 0 にする。 */
export function safeInt(x: number): number {
  if (!Number.isSafeInteger(x)) throw new RangeError(`not a safe integer: ${x}`);
  return x || 0;
}

/** Python の a // b（b > 0 のみ）。 */
export function floorDiv(a: number, b: number): number {
  if (!Number.isSafeInteger(a) || !Number.isSafeInteger(b) || b <= 0) {
    throw new RangeError(`floorDiv: unsupported operands ${a}, ${b}`);
  }
  return Math.floor(a / b) || 0;
}

/** Python の str 比較（コードポイント順）。 */
export function compareStr(a: string, b: string): number {
  if (a === b) return 0;
  // 最初に違う符号単位がどちらもサロゲートより小さければ、符号単位の順がコードポイント順と同じ
  const shared = Math.min(a.length, b.length);
  let at = 0;
  while (at < shared && a.charCodeAt(at) === b.charCodeAt(at)) at++;
  if (at === shared) return a.length < b.length ? -1 : 1;
  const [p, q] = [a.charCodeAt(at), b.charCodeAt(at)];
  if (p < 0xd800 && q < 0xd800) return p < q ? -1 : 1;
  let i = 0;
  while (i < a.length && i < b.length) {
    const x = a.codePointAt(i)!;
    const y = b.codePointAt(i)!;
    if (x !== y) return x < y ? -1 : 1;
    i += x > 0xffff ? 2 : 1;
  }
  return Math.sign(a.length - b.length);
}

/** Python のタプル比較（同じ位置は同じ型であること）。 */
export function compareTuple(a: readonly (number | string)[], b: readonly (number | string)[]): number {
  for (let i = 0; i < a.length; i++) {
    const x = a[i];
    const y = b[i];
    if (x === y) continue;
    if (typeof x === 'string') return compareStr(x, y as string);
    return x < (y as number) ? -1 : 1;
  }
  return 0;
}

/** Python の sorted(d)。 */
export const sortedKeys = (obj: object): string[] => Object.keys(obj).sort(compareStr);

/** JSON 相当の値の Python 的な ==（dict はキー順を問わない）。 */
export function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const keys = Object.keys(a);
  if (keys.length !== Object.keys(b).length) return false;
  return keys.every((k) => Object.hasOwn(b, k)
    && deepEqual((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

const SHORT_ESCAPES: Record<string, string> = {
  '"': '\\"', '\\': '\\\\', '\n': '\\n', '\r': '\\r', '\t': '\\t', '\b': '\\b', '\f': '\\f',
};
const escapeChar = (c: string) => SHORT_ESCAPES[c] ?? `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`;

/** Python の json.dumps(value, sort_keys=True, ...)。数値は安全整数だけを扱う。 */
export function pyJson(value: unknown, { compact = false, ensureAscii = true } = {}): string {
  const itemSep = compact ? ',' : ', ';
  const keySep = compact ? ':' : ': ';
  // u フラグを付けないので、非 BMP 文字はサロゲートごとにエスケープされる（Python と同じ）
  const pattern = ensureAscii ? /[\\"]|[^ -~]/g : /[\u0000-\u001f\\"]/g;
  // 同じキーと ID が何度も出るので、書き出した形を控える
  const written = new Map<string, string>();
  const str = (s: string) => {
    let out = written.get(s);
    if (out === undefined) written.set(s, out = `"${s.replace(pattern, escapeChar)}"`);
    return out;
  };
  const dump = (v: unknown): string => {
    if (v === null) return 'null';
    if (typeof v === 'boolean') return v ? 'true' : 'false';
    if (typeof v === 'number') return String(safeInt(v));
    if (typeof v === 'string') return str(v);
    if (Array.isArray(v)) return `[${v.map(dump).join(itemSep)}]`;
    if (typeof v === 'object') {
      const o = v as Record<string, unknown>;
      return `{${sortedKeys(o).map((k) => str(k) + keySep + dump(o[k])).join(itemSep)}}`;
    }
    throw new TypeError(`not JSON serializable: ${typeof v}`);
  };
  return dump(value);
}

/** SHA-256(UTF-8)。孤立サロゲートは Python の encode と同じく拒否する（置換して黙って進めない）。 */
export function sha256Strict(text: string): Uint8Array {
  if (/[\ud800-\udfff]/u.test(text)) throw new IncidentValueError('lone surrogate cannot be encoded');
  return sha256(text);
}
