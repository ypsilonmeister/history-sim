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
import { monthOfIndex } from '../src/engine/incident/terrain.ts';
import type { State } from '../src/engine/incident/types.ts';
import { checkReferenceFacts } from '../src/engine/integration/referenceFacts.ts';
import { runWithNaming } from '../src/engine/integration/runner.ts';
import { assignTargets } from '../src/engine/integration/trace.ts';
import { observe } from '../src/spine/observe.ts';
import { score } from '../src/spine/score.ts';
import { intList } from './cli-common.ts';

const write = (value: unknown) => console.log(JSON.stringify(value));

function national(snow: 0 | 1, vacancyClosed: 0 | 1) {
  const { world, registry, traceTargets, reference } = worlds().national_1560;
  const cfg = new IncidentConfig({ SNOW_CLOSURE_ENABLED: snow, PROVISIONAL_VACANCY_CLOSED: vacancyClosed });
  const run = runWithNaming(world, { registry, worldSeed: 0, amplitude: 0, captureEveryMonth: true, config: cfg });
  const facts = checkReferenceFacts(run.chronicle, reference, (m) => run.timeline.getStateAtMonth(m));
  const result = score(observe(run, assignTargets(run, traceTargets), facts));

  // 閉鎖の発火回数
  let supplyLineCut = 0; // 閉鎖月に supply_line_ok=false だった占領中の作戦（月ごとの延べ数）
  let borderMonths = 0; // 閉鎖月に豪雪辺を挟んで敵対保持が向き合う（origin 側の自領, 隣）の延べ数。候補除外の上限
  const controllers: Record<number, Record<string, string | null>> = {};
  for (let m = run.first; m <= run.last; m++) {
    const s: State = run.timeline.getStateAtMonth(m);
    controllers[m] = Object.fromEntries(Object.entries(s.regions).map(([id, r]) => [id, r.occupier ?? r.controller]));
    if (!cfg.SNOW_CLOSURE_MONTHS.includes(monthOfIndex(m))) continue;
    for (const c of Object.values(s.campaigns)) if (c.phase === 'occupying' && !c.supply_line_ok) supplyLineCut++;
    for (const r of Object.values(s.regions)) {
      for (const n of r.snow_edges ?? []) {
        const a = r.occupier ?? r.controller; const b = s.regions[n].occupier ?? s.regions[n].controller;
        if (a !== null && b !== null && a !== b) borderMonths++;
      }
    }
  }
  const rejected = (reason: string) => run.chronicle.filter((i) => i.kind === 'intent_rejected' && i.outcome.reason === reason).length;
  return {
    summary: result.summary, facts, controllers,
    fired: {
      snow_closed_rejections: rejected('snow_closed'),
      supply_line_cut_campaign_months: supplyLineCut,
      snow_border_hostile_region_months: borderMonths,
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
}
