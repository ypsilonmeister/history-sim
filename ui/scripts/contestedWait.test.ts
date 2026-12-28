/** 手動計測。対象と期間は docs/decisions/2026-12-29_issue-226_contested-wait.md。 */
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { it, vi } from 'vitest';
import * as processes from '../src/engine/incident/processes.ts';
import { IncidentEngine, type Incident } from '../src/engine/incident/index.ts';
import { activeInfiltrations } from '../src/engine/incident/state.ts';
import { monthLabel } from '../src/engine/integration/text.ts';
import { compareControl, launch, type Campaign, type Control } from './horizon.ts';
import { national } from './measure-front-continuity.ts';
import { skipOnce } from './skipOnce.ts';

type Run = ReturnType<typeof national>['run'];
const months = 12;

function trials(run: Run) {
  const seen = new Set<string>();
  return run.chronicle.flatMap(i => {
    const x = launch(i);
    if (x?.kind !== 'invasion') return [];
    const { actor, region, month } = x;
    const frame = run.timeline.keyframes.get(month - 1)!;
    const defender = frame.state.regions[region].controller;
    if (defender === null || actor === defender) return [];
    const key = JSON.stringify([actor, region, defender]);
    const first = !seen.has(key);
    seen.add(key);
    const prior = run.chronicle.filter(b => b.kind === 'battle' && b.region_id === region
      && b.month_index < month && month - b.month_index <= frame.config.REASON_WINDOW_MONTHS
      && b.roles.defender === defender && typeof b.roles.attacker === 'string'
      && b.roles.attacker !== actor && b.roles.attacker !== defender);
    const rivals = [...new Set(prior.map(b => b.roles.attacker))];
    const working = activeInfiltrations(frame.state).some(([, a]) => a.actor === actor && a.target_region === region);
    const joint = run.chronicle.some(b => b.month_index === month && b.kind === 'infiltration_started'
      && b.roles.actor === actor && b.region_id === region);
    return [{ ...x, defender, first, rivals, working, joint }];
  });
}

// 月末支配の交替だけを数える。同月内で取り戻した場合は交替に含めない。
function changes(x: Campaign, defender: string, states: Control[], log: Incident[]) {
  let previous: string | null = defender;
  return states.flatMap((regions, offset) => {
    const holder = regions[x.region].controller;
    if (previous === holder) return [];
    previous = holder;
    const month = x.month + offset;
    const transfer = log.filter(i => i.month_index === month && i.region_id === x.region
      && i.kind === 'control_changed' && i.outcome.controller === holder).at(-1);
    const infiltration = transfer && log.some(i =>
      i.kind === 'infiltration_completed' && transfer.causal_links.includes(i.incident_id));
    const via = infiltration ? 'infiltration' : transfer?.campaign_id ? 'occupation' : 'other';
    return [{ month: monthLabel(month), holder, via }];
  });
}

// 判断の結果だけを差し替え、盤面・他の命令・次月以降の判断は通常どおりにする。
type Orders = typeof processes.evaluateDecisions;
function filterOrders<T>(filter: (orders: ReturnType<Orders>[0], state: Parameters<Orders>[0],
  month: number) => ReturnType<Orders>[0], run: () => T) {
  const decide = processes.evaluateDecisions;
  const spy = vi.spyOn(processes, 'evaluateDecisions').mockImplementation((...args) => {
    const [orders, trace, goals] = decide(...args);
    return [filter(orders, args[0], args[4]), trace, goals];
  });
  try { return run(); } finally { spy.mockRestore(); }
}

type Trial = ReturnType<typeof trials>[number];

function nextMonth(x: Trial, log: Incident[]) {
  const events = log.filter(i => i.month_index === x.month + 1 && i.region_id === x.region);
  const intrigue = events.find(i => i.kind.startsWith('intrigue_') && i.roles.actor === x.actor
    && i.roles.target_kind === 'region');
  const battle = events.find(i => i.kind === 'battle' && i.roles.attacker === x.actor);
  return { intrigue: intrigue?.kind, defense: battle?.pre_state_ref.defender_troops,
    losses: battle?.outcome.defender_losses, result: battle?.outcome.objective_outcome };
}

