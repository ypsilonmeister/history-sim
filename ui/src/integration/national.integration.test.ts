/** 全国版の第1単位（Issue #46、DESIGN.md §11-19）のデータ整合と、4軸ゲート・予定・西進の確認。 */
import { describe, expect, it } from 'vitest';
import evalBase from '@data/integration/naming_eval_cases.json';
import evalExtra from '@data/national/naming_eval_cases.json';
import patternExtra from '@data/national/patterns.json';
import referenceData from '@data/national/reference.json';
import targetData from '@data/national/trace_targets.json';
import worldData from '@data/national/world_1560.json';
import patternBase from '@data/patterns/s0_patterns.json';
import { type State } from '../engine/incident/index';
import { buildRegistry, mergePatternData } from '../engine/naming/index';
import { evaluateFourAxes, mergeEvalCases, parseNamingEvalCases } from '../engine/integration/gates';
import { validateReference } from '../engine/integration/referenceFacts';
import { runWithNaming } from './realRuns';
import { parseTraceTargets } from '../engine/integration/trace';

const world = worldData as any;
const SCHEDULE = world.factions.uesugi.stub.schedule as any[];
const SEEDS = [...Array(20).keys()];


/**
 * 振幅0で成立しない目標（Issue #59、docs/SAITO_59.md §3・§4）。斎藤の人物を足した結果で、能力値は逆算で動かしていない。
 *  - evt-1567-inabayama: 内応の経路がモデルに無く、美濃は落ちない（設計 §0-4・論点A）
 *  - evt-1561-oda-matsudaira-peace / evt-1562-kaminogo: 斎藤の守将が安藤守就になり、1560年8月の美濃の戦いで
 *    織田信長が戦死する（織田の継承が起き、松平の動きが変わる）
 * 増えても減っても気づけるよう、集合そのものを照合する。直したらここを更新する。
 */
const UNMET_AT_AMPLITUDE_ZERO = ['evt-1561-oda-matsudaira-peace', 'evt-1562-kaminogo', 'evt-1567-inabayama'];

describe('全国版の4軸ゲート', () => {
  it('振幅0で既存の目標のうち未達は記録した3件だけで、誤分類と不変条件違反が無い', () => {
    const report = evaluateFourAxes(world as State, validateReference(structuredClone(referenceData) as any), {
      registry: buildRegistry(mergePatternData(patternBase, patternExtra)),
      classificationCases: parseNamingEvalCases(mergeEvalCases(evalBase, evalExtra)),
      traceTargets: parseTraceTargets(targetData),
      seeds: [0, 1], amplitudes: [0, 20],
    });
    const zero = report.generation.trace.amplitude_zero;
    const unmet = Object.entries<any>(zero.targets).filter(([, t]) => !t.passed).map(([id]) => id).sort();
    expect(unmet).toEqual(UNMET_AT_AMPLITUDE_ZERO);
    expect(zero.passed).toBe(false);
    expect(report.generation.trace.denominator).toBe(11);
    expect(zero.targets['evt-1561-kawanakajima4']).toMatchObject({ passed: true, scheduled_dependency: true });
    expect(report.generation.by_amplitude['0'].reference_fact_rates!.uesugi_attacked_takeda_at_kawanakajima).toBe(1);
    expect(report.classification.misclassified).toBe(0);
    expect(report.classification.resolution_mismatches).toEqual([]);
    expect(report.world.invariant_violation_count).toBe(0);
    expect(report.world.counterfactual.passed).toBe(true);
    expect(report.world.anonymous_control_amp0_identical).toBe(true);
    expect(report.world.time_shift_amp0_identical).toBe(true);
    expect(Object.values(report.determinism)).toEqual([true, true, true]);
  }, 60000);
});

