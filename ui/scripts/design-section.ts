/**
 * DESIGN_11.md の節番号（§11-N）の空きを調べ、重なった番号を付け替える。
 *   npm run section                     # 次の空き番号と、未マージのブランチが使っている番号
 *   npm run section -- --move <旧> <新>  # このブランチで足した行の節番号だけを付け替える
 * --no-fetch は origin の取得を省く。
 */
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const DESIGN = 'DESIGN_11.md';
/** 生成物は付け替えずに作り直す。 */
const GENERATED = ['docs/worldline/'];

export const headingNumbers = (text: string): number[] =>
  [...text.matchAll(/^#{2,4}\s+§?11-(\d+)/gm)].map((m) => Number(m[1]));

/** `git diff -U0` の出力から、追加された行番号（1始まり）をファイルごとに取る。 */
export function addedLines(diff: string): Map<string, number[]> {
  const out = new Map<string, number[]>();
  let file: string | null = null;
  for (const line of diff.split('\n')) {
    if (line.startsWith('+++ ')) file = line.startsWith('+++ b/') ? line.slice(6).replace(/\t$/, '') : null;
    const hunk = /^@@ -\S+ \+(\d+)(?:,(\d+))? @@/.exec(line);
    if (!hunk || file === null) continue;
    const start = Number(hunk[1]);
    const count = hunk[2] === undefined ? 1 : Number(hunk[2]);
    if (count) out.set(file, [...(out.get(file) ?? []), ...Array.from({ length: count }, (_, i) => start + i)]);
  }
  return out;
}

/** 指定した行だけ、§11-from（見出しは § なしも）を to にする。 */
export function renumber(text: string, lines: Iterable<number>, from: number, to: number) {
  const out = text.split('\n');
  let count = 0;
  for (const n of lines) {
    if (out[n - 1] === undefined) continue;
    out[n - 1] = out[n - 1].replace(new RegExp(`(§|^#{2,4}\\s+)11-${from}(?!\\d)`, 'g'), (_, prefix: string) => {
      count++;
      return `${prefix}11-${to}`;
    });
  }
  return { text: out.join('\n'), count };
}

const git = (...args: string[]) => execFileSync('git', ['-c', 'core.quotepath=false', ...args],
  { cwd: ROOT, encoding: 'utf-8', maxBuffer: 256 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });

/** 分岐点から後で、このブランチと作業ツリーが足した行。 */
function ownLines(): Map<string, number[]> {
  const base = git('merge-base', 'origin/main', 'HEAD').trim();
  const lines = addedLines(git('diff', '-U0', '--no-color', '--no-renames', base, '--'));
  for (const file of git('ls-files', '--others', '--exclude-standard').split('\n').filter(Boolean)) {
    const length = readFileSync(join(ROOT, file), 'utf-8').split('\n').length;
    lines.set(file, Array.from({ length }, (_, i) => i + 1));
  }
  return lines;
}

/** origin の未マージのブランチが、main にない番号を使っていないか。 */
function claimedElsewhere(main: Set<number>): [number, string[]][] {
  const claims = new Map<number, string[]>();
  const branches = git('for-each-ref', '--no-merged=origin/main', '--format=%(refname:short)', 'refs/remotes/origin')
    .split('\n').filter(Boolean);
  for (const branch of branches) {
    let text: string;
    try {
      text = git('show', `${branch}:${DESIGN}`);
    } catch {
      continue;
    }
    for (const n of new Set(headingNumbers(text))) {
      if (!main.has(n)) claims.set(n, [...(claims.get(n) ?? []), branch.replace(/^origin\//, '')]);
    }
  }
  return [...claims].sort(([a], [b]) => a - b);
}

export function main(argv: string[]): void {
  const { values, positionals } = parseArgs({
    args: argv, allowPositionals: true,
    options: { move: { type: 'boolean' }, 'no-fetch': { type: 'boolean' } },
  });
  if (!values['no-fetch']) git('fetch', '--quiet', '--prune', 'origin', '+refs/heads/*:refs/remotes/origin/*');
  const local = headingNumbers(readFileSync(join(ROOT, DESIGN), 'utf-8'));
  const main_ = new Set(headingNumbers(git('show', `origin/main:${DESIGN}`)));

  if (values.move) {
    const [from, to] = positionals.map(Number);
    if (positionals.length !== 2 || !Number.isInteger(from) || !Number.isInteger(to) || from === to) {
      throw new Error('usage: npm run section -- --move <旧番号> <新番号>');
    }
    if (local.includes(to) || main_.has(to)) throw new Error(`§11-${to} はすでに使われています`);
    let total = 0;
    for (const [file, lines] of ownLines()) {
      if (GENERATED.some((dir) => file.startsWith(dir))) continue;
      const path = join(ROOT, file);
      const { text, count } = renumber(readFileSync(path, 'utf-8'), lines, from, to);
      if (!count) continue;
      writeFileSync(path, text);
      total += count;
      console.log(`${file}: ${count} 箇所`);
    }
    console.log(total ? `§11-${from} → §11-${to}（${total} 箇所）` : `このブランチで足した行に §11-${from} はありません`);
    return;
  }
  if (positionals.length) throw new Error(`unknown argument: ${positionals.join(' ')}`);

  const duplicates = [...new Set(local.filter((n, i) => local.indexOf(n) !== i))];
  const claims = claimedElsewhere(main_);
  for (const [n, branches] of claims) console.log(`§11-${n}: main にはなく、${branches.join(', ')} が使用中`);
  if (duplicates.length) {
    console.log(`見出しが重複: ${duplicates.map((n) => `§11-${n}`).join(', ')}`);
    process.exitCode = 1;
  }
  console.log(`次の空き番号: §11-${Math.max(0, ...local, ...main_, ...claims.map(([n]) => n)) + 1}`);
}