function compare(run: Run, x: Trial) {
  const frame = run.timeline.keyframes.get(x.month - 1)!;
  const actual = Array.from({ length: months }, (_, j) => run.seriesStates[x.month + j].regions);
  function replay(omitIntrigue: boolean) {
    const e = IncidentEngine.fromSnapshot(frame);
    const skipped: Control[] = [];
    let removed = 0;
    for (let m = x.month; m < x.month + months; m++) {
      if (m === x.month) skipOnce(e, x);
      else if (omitIntrigue && m === x.month + 1) {
        filterOrders(orders => {
          const rest = orders.filter(i => !(i.kind === 'intrigue' && i.actor_id === x.actor
            && i.target_kind === 'region' && i.target_id === x.region));
          removed = orders.length - rest.length;
          return rest;
        }, () => e.stepMonth(m));
        if (!removed) return null;
        assert.equal(removed, 1);
      } else e.stepMonth(m);
      skipped.push(Object.fromEntries(Object.entries(e.state.regions).map(([id, r]) => [id, { controller: r.controller }])));
    }
    const horizon = compareControl(x, frame.state.regions, actual, skipped).find(h => h.months === months)!;
    return { horizon, changes: changes(x, x.defender, skipped, e.chronicle), next: nextMonth(x, e.chronicle) };
  }
  const wait = replay(false)!;
  const jointDetail = x.joint ? { now: nextMonth(x, run.chronicle), wait: wait.next, withoutIntrigue: replay(true) } : undefined;
  return { ...x, start: monthLabel(x.month), horizon: wait.horizon, actual: changes(x, x.defender, actual, run.chronicle),
    skipped: wait.changes, jointDetail };
}

// 通期では実行前の命令だけで判定する。結果の記録から浸透開始を拾う単発比較とは分ける。
function deferJoint() {
  const deferred: { month: string; actor: string; region: string }[] = [];
  const { run, report, facts, assignments } = filterOrders((orders, state, month) => orders.filter(i => {
    if ((i.kind !== undefined && i.kind !== 'invasion') || i.scheduled) return true;
    const actor = i.attacker_id, region = i.target_region;
    const defender = state.regions[region].controller;
    if (defender === null || actor === defender) return true;
    if (!orders.some(a => a.kind === 'infiltration' && a.actor_id === actor && a.target_region === region)) return true;
    deferred.push({ month: monthLabel(month), actor, region });
    return false;
  }), () => national({}, undefined, 0, 0));
  assert.deepEqual(run.invariantViolations, []);
  assert(deferred.length > 0);
  return { deferred, report, facts, passed: Object.keys(assignments).filter(k => assignments[k].passed) };
}

type Row = ReturnType<typeof compare>;

function tally(rows: Row[]) {
  return {
    total: rows.length,
    now: rows.filter(r => r.horizon.target > 0).length,
    tied: rows.filter(r => r.horizon.target === 0).length,
    wait: rows.filter(r => r.horizon.target < 0).length,
    waitLosesHome: rows.filter(r => r.horizon.retained > 0).length,
    waitGainsHome: rows.filter(r => r.horizon.retained < 0).length,
    targetMonthsNowMinusWait: rows.reduce((n, r) => n + r.horizon.target, 0),
  };
}

function summarize(rows: Row[]) {
  const contested = rows.filter(r => r.rivals.length > 0);
  return { all: tally(rows), joint: tally(rows.filter(r => r.joint)), noRival: tally(rows.filter(r => !r.rivals.length)), contested: tally(contested),
    working: tally(contested.filter(r => r.working)), idle: tally(contested.filter(r => !r.working)) };
}

it('他家の先行する合戦と自家の浸透で分け、侵攻を1回見送った後の支配を比べる', () => {
  const out = process.env.CONTESTED_OUTPUT;
  assert(out, 'CONTESTED_OUTPUT に結果の出力先を指定する');
  const { run, report, facts, assignments } = national({}, undefined, 0, 0);
  assert.deepEqual(run.invariantViolations, []);
  const all = trials(run);
  const samples = all.filter(x => x.month + months - 1 <= run.last);
  assert(samples.length > 0);
  const controls = new Set(samples.map(x => x.month));
  for (const month of controls) {
    const e = IncidentEngine.fromSnapshot(run.timeline.keyframes.get(month - 1)!);
    e.stepMonth(month);
    const frame = run.timeline.keyframes.get(month)!;
    assert.deepEqual(e.state, frame.state);
    assert.deepEqual(e.rngCounters, frame.rng_counters);
    assert.deepEqual(e.chronicle, run.chronicle.filter(i => i.month_index === month));
  }
  const rows = samples.map(x => compare(run, x));
  // 仮説の発端の2地域を除く集計。判断・見送りの対象選びには使わない。
  const rest = rows.filter(r => r.region !== 'omi_north' && r.region !== 'shimousa');
  const summary = { full: summarize(rows), rest: summarize(rest), first: summarize(rows.filter(r => r.first)),
    restFirst: summarize(rest.filter(r => r.first)) };
  writeFileSync(out, JSON.stringify({ baseline: report, facts, controls: controls.size,
    passed: Object.keys(assignments).filter(k => assignments[k].passed), incomplete: all.length - rows.length,
    summary, rows, policy: deferJoint() }, null, 2));
}, 600_000);
