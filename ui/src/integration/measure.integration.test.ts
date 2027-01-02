/** 実データの計測（対照変換・4軸ゲート・フィッティング）。L4 統合。 */
import { describe, expect, it, vi } from 'vitest';
import evalCases from '@data/integration/naming_eval_cases.json';
import { IncidentEngine, InvariantViolationError, type Intervention } from '../engine/incident/index.ts';
import { deathTables } from '../engine/integration/deaths.ts';
import { type FitOptions } from '../engine/integration/fitting.ts';
import { parseNamingEvalCases, type Runs } from '../engine/integration/gates.ts';
import { checkpointScores, validateReference } from '../engine/integration/referenceFacts.ts';
import { anonymizedWorld, restoreIds, restoreMonths, stripDisplay, timeShiftedWorld } from '../engine/integration/transforms.ts';
import { REFERENCE } from '../engine/integration/okehazamaReference.ts';
import { WORLD } from '../engine/integration/world.ts';
import { evaluateFourAxes, fitParameters, runWithNaming } from './realRuns.ts';

const CASES = parseNamingEvalCases(evalCases);
const MAY = 18725;

describe('対照変換', () => {
  const interventions: Intervention[] = [
    { month_index: MAY, kind: 'set_stat', person_id: 'oda-nobunaga', stat: 'leadership', value: 30 },
    { month_index: MAY, kind: 'set_resource', target_type: 'region', target_id: 'owari', field: 'garrison', value: 50 },
  ];

  it('匿名化と年号シフトは、戻すと介入つきの実行と一致する', () => {
    const input = structuredClone(WORLD);
    const anonymous = anonymizedWorld(WORLD, interventions);
    const shifted = timeShiftedWorld(WORLD, 100, interventions);
    expect(WORLD).toStrictEqual(input);
    expect(JSON.stringify([anonymous.world, anonymous.interventions])).not.toMatch(/oda|imagawa|owari|nobunaga/);
    const run = (world: typeof WORLD, ivs: Intervention[]) =>
      runWithNaming(world, { interventions: ivs, enableNaming: false });
    const base = run(WORLD, interventions);
    const anon = run(anonymous.world, anonymous.interventions);
    const moved = run(shifted.world, shifted.interventions);
    expect(restoreIds(anon.chronicle, anonymous.maps)).toStrictEqual(base.chronicle);
    expect(restoreMonths(moved.chronicle)).toStrictEqual(base.chronicle);
    const { meta: _a, ...expected } = stripDisplay(base.state) as any;
    const { meta: _b, ...restored } = restoreMonths(stripDisplay(moved.state)) as any;
    expect(restored).toStrictEqual(expected);
  });
});

describe('4軸ゲート', () => {
  let runs: Runs | undefined;
  const report = evaluateFourAxes(WORLD, REFERENCE, {
    classificationCases: CASES, seeds: [0, 1], amplitudes: [0, 40], onRuns: (r) => { runs = r; },
  });

  it('4軸が成立する', () => {
    expect(report.generation.amplitude_zero_exact_gate).toMatchObject({ passed: true, reason: '振幅0で exact 対象の全パターンが exact' });
    expect(report.classification).toMatchObject({ misclassified: 0, resolution_mismatches: [] });
    expect(Object.values(report.classification.categories).every((n) => n > 0)).toBe(true);
    expect(report.world).toMatchObject({
      invariant_violation_count: 0, anonymous_control_amp0_identical: true, time_shift_amp0_identical: true,
    });
    expect(report.world.counterfactual.passed).toBe(true);
    expect(Object.values(report.determinism)).toStrictEqual([true, true, true]);
  });

  it('戦死率表は参照事実の ref を辿った窓で、4軸と同じ run から数える', () => {
    const [table] = deathTables(runs!, REFERENCE);
    expect(table).toMatchObject({ person: 'imagawa-yoshimoto', window: [18724, 18726], reasons: ['battle', 'wipeout'] });
    // 継承は全勢力ぶん数える（run ごとに今川の戦死後と斎藤の病死後の2件）
    expect(table.rows[0]).toStrictEqual({
      amplitude: 0, scored_runs: 2, window_death_runs: 2, person_death_runs: 2, battle_deaths: 2,
      succession: 4, succession_unknown: 0, faction_extinct: 0,
    });
  });

});

describe('フィッティング', () => {
  const fit = (options: FitOptions = {}) => fitParameters(WORLD, REFERENCE, {
    searchSpace: { COMMANDER_DEATH_RISK: [600, 650] }, trainSeeds: [0], evalSeeds: [1], amplitudes: [0, 40],
    ...options,
  });

  it('決定論的で、全候補の感度を持つ', () => {
    const report = fit();
    expect(fit()).toStrictEqual(report);
    expect(report.sensitivity.COMMANDER_DEATH_RISK.map((r) => r.value)).toStrictEqual([600, 650]);
    expect(report.overfit_gap).not.toBeNull();
    expect(report.interpretation.length).toBeGreaterThan(0);
  });

  it('grid と命名率の重みは警告を残す', () => {
    const report = fit({ mode: 'grid', weights: { naming: 0.1 } });
    expect(report.history).toHaveLength(2);
    expect(report.warnings[0]).toContain('w_naming=0.1');
  });

  it('不変条件違反の候補は失格になる', () => {
    const spy = vi.spyOn(IncidentEngine.prototype, 'stepMonth').mockImplementation(() => {
      throw new InvariantViolationError('boom');
    });
    try {
      const report = fit({ amplitudes: [0] });
      expect(report.best.train).toMatchObject({ disqualified: true, score: null });
      expect(report.interpretation).toContain('適格な候補がなく、推奨できるパラメータはない。');
    } finally {
      spy.mockRestore();
    }
  });


  it('出来事の照合は目的関数に入らない', () => {
    const result = runWithNaming(WORLD, { enableNaming: false });
    const scores = checkpointScores(result.chronicle, result.seriesStates, REFERENCE);
    expect(Object.keys(scores).length).toBeGreaterThan(0);
    for (const kind of ['battle_in_region', 'person_alive']) {
      const broken = structuredClone(REFERENCE);
      const item = broken.historical_series.find((i) => i.check_type === kind)!;
      item.scored_in_fitting = true;
      expect(() => validateReference(broken)).toThrow(/must not be scored/);
    }
  });
});
