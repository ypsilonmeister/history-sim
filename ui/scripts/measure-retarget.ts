// #226 支配者交代後の浸透を翌月初に切り上げる対照。通常の走行には組み込まない。
import assert from 'node:assert/strict';
import { IncidentEngine, type Incident, type State, type Infiltration } from '../src/engine/incident/index.ts';
import { abortInfiltration } from '../src/engine/incident/reconcile.ts';
import { isActiveInfiltrationAgent } from '../src/engine/incident/state.ts';
import { monthLabel } from '../src/engine/integration/text.ts';
import { national } from './measure-front-continuity.ts';
import { seatForecast } from './seatForecast.ts';

type Game = ReturnType<typeof national>;
type Change = { month: number; id: string };

export function decisions(events: Pick<Incident, 'kind' | 'outcome'>[], state: Pick<State, 'infiltrations'>) {
  const ids = new Set<string>();
  for (const event of events) {
    if (event.kind !== 'infiltration_retargeted') continue;
    const id = event.outcome.infiltration_id;
    assert(typeof id === 'string' && state.infiltrations?.[id]);
    if (state.infiltrations[id].phase === 'active') ids.add(id);
  }
  return [...ids].sort();
}

function stop(engine: IncidentEngine, id: string, month: number) {
  assert.equal(engine.currentMonth, month - 1);
  assert.equal(engine.state.infiltrations?.[id].phase, 'active');
  engine.ctx.month_index = month;
  abortInfiltration(engine.ctx, id, 'experiment_retarget');
}

// その月の終了後に初めて次月の中断対象を決める。以後の再着手は制限しない。
export function policy(choose: (change: Change, work: Infiltration) => boolean = () => true) {
  return (e: IncidentEngine) => {
    const step = e.stepMonth.bind(e);
    let pending: string[] = [];
    e.stepMonth = m => {
      for (const id of pending) stop(e, id, m);
      const start = e.chronicle.length;
      step(m);
      pending = decisions(e.chronicle.slice(start), e.state)
        .filter(id => choose({ id, month: m }, e.state.infiltrations![id]));
    };
  };
}

export function summary({ run, report, facts, assignments }: Game) {
  assert.deepEqual(run.invariantViolations, []);
  const stopped = run.chronicle.filter(i => i.kind === 'infiltration_aborted' && i.outcome.reason === 'experiment_retarget')
    .map(i => [monthLabel(i.month_index), i.outcome.infiltration_id]);
  const south = run.chronicle.filter(i => i.kind === 'control_changed' && i.region_id === 'omi_south')
    .map(i => [monthLabel(i.month_index), i.roles.attacker]);
  return { stopped, south, mino: transfers(run.chronicle, 'mino'), odaMonths: Object.values(run.seriesStates).filter(s => s.regions.omi_south.controller === 'oda').length,
    summary: report.summary, passed: Object.keys(report.statuses).filter(k => report.statuses[k] === '合格（発生）'),
    trace: Object.keys(assignments).filter(k => assignments[k].passed), facts: Object.keys(facts).filter(k => facts[k]) };
}

// 工作が移譲の契機で、自軍の占領が定着する場合もある。占領者は別に残す。
export function transfers(log: Incident[], region: string) {
  const completed = new Map(log.filter(e => e.kind === 'infiltration_completed').map(e => [e.incident_id, e]));
  return log.filter(e => e.kind === 'control_changed' && e.region_id === region).map(e => {
    const work = e.causal_links.map(id => completed.get(id)).find(Boolean);
    assert(work || e.campaign_id);
    return { month: monthLabel(e.month_index), to: e.roles.attacker, from: e.roles.defender,
      occupier: e.pre_state_ref.occupier, via: work ? 'infiltration' : 'campaign', agent: work?.roles.agent };
  });
}

function replay({ run }: Game, { month, id }: Change) {
  const frame = run.timeline.keyframes.get(month)!;
  const i = frame.state.infiltrations![id];
  const { actor, target_region: region, agent, target_faction: holder } = i;
  const end = Math.min(month + 12, run.last);
  const keep = IncidentEngine.fromSnapshot(frame);
  const cut = IncidentEngine.fromSnapshot(frame);
  stop(cut, id, month + 1);
  const count = () => ({ held: 0, defended: 0, all: 0, busy: 0, owners: [] as (string | null)[] });
  const continued = count(), stopped = count();
  function observe(state: State, out: ReturnType<typeof count>) {
    const owner = state.regions[region].controller;
    out.owners.push(owner);
    out.held += Number(owner === actor);
    out.defended += Number(holder !== null && owner === holder);
    out.all += Object.values(state.regions).filter(r => r.controller === actor).length;
    out.busy += Number(isActiveInfiltrationAgent(state, agent));
  }
  for (let j = month + 1; j <= end; j++) {
    keep.stepMonth(j);
    const original = run.timeline.keyframes.get(j)!;
    assert.deepEqual(keep.state, original.state);
    assert.deepEqual(keep.rngCounters, original.rng_counters);
    cut.stepMonth(j);
    observe(keep.state, continued);
    observe(cut.state, stopped);
  }
  const next = cut.chronicle.filter(e => e.kind === 'infiltration_started' && e.roles.actor === actor);
  const restart = next.find(e => e.region_id === region);
  const reuse = next.find(e => e.roles.agent === agent);
  const outcome = (x: Infiltration) => x.phase === 'aborted'
    ? keep.chronicle.find(e => e.incident_id === x.last_incident_id)!.kind : x.phase;
  return { id, actor, region, agent, holder, month: monthLabel(month), progress: i.progress,
    ...seatForecast(frame.state, frame.config, actor, region, month + 1),
    months: end - month, outcome: outcome(keep.state.infiltrations![id]),
    continued: { ...continued, transfers: transfers(keep.chronicle, region) },
    stopped: { ...stopped, transfers: transfers(cut.chronicle, region) },
    restart: restart ? restart.month_index - month : null,
    reuse: reuse ? { delay: reuse.month_index - month, region: reuse.region_id } : null };
}

function measure(amplitude: number, seed: number) {
  const base = national({}, undefined, amplitude, seed);
  const { run } = base;
  const events = run.chronicle.filter(i => i.kind === 'infiltration_retargeted');
  const changes = [...new Set(events.map(e => e.month_index))].flatMap(month =>
    decisions(events.filter(e => e.month_index === month), run.timeline.keyframes.get(month)!.state)
      .map(id => ({ month, id })));
  const trials = changes.filter(c => c.month < run.last);
  const rows = trials.map(c => replay(base, c));
  const all = summary(national({}, policy(), amplitude, seed));
  const singles = amplitude === 0 ? trials.map(c => {
    const result = summary(national({}, policy(x => x.id === c.id && x.month === c.month), amplitude, seed));
    assert.deepEqual(result.stopped, [[monthLabel(c.month + 1), c.id]]);
    return result;
  }) : [];
  return { amplitude, seed, events: events.length, decisions: changes.length, rows, base: summary(base), all, singles };
}

export type RetargetRun = ReturnType<typeof measure>;

export function main(args: string[]) {
  const [amp, start, end] = args.map(Number);
  assert(args.length === 3 && args.every(a => /^\d+$/.test(a)));
  assert((amp === 0 || amp === 20) && start < end && end <= (amp === 0 ? 1 : 20));
  for (let seed = start; seed < end; seed++) console.log(JSON.stringify(measure(amp, seed)));
}
