import { readFileSync, writeFileSync } from 'node:fs';
import { expect, it, vi } from 'vitest';
import { IncidentEngine, type Incident } from '../src/engine/incident/index.ts';
import * as processes from '../src/engine/incident/processes.ts';
import { national } from './measure-front-continuity.ts';
import { monthLabel } from '../src/engine/integration/text.ts';

type Trial = { actor: string; region: string; start: string; third: boolean; pivotal: boolean; occupier: string; delay: number };
type Sample = { amplitude: number; seed: number; rows: Trial[] };

it('工作完了時に占領していた第三者の命令だけを見送る', () => {
  const cases: Sample[] = readFileSync(process.env.THIRD_INPUT!, 'utf8').trim().split('\n').map(line => JSON.parse(line));
  const results = [];
  for (const { amplitude, seed, rows } of cases) {
    const targets = rows.filter(t => amplitude === 0 ? t.third : t.pivotal);
    if (!targets.length) continue;
    const { run } = national({}, undefined, amplitude, seed);
    for (const t of targets) {
      const first = run.chronicle.find(i => i.kind === 'infiltration_started' && i.roles.actor === t.actor
        && i.region_id === t.region && monthLabel(i.month_index) === t.start)!;
      const m = first.month_index;
      const end = Math.min(run.last, m + 11);
      const change = run.chronicle.find(i => i.kind === 'control_changed' && i.roles.attacker === t.actor
        && i.month_index === m + t.delay && i.region_id === t.region && i.pre_state_ref.occupier === t.occupier)!;
      expect(change).toBeDefined();
      const battle = run.chronicle.slice(0, run.chronicle.indexOf(change)).reverse().find(i => i.region_id === t.region
        && i.kind === 'battle' && i.roles.attacker === t.occupier && i.outcome.objective_outcome === 'occupied')!;
      const order = run.chronicle.find(i => i.kind === 'invasion_launched' && i.campaign_id === battle.campaign_id)!;
      const n = order.month_index;
      expect(n).toBeGreaterThanOrEqual(m);
      expect(n).toBeLessThanOrEqual(end);
      expect(order.outcome.scheduled).toBeUndefined();
      const frame = run.timeline.keyframes.get(n - 1)!;
      const check = IncidentEngine.fromSnapshot(frame);
      check.stepMonth(n);
      expect(check.state).toEqual(run.timeline.keyframes.get(n)!.state);
      const e = IncidentEngine.fromSnapshot(frame);
      const decide = processes.evaluateDecisions;
      const spy = vi.spyOn(processes, 'evaluateDecisions').mockImplementationOnce((...args) => {
        const [orders, trace, goals] = decide(...args);
        const keep = orders.filter(i => !((!i.kind || i.kind === 'invasion') && i.attacker_id === t.occupier
          && i.target_region === t.region && i.origin_region === order.pre_state_ref.origin));
        expect(orders.length - keep.length).toBe(1);
        return [keep, trace, goals];
      });
      try { e.stepMonth(n); expect(spy).toHaveBeenCalledTimes(1); } finally { spy.mockRestore(); }
      let actual = 0, skipped = 0;
      for (let j = m; j <= end; j++) {
        if (j > n) e.stepMonth(j);
        const owns = run.seriesStates[j].regions[t.region].controller === t.actor;
        actual += Number(owns);
        skipped += Number(j < n ? owns : e.state.regions[t.region].controller === t.actor);
      }
      const path = (log: Incident[]) => log.filter(i => i.month_index >= n && i.month_index <= end && i.region_id === t.region
        && ['battle','control_changed','infiltration_completed','infiltration_aborted','infiltration_resisted'].includes(i.kind))
        .map(i => [monthLabel(i.month_index), i.kind, i.roles.actor ?? i.roles.attacker, i.outcome.objective_outcome]);
      results.push({ amplitude, seed, ...t, removed: monthLabel(n), actual, skipped, before: path(run.chronicle), after: path(e.chronicle) });
    }
  }
  expect(results.length).toBeGreaterThan(0);
  writeFileSync(process.env.THIRD_OUTPUT!, JSON.stringify(results));
}, 600000);
