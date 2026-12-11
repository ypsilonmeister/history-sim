/** 4軸ゲートの実測レポート（DESIGN.md §11-3）。npm run gates -- [引数] */
import { gateFailures, GATE_DEFAULTS } from '../src/integration/gateDefaults.ts';
import { writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { deathTables } from '../src/engine/integration/deaths.ts';
import { evaluateFourAxes, mergeEvalCases, parseNamingEvalCases, type GateReport } from '../src/engine/integration/gates.ts';
import { pyRepr } from '../src/engine/integration/pyformat.ts';
import { checkReferenceFacts, validateReference } from '../src/engine/integration/referenceFacts.ts';
import { assignTargets, parseTraceTargets, type TraceReport } from '../src/engine/integration/trace.ts';
import { IncidentConfig } from '../src/engine/incident/index.ts';
import { compareStr } from '../src/engine/incident/pycompat.ts';
import { buildRegistry, mergePatternData } from '../src/engine/naming/index.ts';
import {
  block, DEFAULT_EVAL_CASES, DEFAULT_PATTERNS, DEFAULT_REFERENCE, DEFAULT_TRACE_TARGETS, DEFAULT_WORLD, emit, float,
  inputHashes, intList, readJson, table, userPath,
} from './cli-common.ts';

export type Report = GateReport & {
  inputs_sha256: Record<string, string>;
  /** --config で渡した上書きと、実際に使った全定数 */
  config_overrides?: Record<string, unknown>;
  config?: Record<string, unknown>;
  death_tables?: ReturnType<typeof deathTables>;
};

function deathSection(tables: ReturnType<typeof deathTables>): string[] {
  return tables.flatMap((t) => [
    '', `## 戦死率表: ${t.fact_id}`, '',
    `- 対象=${t.person} 理由=${t.reasons.join(',')} 窓=${t.window[0]}..${t.window[1]}`, '',
    ...table(['振幅', 'run', '窓内', '全期間', '戦死者', 'succession', 'succession_unknown', 'faction_extinct'],
      t.rows.map((r) => [r.amplitude, r.scored_runs, r.window_death_runs, r.person_death_runs, r.battle_deaths,
        r.succession, r.succession_unknown, r.faction_extinct])),
  ]);
}

function traceSection(trace: TraceReport, amplitudes: number[]): string[] {
  const zero = trace.amplitude_zero;
  const columns = amplitudes.map((a) => `振幅${a}`);
  const rate = (a: number, id: string) => trace.by_amplitude[String(a)][id];
  // 値は「exact / partial 以上」か equivalent。合否は振幅0だけで出す
  const cell = (a: number, id: string) => {
    const r = rate(a, id);
    return zero.targets[id].tier === 'equivalent' ? float(r.equivalent_rate)
      : `${float(r.exact_rate)} / ${float(r.partial_or_better_rate)}`;
  };
  return ['', '### イベント別トレース率', '',
    `- amplitude_zero.passed: **${pyRepr(zero.passed)}**（分母 ${trace.denominator}件）`,
    '- exact・partial 目標は「exact 率 / partial 以上の率」、equivalent 目標は equivalent 率', '',
    ...table(['出来事', '目標段位', '振幅0の合否', ...columns], Object.entries(zero.targets).map(([id, t]) =>
      [id, t.tier, t.passed ? '成立' : '未達', ...amplitudes.map((a) => cell(a, id))])),
    '', ...table(['subsumed（達成数に含めない）', '親', ...columns], Object.entries(trace.subsumed).map(([id, s]) =>
      [id, s.parent, ...amplitudes.map((a) => float(s.by_amplitude[String(a)]))])),
    '', ...table(['excluded', '理由'], Object.entries(trace.excluded).map(([id, reason]) => [id, reason]))];
}

export function markdown(report: Report): string {
  const { generation, world } = report;
  const gate = generation.amplitude_zero_exact_gate;
  const lines = ['# 4軸ゲート実測', '', `seeds=${pyRepr(report.seeds)} amplitudes=${pyRepr(report.amplitudes)}`, '',
    '## (a) 生成の妥当性', '',
    `- amplitude_zero_exact_gate.passed: **${pyRepr(gate.passed)}** — ${gate.reason}`, ''];
  // JS のオブジェクトは整数キーを昇順にするので、指定順は amplitudes から取る
  const amplitudes = [...new Set(report.amplitudes)];
  const entries = amplitudes.map((a) => generation.by_amplitude[String(a)]);
  lines.push(...table(['振幅', 'run', '系列一致', '期末一致', 'exact', 'partial', 'contested'],
    entries.map((e, i) => [amplitudes[i], e.scored_runs, float(e.series_alignment_score),
      float(e.final_state_alignment_score), float(e.naming?.exact_rate), float(e.naming?.partial_rate),
      float(e.naming?.contested_rate)])));
  const facts = [...new Set(entries.flatMap((e) => Object.keys(e.reference_fact_rates ?? {})))].sort(compareStr);
  lines.push('', ...table(['参照事実', ...amplitudes.map((a) => `振幅${a}`)],
    facts.map((k) => [k, ...entries.map((e) => float(e.reference_fact_rates?.[k]))])));
  lines.push(...traceSection(generation.trace, amplitudes));
  const b = report.classification;
  const ratios = (key: string) => key === 'precision' || key === 'recall';
  lines.push('', '## (b) 命名器の分類性能', '',
    `- cases=${b.case_count} ${pyRepr(b.categories)}`,
    `- exact: ${pyRepr(b.exact, ratios)}`, `- misclassified=${b.misclassified}`, '');
  lines.push(...table(['期待\\実際', ...Object.keys(b.confusion)],
    Object.entries(b.confusion).map(([e, row]) => [e, ...Object.values(row)])));
  const cf = world.counterfactual;
  lines.push('', '## (c) 世界の妥当性', '',
    `- invariant_violation_count: ${world.invariant_violation_count}`,
    `- counterfactual.passed: ${pyRepr(cf.passed)}（直後差 ${pyRepr(cf.immediate_state_diff_ok)}`
    + ` ${cf.immediate_diffs.length}件、二次効果 ${pyRepr(cf.secondary_effect_ok)}`
    + ` ${pyRepr(cf.secondary_effect_categories)}）`,
    `- anonymous_control_amp0_identical: ${pyRepr(world.anonymous_control_amp0_identical)}`,
    `- time_shift_amp0_identical: ${pyRepr(world.time_shift_amp0_identical)}`, '');
  lines.push(...block(world.anonymous_control_amp_gt0_note, (key) => key.includes('.')));
  lines.push('', '## (d) 決定性と非干渉', '');
  lines.push(...Object.entries(report.determinism).map(([k, v]) => `- ${k}: ${pyRepr(v)}`));
  lines.push('', '## 未検証の範囲', '', ...report.unverified_scope.map((s) => `- ${s}`));
  if (report.config_overrides) {
    lines.push('', '## 定数の上書き（--config）', '', ...Object.entries(report.config_overrides).map(([k, v]) => `- ${k}: ${pyRepr(v)}`));
  }
  lines.push('', '## 入力 SHA-256', '', ...Object.entries(report.inputs_sha256).map(([k, v]) => `- ${k}: ${v}`));
  if (report.death_tables) lines.push(...deathSection(report.death_tables));
  return `${lines.join('\n')}\n`;
}

export function main(argv: string[]): void {
  const { values } = parseArgs({
    args: argv,
    options: {
      world: { type: 'string' }, reference: { type: 'string' }, patterns: { type: 'string' },
      'eval-cases': { type: 'string' }, 'trace-targets': { type: 'string' }, seeds: { type: 'string', default: GATE_DEFAULTS.seeds },
      amplitudes: { type: 'string', default: GATE_DEFAULTS.amplitudes }, deaths: { type: 'boolean', default: false },
      'extra-patterns': { type: 'string' }, 'extra-eval-cases': { type: 'string' },
      config: { type: 'string' }, 'out-json': { type: 'string' }, 'out-md': { type: 'string' }, 'out-runs': { type: 'string' }, check: { type: 'boolean', default: false },
    },
  });
  const path = (value: string | undefined, fallback: string) => (value ? userPath(value) : fallback);
  const paths = {
    world: path(values.world, DEFAULT_WORLD),
    reference: path(values.reference, DEFAULT_REFERENCE),
    patterns: path(values.patterns, DEFAULT_PATTERNS),
    eval_cases: path(values['eval-cases'], DEFAULT_EVAL_CASES),
    trace_targets: path(values['trace-targets'], DEFAULT_TRACE_TARGETS),
  };
  // 追加ファイルは指定したときだけ読み、ハッシュを記録する
  const extra: Record<string, string> = {};
  if (values['extra-patterns']) extra.extra_patterns = userPath(values['extra-patterns']);
  if (values['extra-eval-cases']) extra.extra_eval_cases = userPath(values['extra-eval-cases']);
  // 上書きは Partial<ConfigValues>。未知のキーは IncidentConfig の構築時に例外になる
  if (values.config) extra.config = userPath(values.config);
  const overrides = extra.config ? readJson(extra.config) as Record<string, number> : null;
  const config = overrides ? new IncidentConfig(overrides) : undefined;
  const reference = validateReference(readJson(paths.reference));
  let patterns = readJson(paths.patterns);
  if (extra.extra_patterns) patterns = mergePatternData(patterns, readJson(extra.extra_patterns));
  let cases = readJson(paths.eval_cases);
  if (extra.extra_eval_cases) cases = mergeEvalCases(cases, readJson(extra.extra_eval_cases));
  const traceTargets = parseTraceTargets(readJson(paths.trace_targets));
  const seeds = intList(values.seeds!);
  const amplitudes = intList(values.amplitudes!);
  let deaths: ReturnType<typeof deathTables> | undefined;
  const report: Report = {
    ...evaluateFourAxes(readJson(paths.world), reference, {
      registry: buildRegistry(patterns),
      classificationCases: parseNamingEvalCases(cases),
      seeds, amplitudes, traceTargets, config,
      onRuns: (runs) => {
        if (values.deaths) deaths = deathTables(runs, reference);
        if (values['out-runs']) {
          const rows = [...runs].flatMap(([amplitude, results]) => results.map((run, index) => {
            const assignments = Object.entries(assignTargets(run, traceTargets));
            return {
              amplitude, seed: seeds[index],
              aborted: run.abortedOnInvariantViolation,
              trace: Object.fromEntries(assignments.map(([id, a]) => [id, a.passed])),
              trace_assignments: Object.fromEntries(assignments.map(
                ([id, { exact, partial_or_better, passed }]) => [id, { exact, partial_or_better, passed }],
              )),
              controllers: Object.fromEntries(Object.entries(run.seriesStates).map(([month, state]) => [
                month, Object.fromEntries(Object.entries(state.regions).map(([id, r]) => [id, r.controller])),
              ])),
              facts: checkReferenceFacts(run.chronicle, reference, (month) => run.timeline.getStateAtMonth(month)),
            };
          }));
          writeFileSync(userPath(values['out-runs']), JSON.stringify(rows, null, 2) + '\n');
        }
      },
    }),
    inputs_sha256: inputHashes({ ...paths, ...extra }),
  };
  if (config) {
    report.config_overrides = overrides!;
    report.config = { ...config };
  }
  if (deaths) report.death_tables = deaths;
  emit(report, markdown(report), values['out-json'], values['out-md']);
  if (values.check) {
    const failed = gateFailures(report);
    if (failed.length > 0) {
      console.error(`ゲート不合格: ${failed.join(', ')}`);
      process.exitCode = 1;
    }
  }
}
