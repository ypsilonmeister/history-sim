/**
 * 全国版の振幅を振った分布（L4）。Issue #162 の裁定（2026-12-16）で組み替えた。
 *
 * - 振幅0の検査は高速層の `src/core/national.core.test.ts` に移した（振幅0はシードに依らないので1 run で見る）
 * - 走らせるのは受け入れ済みの期間（1562-12 まで、Issue #46）だけ。1568-01〜は観測値で受け入れ線が無い（#101）。
 *   1563年以降の受け入れ線ができたら（#161）、ACCEPTED_END を伸ばす
 * - 4軸ゲートは gates.integration.test.ts の全国版が見る
 */
import { describe, expect, it } from 'vitest';
import worldData from '@data/national/world_1560.json';
import { monthIndex, type State } from '../engine/incident/index';
import { effectiveAuthority, invasionDecisionMaker } from '../engine/incident/state';
import { runWithNaming } from './realRuns';

const world = worldData as any;
const SEEDS = [...Array(20).keys()];
const AMPLITUDES = [10, 20, 40];
/** 受け入れた期間の終わり（Issue #46）。 */
const ACCEPTED_END = monthIndex(1562, 12);
const options = (worldSeed: number, amplitude: number) =>
  ({ worldSeed, amplitude, enableNaming: false, end: ACCEPTED_END, captureStateHashes: false });

