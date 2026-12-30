/**
 * 豪雪の辺の季節閉鎖（Issue #223）の測定。
 *   node scripts/run-ts.mjs scripts/measure-snow.ts [--seeds 0:20] [--amplitudes 0,20]
 * 1. 全国版（1560-05〜1573-12、振幅0・シード0）で SNOW_CLOSURE_ENABLED 0/1 × PROVISIONAL_VACANCY_CLOSED 0/1 を比べる。
 *    背骨スコア・参照事実・月末支配の差と、閉鎖の発火回数を数える。
 * 2. 尾張 S-1（world_1552）で ON/OFF の年代記・状態が一致することを確かめる（snow_edges を持たない世界の回帰確認）。
 */
import { parseArgs } from 'node:util';
import owari from '@data/owari/world_1552.json';
import { worlds } from '../src/data/worlds.ts';
import { IncidentConfig, IncidentEngine } from '../src/engine/incident/index.ts';
import type { State } from '../src/engine/incident/types.ts';
import { checkReferenceFacts } from '../src/engine/integration/referenceFacts.ts';
import { runWithNaming } from '../src/engine/integration/runner.ts';
import { evaluate, exchangeResources } from '../src/engine/integration/projection.ts';
import { anonymizedWorld, restoreIds, restoreMonths, stripDisplay, timeShiftedWorld } from '../src/engine/integration/transforms.ts';
import { owariRunner } from '../src/integration/owariRun.ts';
import { assignTargets } from '../src/engine/integration/trace.ts';
import { observe } from '../src/spine/observe.ts';
import { score } from '../src/spine/score.ts';
import { intList } from './cli-common.ts';

const write = (value: unknown) => console.log(JSON.stringify(value));

function national(snow: 0 | 1, vacancyClosed: 0 | 1) {
  const { world, registry, traceTargets, reference } = worlds().national_1560;
  const cfg = new IncidentConfig({ SNOW_CLOSURE_ENABLED: snow, PROVISIONAL_VACANCY_CLOSED: vacancyClosed });
  const probe = { candidate: 0, scheduled: 0, launch: 0, supply_cut: 0 };
  const run = runWithNaming(world, {
    registry, worldSeed: 0, amplitude: 0, captureEveryMonth: true, config: cfg,
    configureEngine: (e) => { e.ctx.snowClosureProbe = (kind) => { probe[kind]++; }; },
  });
  const facts = checkReferenceFacts(run.chronicle, reference, (m) => run.timeline.getStateAtMonth(m));
  const result = score(observe(run, assignTargets(run, traceTargets), facts, traceTargets));

  const controllers: Record<number, Record<string, string | null>> = {};
  for (let m = run.first; m <= run.last; m++) {
    const st: State = run.timeline.getStateAtMonth(m);
    controllers[m] = Object.fromEntries(Object.entries(st.regions).map(([id, r]) => [id, r.occupier ?? r.controller]));
  }
  const rejected = (reason: string) => run.chronicle.filter((i) => i.kind === 'intent_rejected' && i.outcome.reason === reason).length;
  return {
    summary: result.summary, facts, controllers,
    fired: {
      // 判定時点の計数（processes.ts の候補除外・schedule.ts の予定却下・起動却下・補給線遮断）
      candidate_excluded: probe.candidate,
      scheduled_rejected: probe.scheduled,
      launch_rejected: probe.launch,
      supply_line_cut_campaign_months: probe.supply_cut,
      snow_closed_rejections_in_chronicle: rejected('snow_closed'),
      supply_exhausted: run.chronicle.filter((i) => i.kind === 'supply_exhausted').length,
    },
    invasions: run.chronicle.filter((i) => i.kind === 'invasion_launched').length,
  };
}

function diffControllers(a: ReturnType<typeof national>, b: ReturnType<typeof national>) {
  const out: string[] = [];
  for (const m of Object.keys(a.controllers)) {
    for (const [id, c] of Object.entries(a.controllers[+m])) {
      if (b.controllers[+m][id] !== c) out.push(`${m}:${id}:${c}->${b.controllers[+m][id]}`);
    }
  }
  return out;
}

