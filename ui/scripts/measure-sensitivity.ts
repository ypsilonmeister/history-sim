/**
 * 感度（勾配）の計測（Issue #133、DESIGN_11 §11-73）。観測だけで、合否には使わない。
 * 使い方: npm run sensitivity -- [--shard i/n] [--out-json <path>] [--out-md <path>]
 *         npm run sensitivity -- --merge a.json,b.json [--out-json <path>] [--out-md <path>]
 */
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { getWorld } from '../src/data/worlds.ts';
import { monthIndex, RULE_VERSION } from '../src/engine/incident/index.ts';
import { compareStr } from '../src/engine/incident/pycompat.ts';
import {
  marginDistribution, runCase, runPoint, validateCaseFile,
  type CaseFile, type CaseResult, type PointResult, type SensitivityCase,
} from '../src/engine/integration/sensitivity.ts';
import { emit, readJson, table, userPath } from './cli-common.ts';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const CASES = 'data/national/sensitivity_cases.json';
const INPUTS = ['data/national/world_1560.json', CASES];

interface Report {
  conditions: {
    world: string; rule_version: string; period: string; seed: number; amplitude: number;
    fingerprints: Record<string, string>;
  };
  baseline: ReturnType<typeof marginDistribution>;
  results: CaseResult[];
}

const sources = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
  const path = join(dir, e.name);
  if (e.isDirectory()) return sources(path);
  return e.name.endsWith('.ts') && !e.name.endsWith('.test.ts') ? [path] : [];
});

const digest = (paths: string[]): string => {
  const hash = createHash('sha256');
  for (const path of paths) hash.update(readFileSync(path));
  return hash.digest('hex').slice(0, 12);
};

/** monthIndex（年×12＋月）の逆。 */
const month = (idx: number): string => `${Math.floor((idx - 1) / 12)}-${String(((idx - 1) % 12) + 1).padStart(2, '0')}`;

function measure(file: CaseFile, shard: string | undefined): Report {
  const def = getWorld(file.world);
  if (!def) throw new Error(`unknown world: ${file.world}`);
  validateCaseFile(file, def.world);
  const [index, count] = (shard ?? '1/1').split('/').map(Number);
  if (!Number.isInteger(index) || !Number.isInteger(count) || index < 1 || index > count) {
    throw new Error(`bad --shard: ${shard}`);
  }
  const base = runPoint(def.world, {}, file.start, file.end, file.seed, file.amplitude);
  const engine = sources(join(ROOT, 'ui/src/engine'))
    .sort((a, b) => compareStr(relative(ROOT, a), relative(ROOT, b)));
  return {
    conditions: {
      world: file.world, rule_version: RULE_VERSION,
      period: `${month(monthIndex(...file.start))}〜${month(monthIndex(...file.end))}`,
      seed: file.seed, amplitude: file.amplitude,
      fingerprints: {
        ...Object.fromEntries(INPUTS.map((name) => [name, digest([join(ROOT, name)])])),
        'ui/src/engine/**/*.ts（*.test.ts を除く）': digest(engine),
      },
    },
    baseline: marginDistribution(base.margins),
    results: file.cases.filter((_, i) => i % count === index - 1)
      .map((c) => runCase(file, c, def.world, {}, base)),
  };
}

function merge(file: CaseFile, paths: string[]): Report {
  const [first, ...rest] = paths.map((p) => readJson(userPath(p)) as Report);
  for (const other of rest) {
    for (const key of ['conditions', 'baseline'] as const) {
      // 書き出した JSON はキーが並べ替わるので、内容で比べる
      const canonical = (v: unknown) => JSON.stringify(v, (_, x) =>
        (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort()) : x));
      if (canonical(other[key]) !== canonical(first[key])) throw new Error(`shards differ in ${key}`);
    }
  }
  const results = [first, ...rest].flatMap((r) => r.results);
  const ordered = file.cases.map((c) => {
    const found = results.filter((r) => r.id === c.id);
    if (found.length !== 1) throw new Error(`${c.id}: ${found.length} results`);
    return found[0];
  });
  return { ...first, results: ordered };
}

const signed = (v: number) => (v > 0 ? `+${v}` : String(v));

function pointCell(p: PointResult): string {
  if (p.status === 'out_of_range') return `範囲外（${p.input}）`;
  if (p.changed_from_base !== undefined) return `差 ${p.changed_from_base}/${p.records}`;
  return `${p.value === null ? '記録なし' : signed(p.value)}${p.died === undefined ? '' : p.died ? '†' : ''}`;
}

