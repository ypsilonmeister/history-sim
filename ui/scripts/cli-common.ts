/** CLI の共通部品。ファイル I/O はここと各 CLI だけで行う（src/engine は node:* に依存しない）。 */
import type { ConfigValues } from '../src/engine/incident/types.ts';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fixed4, pyJsonIndent, type FloatKeys } from '../src/engine/integration/pyformat.ts';

export function configOverrides(text: string): Partial<ConfigValues> {
  const options = JSON.parse(text);
  if (!options || typeof options !== 'object' || Array.isArray(options))
    throw new Error('--config expects a JSON object');
  return options;
}

const data = (path: string) => fileURLToPath(new URL(`../../data/${path}`, import.meta.url));
export const DEFAULT_WORLD = data('integration/okehazama_world.json');
export const DEFAULT_REFERENCE = data('integration/okehazama_reference.json');
export const DEFAULT_PATTERNS = data('patterns/s0_patterns.json');
export const DEFAULT_EVAL_CASES = data('integration/naming_eval_cases.json');
export const DEFAULT_TRACE_TARGETS = data('integration/trace_targets.json');

/** npm run は ui/ へ移動するので、相対パスは呼び出し元を基準にする。 */
export const userPath = (path: string): string => resolve(process.env.INIT_CWD ?? process.cwd(), path);

function int(text: string): number {
  if (!/^\s*[+-]?\d+\s*$/.test(text)) throw new Error(`not an integer: '${text}'`);
  return Number(text);
}

/** "0:12"（半開区間）か "0,20,40"。 */
export function intList(text: string): number[] {
  if (!text.includes(':')) return text.split(',').map(int);
  const parts = text.split(':');
  if (parts.length !== 2) throw new Error(`bad range: '${text}'`);
  const [start, end] = parts.map(int);
  return Array.from({ length: Math.max(0, end - start) }, (_, i) => start + i);
}

export const readJson = (path: string): any => JSON.parse(readFileSync(path, 'utf-8'));

export const inputHashes = (paths: Record<string, string>): Record<string, string> =>
  Object.fromEntries(Object.entries(paths).map(([name, path]) =>
    [name, createHash('sha256').update(readFileSync(path)).digest('hex')]));

const sortKeys = (_key: string, value: unknown) => {
  if (typeof value === 'number' && !Number.isFinite(value)) throw new RangeError(`non-finite number: ${value}`);
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return value;
  return Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
};

export function emit(report: unknown, markdown: string, outJson?: string, outMd?: string): void {
  if (outJson) writeFileSync(userPath(outJson), `${JSON.stringify(report, sortKeys, 2)}\n`);
  if (outMd) writeFileSync(userPath(outMd), markdown);
  if (!outJson && !outMd) process.stdout.write(markdown);
}

/** 整数の欄は String、小数の欄は float で包んで渡す。欠落と null は "-"。 */
export const float = (value: number | null | undefined): string =>
  (value === null || value === undefined ? '-' : fixed4(value));

export const table = (headers: string[], rows: (string | number)[][]): string[] => [
  `| ${headers.join(' | ')} |`, `|${'---|'.repeat(headers.length)}`,
  ...rows.map((row) => `| ${row.join(' | ')} |`),
];

export const block = (value: unknown, isFloat?: FloatKeys): string[] =>
  ['```json', pyJsonIndent(value, isFloat), '```'];