describe('上杉の予定と武田の西進', () => {
  const runs = [0, 10, 20, 40].flatMap((amplitude) => SEEDS.map((worldSeed) =>
    ({ amplitude, result: runWithNaming(world as State, { worldSeed, amplitude, enableNaming: false }) })));
  const zero = runs.filter((r) => r.amplitude === 0).map((r) => r.result);

  it('振幅0では出兵の予定が2件とも実行される', () => {
    for (const { chronicle } of zero) {
      expect(chronicle.filter((i) => i.kind === 'invasion_launched' && i.outcome.scheduled !== undefined)
        .map((i) => i.outcome.scheduled)).toEqual(['uesugi-1560-etsuzan', 'uesugi-1561-kawanakajima']);
    }
  });

  it('撤収により、上野と北信濃はどの run でも上杉領にならない', () => {
    for (const { result } of runs) {
      const gained = result.chronicle.flatMap((i) => i.state_diffs)
        .filter((d) => /^regions\.(kozuke|shinano_north)\.controller$/.test(d.path) && d.after === 'uesugi');
      expect(gained).toEqual([]);
    }
  });

  // Issue #46 の受け入れ条件。軍（侵攻）と浸透の両方を、全振幅・全シードで見る
  const WEST = ['mikawa', 'owari', 'mino'];
  const AWAY = [...WEST, 'suruga'];
  // 受け入れた期間は 1562年12月まで。実行期間は 1567年12月まで延ばしたので、範囲を限って見る（延長分は観測値 §4）
  const ACCEPTED_END = 1562 * 12 + 12;
  const FIRST_MARCH = Math.min(...SCHEDULE.filter((e) => e.action === 'invade').map((e) => e.month_index));
  const westward = ({ chronicle, seriesStates }: (typeof runs)[number]['result']) => ({
    moves: chronicle.filter((i) => i.month_index <= ACCEPTED_END && AWAY.includes(i.region_id!)
      && ((i.kind === 'invasion_launched' && i.roles.attacker === 'takeda')
        || (i.kind === 'infiltration_started' && i.roles.actor === 'takeda'))),
    held: WEST.filter((r) => seriesStates[ACCEPTED_END].regions[r].controller === 'takeda'),
  });
  const control = (amplitude: number) => SEEDS.map((worldSeed) => {
    const w = structuredClone(world);
    w.factions.uesugi.stub.schedule = [];
    return westward(runWithNaming(w as State, { worldSeed, amplitude, enableNaming: false }));
  });

  it('〜1562年12月: 振幅0では西と南へ軍も浸透も出さない。振幅>0でも西の支配は残らず、動くのは最初の出兵まで', () => {
    for (const { amplitude, result } of runs) {
      const { moves, held } = westward(result);
      expect(held).toEqual([]);
      if (amplitude === 0) expect(moves).toEqual([]);
      for (const move of moves) expect(move.month_index).toBeLessThanOrEqual(FIRST_MARCH);
    }
  });

  // 2026-12-09 の裁定で受け入れた実測値（Issue #46）。超えたら原因を調べる
  it('〜1562年12月: 西と南へ侵攻する run は、受け入れた数を超えない', () => {
    for (const [amplitude, accepted] of [[0, 0], [10, 4], [20, 6], [40, 7]]) {
      const invaded = runs.filter((r) => r.amplitude === amplitude
        && westward(r.result).moves.some((i) => i.kind === 'invasion_launched'));
      expect(invaded.length, `amplitude ${amplitude}`).toBeLessThanOrEqual(accepted);
    }
  });

  it('対照: 上杉の予定を空にすると、武田は西の地域を取る（牽制は予定の出兵に依る）', () => {
    // 本データ化（#59）の前は ['mino']。信長の戦死で織田が弱まり、尾張も取る（docs/SAITO_59.md §4）
    for (const { held } of control(0)) expect(held).toEqual(['owari', 'mino']);
    for (const amplitude of [10, 20, 40]) {
      const results = control(amplitude);
      expect(results.filter((r) => r.held.length > 0).length).toBeGreaterThan(SEEDS.length / 2);
      expect(results.some((r) => r.moves.some((i) => i.kind === 'invasion_launched'))).toBe(true);
    }
  }, 60000);
});