/** 隣り合う組の差と、予想の向きとの一致。 */
function direction(c: SensitivityCase, r: CaseResult) {
  return r.pairs.map((pair) => {
    const a = r.points.find((p) => p.k === pair.from)!;
    const b = r.points.find((p) => p.k === pair.to)!;
    const span = `${signed(pair.from)}→${signed(pair.to)}`;
    if (c.expected === '0') {
      return { span, delta: '-', agree: a.changed_from_base === 0 && b.changed_from_base === 0 ? '一致' : '不一致' };
    }
    if (a.value === null || b.value === null) return { span, delta: '-', agree: '-' };
    const delta = b.value - a.value;
    const agree = delta === 0 ? '不動' : (delta > 0) === (c.expected === '+') ? '一致' : '逆';
    return { span, delta: signed(delta), agree };
  });
}

function signFlips(r: CaseResult): string {
  const out = r.points.slice(1).flatMap((b, i) => {
    const a = r.points[i];
    return a.value !== null && b.value !== null && (a.value >= 0) !== (b.value >= 0)
      ? [`${signed(a.k)}→${signed(b.k)}`] : [];
  });
  return out.join(', ') || 'なし';
}

export function render(file: CaseFile, report: Report): string {
  const cases = new Map(file.cases.map((c) => [c.id, c]));
  const { conditions: k } = report;
  const lines = [
    '## 実行条件', '',
    `- 世界: \`${k.world}\`、\`RULE_VERSION\` \`${k.rule_version}\`、期間 ${k.period}、シード ${k.seed}、振幅 ${k.amplitude}、介入なし`,
    // 分割して書き出した JSON はキーが並べ替わるので、出力順はキー順に固定する
    ...Object.entries(k.fingerprints).sort(([x], [y]) => compareStr(x, y)).map(([name, hash]) => `- 入力 \`${name}\`: \`${hash}\``),
    '', '## ケース×5点の注目 margin', '',
    '† は注目する人物がその月までに死んだ点。C01 の欄は「基準点と違う記録の数/その月の記録数」。', '',
    ...table(['ID', '入力', '一段', '予想', '既見', '−2', '−1', '0', '+1', '+2', '符号の反転'], report.results.map((r) => {
      const c = cases.get(r.id)!;
      return [c.id, `${c.label}（基準 ${r.points.find((p) => p.k === 0)!.input}）`, c.step, c.expected,
        c.prior_observation, ...r.points.map(pointCell), signFlips(r)];
    })),
    '', '## 一段ごとの差と向き', '',
    ...table(['ID', '−2→−1', '−1→0', '0→+1', '+1→+2'], report.results.map((r) => {
      const by = new Map(direction(cases.get(r.id)!, r).map((d) => [d.span, `${d.delta} ${d.agree}`]));
      return [r.id, ...['-2→-1', '-1→0', '0→+1', '+1→+2'].map((s) => by.get(s) ?? '範囲外')];
    })),
    '', '## 基準点の margin の分布（種類ごとに単位が違う）', '',
    ...table(['種類', '記録', '値なし', '負', '0以上', '絶対値≤5', '絶対値≤25', '絶対値の中央値'], report.baseline.map((d) => [
      d.kind, d.records, d.without_value, d.negative, d.non_negative, d.within_5, d.within_25, d.median_abs ?? '-'])),
    '', '## 組ごとの判別', '',
    '大変化の欄は、到達できた辺の種類ごとの件数（causal / state / 届かない）。', '',
    ...table(['ID', '組', '判別', '最初の分岐月', '閾値越え', '期末支配の差', 'ずれた地域×月', '断絶の差', '当主戦死の差',
      'causal/state/なし', 'margin 変化/比較', '片側のみ', 'confounded'],
    report.results.flatMap((r) => r.pairs.map((p) => {
      const n = (type: string) => p.major.filter((m) => m.type === type);
      const reached = (by: string) => p.major.filter((m) => m.reached === by).length;
      return [r.id, `${signed(p.from)}→${signed(p.to)}`, p.verdict, p.divergence === null ? '-' : month(p.divergence),
        p.crossings.length, n('controller').length, p.control_region_months,
        n('gone').map((m) => m.id).join(', ') || '-', n('head_death').map((m) => m.id).join(', ') || '-',
        `${reached('causal')}/${reached('state')}/${reached('none')}`,
        `${p.margins.changed}/${p.margins.compared}`, p.margins.one_sided, p.margins.confounded];
    }))),
    '',
  ];
  return `${lines.join('\n')}\n`;
}

export function main(argv: string[]): void {
  const { values } = parseArgs({
    args: argv,
    options: {
      shard: { type: 'string' }, merge: { type: 'string' }, 'out-json': { type: 'string' }, 'out-md': { type: 'string' },
    },
  });
  const file = readJson(join(ROOT, CASES)) as CaseFile;
  const report = values.merge ? merge(file, values.merge.split(',')) : measure(file, values.shard);
  emit(report, render(file, report), values['out-json'], values['out-md']);
}
