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
const SCHEDULE = world.factions.uesugi.stub.schedule as any[];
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
      .toEqual(['azai-hisamasa', 'azai-nagamasa']);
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
  it('西上野・東上野と北信濃はどの run でも上杉領にならない', () => {
    for (const r of runs) {
      const gained = r.result.chronicle.flatMap((i) => i.state_diffs)
        .filter((d) => /^regions\.(kozuke_west|kozuke_east|shinano_north)\.controller$/.test(d.path) && d.after === 'uesugi');
      expect(gained, label(r)).toEqual([]);
    }
  });

  // Issue #46 の受け入れ条件。軍（侵攻）と浸透の両方を、全振幅・全シードで見る
  const WEST = ['mikawa', 'owari', 'mino'];
  const AWAY = [...WEST, 'suruga'];
  const FIRST_MARCH = Math.min(...SCHEDULE.filter((e) => e.action === 'invade').map((e) => e.month_index));
  const westward = ({ chronicle, seriesStates }: (typeof runs)[number]['result']) => ({
    moves: chronicle.filter((i) => i.month_index <= ACCEPTED_END && AWAY.includes(i.region_id!)
      && ((i.kind === 'invasion_launched' && i.roles.attacker === 'takeda')
        || (i.kind === 'infiltration_started' && i.roles.actor === 'takeda'))),
    held: WEST.filter((r) => seriesStates[ACCEPTED_END].regions[r].controller === 'takeda'),
  });

  it('西の支配は残らず、西と南へ動くのは最初の出兵まで', () => {
    for (const r of runs) {
      const { moves, held } = westward(r.result);
      expect(held, label(r)).toEqual([]);
      for (const move of moves) expect(move.month_index, label(r)).toBeLessThanOrEqual(FIRST_MARCH);
    }
  });

  // 2026-12-09 の裁定で受け入れた実測値（Issue #46）。超えたら原因を調べる
  it('西と南へ侵攻する run は、受け入れた数を超えない', () => {
    for (const [amplitude, accepted] of [[10, 4], [20, 6], [40, 7]]) {
      const invaded = runs.filter((r) => r.amplitude === amplitude
        && westward(r.result).moves.some((i) => i.kind === 'invasion_launched'));
      expect(invaded.length, `amplitude ${amplitude}`).toBeLessThanOrEqual(accepted);
    }
  });

  it('対照: 上杉の予定を空にすると、武田は西の地域を取る（牽制は予定の出兵に依る）', () => {
    // 抑えの無い世界での拡大の到達範囲は、人物追加の時機で変わりうる観察量。
    // コーディネーター裁定（2026-12-09）: https://github.com/ypsilonmeister/history-sim/issues/67#issuecomment-7553643672
    // C の採否には保持した地域の組み合わせを使わない。https://github.com/ypsilonmeister/history-sim/issues/71#issuecomment-7668640140
    const control = structuredClone(world);
    control.factions.uesugi.stub.schedule = [];
    for (const amplitude of AMPLITUDES) {
      const results = SEEDS.map((worldSeed) => westward(runWithNaming(control as State, options(worldSeed, amplitude))));
      expect(results.filter((r) => r.held.length > 0).length, `amplitude ${amplitude}`).toBeGreaterThan(SEEDS.length / 2);
      expect(results.some((r) => r.moves.some((i) => i.kind === 'invasion_launched')), `amplitude ${amplitude}`).toBe(true);
    }
  });
});