describe('全国版の振幅を振った分布（〜1562年12月）', () => {
  const runs = AMPLITUDES.flatMap((amplitude) => SEEDS.map((worldSeed) =>
    ({ amplitude, worldSeed, result: runWithNaming(world as State, options(worldSeed, amplitude)) })));
  const label = (r: (typeof runs)[number]) => `amplitude ${r.amplitude}, seed ${r.worldSeed}`;

  it('不変条件違反で中断しない', () => {
    for (const r of runs) expect(r.result.abortedOnInvariantViolation, label(r)).toBeFalsy();
  });

  it('斎藤・武田の生前譲渡は0件（Issue #85）', () => {
    for (const r of runs) {
      const abdications = r.result.chronicle.filter((incident) => incident.kind === 'abdication'
        && (incident.roles.faction === 'saito' || incident.roles.faction === 'takeda'));
      expect(abdications, label(r)).toEqual([]);
    }
  });

  it('浅井・朝倉・若狭武田に生前譲渡がなく、六角の実権者が有効な間は蓄積しない', () => {
    for (const r of runs) {
      const { result } = r;
      expect(result.chronicle.filter((i) => i.kind === 'abdication'
        && ['azai', 'asakura', 'wakasa-takeda', 'rokkaku'].some((id) => i.roles.faction === id)), label(r)).toEqual([]);
      const checkpoints = new Map([...result.timeline.keyframes].map(([month, frame]) => [month, frame.state]));
      for (const incident of result.chronicle) {
        if (incident.kind === 'authority_transferred' && incident.roles.faction === 'rokkaku') {
          checkpoints.set(incident.month_index, result.timeline.getStateAtMonth(incident.month_index));
        }
      }
      for (const [month, state] of checkpoints) {
        const faction = state.factions.rokkaku;
        if (effectiveAuthority(state, 'rokkaku')) {
          expect(faction.abdication_progress, `${label(r)}, month ${month}`).toBeFalsy();
        } else if (faction.abdication_progress) {
          expect(faction.abdication_progress.load, `${label(r)}, month ${month}`)
            .toBeLessThanOrEqual(Math.floor(faction.abdication_progress.limit * 3 / 4));
        }
      }
    }
  });

  it('浅井の案Aと支持入力の欠測を確認し、1560年中の外圧交替を照合する（Issue #103）', () => {
    const initial = world as State;
    expect(initial.factions.azai.head).toBe('azai-hisamasa');
    expect(initial.factions.azai.heirs?.[0]).toBe('azai-nagamasa');
    expect(Object.entries(initial.persons).filter(([, person]) => person.faction === 'azai').map(([id]) => id).sort())
      .toEqual(['azai-hisamasa', 'azai-nagamasa', 'dodo-kuranosuke', 'imai-sadakiyo', 'isono-kazumasa']);
    expect(initial.lineage?.unions?.filter((union) => [union.a, union.b].includes('azai-nagamasa')) ?? []).toEqual([]);
    for (const r of runs) {
      const { result } = r;
      const transfers = result.chronicle.filter((i) => i.kind === 'abdication'
        && i.roles.faction === 'azai' && i.outcome.trigger === 'retainer_pressure'
        && i.month_index >= monthIndex(1560, 5) && i.month_index <= monthIndex(1560, 12));
      const reproduced = transfers.filter((i) => {
        const state = result.timeline.getStateAtMonth(i.month_index);
        return i.roles.predecessor === 'azai-hisamasa' && i.roles.successor === 'azai-nagamasa'
          && state.factions.azai.head === 'azai-nagamasa' && state.persons['azai-hisamasa'].alive
          && state.persons['azai-hisamasa'].faction === 'azai'
          && invasionDecisionMaker(state, 'azai') === 'azai-hisamasa';
      });
      expect(reproduced, label(r)).toEqual([]);
      expect(transfers, label(r)).toEqual([]);
    }
  });

  // 上野は3地域に分けた（Issue #159、2026-12-16 裁定）。北上野（沼田・厩橋）は史実で1560年に上杉が取るので外す
  // 西上野は 2026-12-24 のオーナー裁定（PR #255）で、受け入れ線を「どの run でも 0」から実測値へ付け替えた。
  // Issue #254 で長野業正の生年（1499）が入り、開始月に年齢死して業盛が継ぐため、上杉が西上野を取る run が出る。
  // e4-0.37（PR #359、2026-12-29 オーナー裁定）で amp=20 の実測が 4→5（+1件）となったため amp=20 を 5 に更新（amp=10/40、東上野・北信濃は不変）。
  it('東上野と北信濃はどの run でも上杉領にならず、西上野が上杉領になる run は受け入れた数を超えない', () => {
    const gainedBy = (r: (typeof runs)[number], region: RegExp) => r.result.chronicle.flatMap((i) => i.state_diffs)
      .filter((d) => region.test(d.path) && d.after === 'uesugi');
    for (const r of runs) {
      expect(gainedBy(r, /^regions\.(kozuke_east|shinano_north)\.controller$/), label(r)).toEqual([]);
    }
    for (const [amplitude, accepted] of [[10, 2], [20, 5], [40, 5]]) {
      const taken = runs.filter((r) => r.amplitude === amplitude
        && gainedBy(r, /^regions\.kozuke_west\.controller$/).length > 0);
      expect(taken.length, `amplitude ${amplitude}`).toBeLessThanOrEqual(accepted);
    }
  });

  // Issue #46 の受け入れ条件。軍（侵攻）と浸透の両方を、全振幅・全シードで見る
  const WEST = ['mikawa', 'owari', 'mino'];
  const AWAY = [...WEST, 'suruga'];
  /** 武田が西と南へ動いてよい最後の月（越山の月、Issue #46）。 */
  const FIRST_MARCH = monthIndex(1560, 8);
  const westward = ({ chronicle, seriesStates }: (typeof runs)[number]['result']) => ({
    moves: chronicle.filter((i) => i.month_index <= ACCEPTED_END && AWAY.includes(i.region_id!)
      && ((i.kind === 'invasion_launched' && i.roles.attacker === 'takeda')
        || (i.kind === 'infiltration_started' && i.roles.actor === 'takeda'))),
    held: WEST.filter((r) => seriesStates[ACCEPTED_END].regions[r].controller === 'takeda'),
  });

  it('西の支配は残らず、西と南へ動くのは越山の月まで', () => {
    for (const r of runs) {
      const { moves, held } = westward(r.result);
      // 三河・尾張はどの run でも保持しない（Issue #46、従来どおり）
      expect(held.filter((region) => region !== 'mino'), label(r)).toEqual([]);
      // 三河・尾張・駿河への移動は越山の月まで（Issue #46、従来どおり）
      for (const move of moves.filter((m) => m.region_id !== 'mino'))
        expect(move.month_index, label(r)).toBeLessThanOrEqual(FIRST_MARCH);
    }
    // 美濃の保持は、2026-12-19 の辺追加（§11-67）で生じた分布として実測値で固定する（振幅40で3 run）
    // 振幅10は 2026-12-24 のオーナー裁定（PR #255、長野業正の生年投入）で 0→1 へ付け替えた
    for (const [amplitude, accepted] of [[10, 1], [20, 0], [40, 3]]) {
      const holding = runs.filter((r) => r.amplitude === amplitude && westward(r.result).held.includes('mino'));
      expect(holding.length, `amplitude ${amplitude}`).toBeLessThanOrEqual(accepted);
    }
    // 美濃への遅い移動は、2026-12-19 の辺追加（§11-67）で生じた分布として実測値で固定する。
    // 斎藤と六角の国境戦で美濃が削れる run でのみ、武田の美濃への移動が越山の月より後に起きる
    // 振幅10は 2026-12-25 のオーナー裁定（Issue #264 裁定記録コメント）で 2→3 へ付け替えた。
    // 三河〜駿河の渡河追加（B1、§11-92）で東海の力関係がずれ、際どいシードが1件越えた（前例: §11-67 の辺追加・PR #255）
    for (const [amplitude, accepted] of [[10, 3], [20, 2], [40, 6]]) {
      const late = runs.filter((r) => r.amplitude === amplitude
        && westward(r.result).moves.some((m) => m.region_id === 'mino' && m.month_index > FIRST_MARCH));
      expect(late.length, `amplitude ${amplitude}`).toBeLessThanOrEqual(accepted);
    }
  });

  // 2026-12-09 の裁定で受け入れた実測値（Issue #46）。超えたら原因を調べる
  // 振幅40は2026-12-19に 7→9 へ付け替えた（§11-67 の辺追加で斎藤と六角の国境戦が美濃を削るため。振幅0の受け入れ線は不変）
  it('西と南へ侵攻する run は、受け入れた数を超えない', () => {
    for (const [amplitude, accepted] of [[10, 4], [20, 6], [40, 9]]) {
      const invaded = runs.filter((r) => r.amplitude === amplitude
        && westward(r.result).moves.some((i) => i.kind === 'invasion_launched'));
      expect(invaded.length, `amplitude ${amplitude}`).toBeLessThanOrEqual(accepted);
    }
  });

  it('対照: 上杉が動けないと、武田は西の地域を取る（牽制は上杉の存在に依る）', () => {
    // 抑えの無い世界での拡大の到達範囲は、人物追加の時機で変わりうる観察量。
    // コーディネーター裁定（2026-12-09）: https://github.com/ypsilonmeister/history-sim/issues/67#issuecomment-7553643672
    // C の採否には保持した地域の組み合わせを使わない。https://github.com/ypsilonmeister/history-sim/issues/71#issuecomment-7668640140
    const control = structuredClone(world);
    control.factions.uesugi.status = 'collapsed';
    // 振幅40は 2026-12-27 のオーナー裁定（Issue #264、岩付太田・由良の従属への訂正）で外した。
    // 振幅0の対照は高速層の national.core.test.ts が見る
    for (const amplitude of [10, 20]) {
      const results = SEEDS.map((worldSeed) => westward(runWithNaming(control as State, options(worldSeed, amplitude))));
      expect(results.filter((r) => r.held.length > 0).length, `amplitude ${amplitude}`).toBeGreaterThan(SEEDS.length / 2);
      expect(results.some((r) => r.moves.some((i) => i.kind === 'invasion_launched')), `amplitude ${amplitude}`).toBe(true);
    }
  });
});