export function main(args: string[]) {
  const { values } = parseArgs({ args, options: { seeds: { type: 'string', default: '0:20' }, amplitudes: { type: 'string', default: '0,20' } } });
  for (const vac of [1, 0] as const) {
    const off = national(0, vac);
    const on = national(1, vac);
    const diff = diffControllers(off, on);
    write({
      kind: 'national', PROVISIONAL_VACANCY_CLOSED: vac,
      off: { summary: off.summary, facts: off.facts, fired: off.fired, invasions: off.invasions },
      on: { summary: on.summary, facts: on.facts, fired: on.fired, invasions: on.invasions },
      controller_diff_count: diff.length, controller_diff_head: diff.slice(0, 20),
    });
  }
  const seeds = intList(values.seeds!);
  const amplitudes = intList(values.amplitudes!);
  // 尾張 S-1: 通常世界（シード×振幅）の ON/OFF 一致
  let mismatches = 0; let runs = 0;
  for (const amplitude of amplitudes) {
    for (const worldSeed of seeds) {
      const sig = (snow: number) => {
        const e = new IncidentEngine(structuredClone(owari as unknown as State), {
          worldSeed, amplitude, config: new IncidentConfig({ SNOW_CLOSURE_ENABLED: snow }),
        });
        const [y, m] = e.state.period.start as unknown as number[]; const [ey, em] = e.state.period.end as unknown as number[];
        for (let i = y * 12 + m; i <= ey * 12 + em; i++) e.stepMonth(i);
        return JSON.stringify([e.chronicle, e.state]);
      };
      runs++;
      if (sig(0) !== sig(1)) mismatches++;
    }
  }
  write({ kind: 'owari_s1_regression', runs, mismatches, seeds: values.seeds, amplitudes: values.amplitudes });
  write({ kind: 'owari_s1_items', ...owariItems(seeds) });
}

/** 尾張 S-1 の項目（A1〜A5・B1〜B5、C1〜C3）を ON/OFF で評価し、項目ごとの成否と OFF との一致を返す。 */
function owariItems(seeds: number[]) {
  const initial = owari as unknown as State;
  const runner = (snow: number) => owariRunner({ SNOW_CLOSURE_ENABLED: snow });
  const out: Record<string, { off: unknown; on: unknown; same: boolean }> = {};
  const rec = (id: string, off: unknown, on: unknown) => {
    out[id] = { off, on, same: JSON.stringify(off) === JSON.stringify(on) };
  };
  const [off, on] = [runner(0), runner(1)];
  const baseOff = off(); const baseOn = on();
  const resOff = evaluate(baseOff.state, baseOff.events); const resOn = evaluate(baseOn.state, baseOn.events);
  for (const id of Object.keys(resOff.checks) as (keyof typeof resOff.checks)[]) rec(id, resOff.checks[id], resOn.checks[id]);
  // 全シードで評価が基準と同じ（既存テストの beforeAll と同じ条件）
  const seedSame = (r: typeof off, base: ReturnType<typeof evaluate>) =>
    seeds.every((sd) => { const x = r(initial, sd); return JSON.stringify(evaluate(x.state, x.events)) === JSON.stringify(base); });
  rec('seeds_all_equal_to_seed0', seedSame(off, resOff), seedSame(on, resOn));
  // C1: 主殺し無効の対照（kiyosu が基準より遅い）。振幅別の対照分布
  const kiyosu = (r: typeof off, enabled: number, sd: number, amp: number) => {
    const x = r(initial, sd, enabled, amp); return evaluate(x.state, x.events).kiyosu ?? null;
  };
  for (const amp of [0, 10, 20, 40]) {
    const pairs = (r: typeof off) => seeds.map((sd) => [kiyosu(r, 1, sd, amp), kiyosu(r, 0, sd, amp)]);
    rec(`C1_amp${amp}`, pairs(off), pairs(on));
  }
  // C2: 資源交換
  const absorbed = (x: typeof baseOff) => x.events.some((i) => i.kind === 'house_absorbed' && i.roles.attacker === 'oda' && i.roles.defender === 'oda_yamato');
  const swap = (r: typeof off) => { const x = r(exchangeResources(initial)); return [absorbed(x), evaluate(x.state, x.events).projected.controller]; };
  rec('C2', swap(off), swap(on));
  // C3: 匿名化・時間移動
  const c3 = (r: typeof off, base: typeof baseOff) => {
    const anon = anonymizedWorld(initial);
    const restored = restoreIds(r(anon.world), anon.maps);
    const anonOk = JSON.stringify(stripDisplay(restored.events)) === JSON.stringify(stripDisplay(base.events));
    const shiftOk = JSON.stringify(restoreMonths(r(timeShiftedWorld(initial).world))) === JSON.stringify(base);
    return [anonOk, shiftOk];
  };
  rec('C3', c3(off, baseOff), c3(on, baseOn));
  return { items: out, all_same: Object.values(out).every((v) => v.same) };
}
