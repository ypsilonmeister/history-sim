/**
 * 4軸ゲートの合否を検査する。GATES_OUT=<dir> があれば、同じ report を gates-*.md として書き出す（CI の成果物）。
 *
 * 桶狭間版は `npm run gates` と同じ既定値（GATE_DEFAULTS）で回す。全国版は PR では2シード×振幅0・20に絞り、
 * 既定値（20シード×5振幅）は GATES_FULL=1 の定期実行のレポートにする（Issue #162、2026-12-16 裁定）。
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { mergeEvalCases, parseNamingEvalCases } from '../engine/integration/gates.ts';
import { validateReference } from '../engine/integration/referenceFacts.ts';
import { parseTraceTargets } from '../engine/integration/trace.ts';
import { buildRegistry, mergePatternData } from '../engine/naming/index.ts';
import { inputHashes, intList, readJson } from '../../scripts/cli-common.ts';
import { markdown, type Report } from '../../scripts/report-gates.ts';
import { GATE_DEFAULTS, gateFailures } from './gateDefaults.ts';
import { evaluateFourAxes, memoStats } from './realRuns.ts';

const data = (p: string) => fileURLToPath(new URL(`../../../data/${p}`, import.meta.url));
const OUT = process.env.GATES_OUT;
const FULL = process.env.GATES_FULL === '1';
/** PR で回す全国版の範囲。振幅0はシードに依らないので、シードは決定性の比較に要る2本だけ。 */
const NATIONAL_PR = { seeds: '0,1', amplitudes: '0,20' } as const;

/** 受け入れ線は1567-12までなので、延長分（〜1573-12）は走らせずに実行を切る（#101、DESIGN.md §11）。 */
const ACCEPTED_PERIOD_END: [number, number] = [1567, 12];

const cut = (world: any) => {
  if (world.period.end[0] * 12 + world.period.end[1] > ACCEPTED_PERIOD_END[0] * 12 + ACCEPTED_PERIOD_END[1]) {
    world.period.end = [...ACCEPTED_PERIOD_END];
  }
  return world;
};

function run(name: string, files: Record<string, string>, extra: Record<string, string> = {},
  scope: { seeds: string; amplitudes: string } = GATE_DEFAULTS) {
  const reference = validateReference(readJson(files.reference));
  let patterns = readJson(files.patterns);
  if (extra.extra_patterns) patterns = mergePatternData(patterns, readJson(extra.extra_patterns));
  let cases = readJson(files.eval_cases);
  if (extra.extra_eval_cases) cases = mergeEvalCases(cases, readJson(extra.extra_eval_cases));
  const report: Report = {
    ...evaluateFourAxes(cut(readJson(files.world)), reference, {
      registry: buildRegistry(patterns),
      classificationCases: parseNamingEvalCases(cases),
      seeds: intList(scope.seeds),
      amplitudes: intList(scope.amplitudes),
      traceTargets: parseTraceTargets(readJson(files.trace_targets)),
    }),
    inputs_sha256: inputHashes({ ...files, ...extra }),
  };
  if (OUT) {
    mkdirSync(resolve(OUT), { recursive: true });
    writeFileSync(join(resolve(OUT), `gates-${name}.md`), markdown(report));
  }
  return report;
}

describe('4軸ゲートの合否（gates CLI の既定値）', () => {
  it('桶狭間版', () => {
    const report = run('okehazama', {
      world: data('integration/okehazama_world.json'), reference: data('integration/okehazama_reference.json'),
      patterns: data('patterns/s0_patterns.json'), eval_cases: data('integration/naming_eval_cases.json'),
      trace_targets: data('integration/trace_targets.json'),
    });
    expect(gateFailures(report)).toEqual([]);
  });

  it('全国版', () => {
    const report = run('national', {
      world: data('national/world_1560.json'), reference: data('national/reference.json'),
      patterns: data('patterns/s0_patterns.json'), eval_cases: data('integration/naming_eval_cases.json'),
      trace_targets: data('national/trace_targets.json'),
    }, { extra_patterns: data('national/patterns.json'), extra_eval_cases: data('national/naming_eval_cases.json') },
    FULL ? GATE_DEFAULTS : NATIONAL_PR);
    // 第四次川中島だけは成立しない（2026-12-30 のオーナー裁定、Issue #291）。落ちるゲートはその1件による2つだけ
    expect(gateFailures(report)).toEqual(['amplitude_zero_exact_gate.passed', 'trace.amplitude_zero.passed']);
    const exact = report.generation.amplitude_zero_exact_gate.patterns;
    expect(Object.keys(exact).filter((id) => !exact[id].passed)).toEqual(['pat-1561-kawanakajima4']);
    const zero = report.generation.trace.amplitude_zero;
    expect(Object.keys(zero.targets).filter((id) => !zero.targets[id].passed)).toEqual(['evt-1561-kawanakajima4']);
    expect(report.generation.trace.denominator).toBe(10);
    // 上杉の予定はなく、出兵はエンジンが導出する（依存の印は付かない）
    expect(zero.targets['evt-1561-kawanakajima4']).not.toHaveProperty('scheduled_dependency');
    expect(report.generation.by_amplitude['0'].reference_fact_rates!.uesugi_attacked_takeda_at_kawanakajima).toBe(0);
    expect(report.classification.resolution_mismatches).toEqual([]);
    expect(report.world.anonymous_control_amp0_identical).toBe(true);
    expect(report.world.time_shift_amp0_identical).toBe(true);
    console.info(`memo: hits=${memoStats.hits} misses=${memoStats.misses}`);
  }, 1200000); // GATES_FULL=1 では通期の本走行に加え、全振幅の匿名化・時刻移動対照も走らせる。
});
