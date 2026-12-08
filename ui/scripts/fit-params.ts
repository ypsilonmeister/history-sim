/** 汎用パラメータの決定論的フィッティング（DESIGN.md §10・§11-12）。AI 不要。npm run fit -- [引数] */
import { parseArgs } from 'node:util';
import { fitParameters, METRICS, type FitReport } from '../src/engine/integration/fitting.ts';
import { pyRepr } from '../src/engine/integration/pyformat.ts';
import { validateReference } from '../src/engine/integration/referenceFacts.ts';
import { parseTraceTargets } from '../src/engine/integration/trace.ts';
import { buildRegistry } from '../src/engine/naming/index.ts';
import {
  DEFAULT_PATTERNS, DEFAULT_REFERENCE, DEFAULT_TRACE_TARGETS, DEFAULT_WORLD, emit, float, inputHashes, intList,
  readJson, table, userPath,
} from './cli-common.ts';

type Report = FitReport & { inputs_sha256: Record<string, string> };

const CURVE_KEYS = [
  'exact_rate', 'partial_rate', 'naming_rate_score', 'series_alignment_score', 'final_state_alignment_score',
  'branch_diversity_score',
];

function markdown(report: Report): string {
  const { baseline: base, best } = report;
  const lines = ['# パラメーターフィッティング', '',
    `mode=${report.mode} rounds=${report.rounds} weights=${pyRepr(report.weights, () => true)}`,
    `train=${pyRepr(report.train_seeds)} eval=${pyRepr(report.eval_seeds)}`
    + ` amplitudes=${pyRepr(report.amplitudes)}`, '', '## 解釈', ''];
  lines.push(...report.interpretation.map((s) => `- ${s}`));
  lines.push('', '## ベースラインとベスト', '');
  lines.push(...table(['パラメータ', 'ベースライン', 'ベスト'],
    Object.entries(base.params).map(([n, v]) => [n, v, best.params[n]])));
  lines.push('', ...table(['指標', 'base train', 'best train', 'base eval', 'best eval'],
    METRICS.map((m) => [m, float(base.train[m]), float(best.train[m]), float(base.eval[m]), float(best.eval[m])])));
  lines.push('', `過適合ギャップ（train - eval）: ${float(report.overfit_gap)}`,
    '', '## 振幅カーブ（ベスト、eval シード）', '');
  const curve = best.eval.by_amplitude;
  lines.push(...table(['振幅', ...CURVE_KEYS], curve
    ? [...new Set(report.amplitudes)].map((a) => [a, ...CURVE_KEYS.map((k) => float(curve[String(a)][k]))])
    : []));
  lines.push('', '## 1変数感度（ベストからの Δ、train）', '');
  lines.push(...table(['パラメータ', '値', ...METRICS],
    Object.entries(report.sensitivity).flatMap(([n, rows]) =>
      rows.map((row) => [n, row.value, ...METRICS.map((m) => float(row.delta[m]))]))));
  if (report.warnings.length) lines.push('', '## 警告', '', ...report.warnings.map((s) => `- ${s}`));
  lines.push('', '## 未検証の範囲', '', ...report.unverified_scope.map((s) => `- ${s}`));
  lines.push('', '## 入力 SHA-256', '', ...Object.entries(report.inputs_sha256).map(([k, v]) => `- ${k}: ${v}`));
  return `${lines.join('\n')}\n`;
}

export function main(argv: string[]): void {
  const { values } = parseArgs({
    args: argv,
    options: {
      world: { type: 'string' }, reference: { type: 'string' }, patterns: { type: 'string' },
      'trace-targets': { type: 'string' }, 'search-space': { type: 'string' }, amplitudes: { type: 'string', default: '0,10,20,40,80' },
      'train-seeds': { type: 'string', default: '0:12' }, 'eval-seeds': { type: 'string', default: '100:112' },
      mode: { type: 'string', default: 'coordinate' }, 'w-series': { type: 'string', default: '0.4' },
      'w-state': { type: 'string', default: '0.4' }, 'w-diversity': { type: 'string', default: '0.2' },
      'w-naming': { type: 'string', default: '0.0' }, 'out-json': { type: 'string' }, 'out-md': { type: 'string' },
    },
  });
  const path = (value: string | undefined, fallback: string) => (value ? userPath(value) : fallback);
  const paths: Record<string, string> = {
    world: path(values.world, DEFAULT_WORLD),
    reference: path(values.reference, DEFAULT_REFERENCE),
    patterns: path(values.patterns, DEFAULT_PATTERNS),
    trace_targets: path(values['trace-targets'], DEFAULT_TRACE_TARGETS),
  };
  if (values['search-space']) paths.search_space = userPath(values['search-space']);
  const weight = (text: string) => (text.trim() === '' ? NaN : Number(text));
  const report: Report = {
    ...fitParameters(readJson(paths.world), validateReference(readJson(paths.reference)), {
      registry: buildRegistry(readJson(paths.patterns)),
      traceTargets: parseTraceTargets(readJson(paths.trace_targets)),
      searchSpace: paths.search_space ? readJson(paths.search_space) : null,
      trainSeeds: intList(values['train-seeds']!),
      evalSeeds: intList(values['eval-seeds']!),
      amplitudes: intList(values.amplitudes!),
      mode: values.mode!,
      weights: {
        series: weight(values['w-series']!), state: weight(values['w-state']!),
        diversity: weight(values['w-diversity']!), naming: weight(values['w-naming']!),
      },
    }),
    inputs_sha256: inputHashes(paths),
  };
  emit(report, markdown(report), values['out-json'], values['out-md']);
}
