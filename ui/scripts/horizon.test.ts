/** 手動の対照実験。実行法は docs/decisions/2026-12-28_issue-226_horizon.md。 */
import { writeFileSync } from 'node:fs';
import { expect, it, vi } from 'vitest';
import { IncidentEngine, type AnyIntent } from '../src/engine/incident/index.ts';
import * as processes from '../src/engine/incident/processes.ts';
import { monthLabel } from '../src/engine/integration/text.ts';
import { national } from './measure-front-continuity.ts';
import { compareControl, firstLaunches, launch, summarize, type Campaign, type Control } from './horizon.ts';

function matches(i: AnyIntent, x: Campaign) {
  if (i.kind === 'infiltration') {
    return x.kind === 'infiltration' && i.actor_id === x.actor && i.target_region === x.region;
  }
  return (i.kind === undefined || i.kind === 'invasion') && !i.scheduled && x.kind === 'invasion'
    && i.attacker_id === x.actor && i.target_region === x.region;
}

function skipOnce(engine: IncidentEngine, x: Campaign) {
  const decide = processes.evaluateDecisions;
  const spy = vi.spyOn(processes, 'evaluateDecisions').mockImplementationOnce((...args) => {
    const [intents, trace, goals] = decide(...args);
    const rest = intents.filter(i => !matches(i, x));
    expect(intents.length - rest.length).toBe(1);
    return [rest, trace, goals];
  });
  try {
    engine.stepMonth(x.month);
    expect(spy).toHaveBeenCalledTimes(1);
  } finally {
    spy.mockRestore();
  }
}

it('既定の各攻略の初回命令だけを見送り、全国の月次判断を続ける', () => {
  const out = process.env.HORIZON_OUTPUT;
  if (!out) throw new Error('HORIZON_OUTPUT に結果の出力先を指定する');
  const { run, report, facts } = national({});
  expect(run.invariantViolations).toEqual([]);
  const frame = (m: number) => run.timeline.keyframes.get(m - 1)!;
  const trials = firstLaunches(run.chronicle, m => frame(m).state);
  expect(trials.length).toBeGreaterThan(0);
  const months = new Set(trials.map(x => x.month));
  for (const m of months) {
    const control = IncidentEngine.fromSnapshot(frame(m));
    control.stepMonth(m);
    expect(control.state).toEqual(run.timeline.keyframes.get(m)!.state);
  }
  const rows = trials.map(x => {
    const engine = IncidentEngine.fromSnapshot(frame(x.month));
    const skipped: Control[] = [];
    const actual: Control[] = [];
    for (let m = x.month; m <= Math.min(x.month + 35, run.last); m++) {
      if (m === x.month) skipOnce(engine, x);
      else engine.stepMonth(m);
      actual.push(run.seriesStates[m].regions);
      skipped.push(Object.fromEntries(Object.entries(engine.state.regions).map(([k, r]) =>
        [k, { controller: r.controller }])));
    }
    const next = engine.chronicle.map(launch).find(y => y && y.actor === x.actor && y.region === x.region
      && y.month > x.month);
    const history = (log: typeof run.chronicle) => log.filter(i => i.region_id === x.region
      && i.month_index >= x.month && i.month_index < x.month + actual.length
      && (i.kind === 'control_changed' || launch(i))).map(i => ({
        month: monthLabel(i.month_index), kind: i.kind, actor: i.roles.attacker ?? i.roles.actor,
      }));
    return { ...x, start: monthLabel(x.month), next: next ? { kind: next.kind, delay: next.month - x.month } : null,
      history: { actual: history(run.chronicle), skipped: history(engine.chronicle) },
      observed: actual.length, horizons: compareControl(x, frame(x.month).state.regions, actual, skipped) };
  });
  const summary = {
    all: summarize(rows),
    invasion: summarize(rows.filter(r => r.kind === 'invasion')),
    infiltration: summarize(rows.filter(r => r.kind === 'infiltration')),
  };
  writeFileSync(out, JSON.stringify({ baseline: report, facts, controls: months.size, summary, rows }, null, 2));
}, 600_000);
