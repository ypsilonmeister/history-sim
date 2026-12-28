/** 手動対照。実行法と測定範囲は docs/decisions/2026-12-29_issue-226_garrison-recovery.md。 */
import { strict as assert } from 'node:assert';
import { writeFileSync } from 'node:fs';
import { it } from 'vitest';
import { IncidentEngine, type Incident, type StateDiff } from '../src/engine/incident/index.ts';
import { monthLabel } from '../src/engine/integration/text.ts';
import { launch } from './horizon.ts';
import { national } from './measure-front-continuity.ts';
import { skipOnce } from './skipOnce.ts';

type Run = ReturnType<typeof national>['run'];
type Series = { actor: string; defender: string; region: string; months: number[] };
type Mode = 'control' | 'population' | 'devastation' | 'both';

function repeated(run: Run) {
  const groups = new Map<string, Series>();
  const attacks = new Set(run.chronicle.filter(i => launch(i)?.kind === 'invasion').map(i => i.campaign_id));
  const since = new Map<string, number>();
  for (let month = run.first; month <= run.last; month++) {
    const before = run.timeline.keyframes.get(month - 1)!.state.regions;
    for (const i of run.chronicle) {
      if (i.month_index !== month || i.kind !== 'battle' || !i.region_id) continue;
      const region = i.region_id;
      const { attacker: actor, defender } = i.roles;
      if (typeof actor !== 'string' || typeof defender !== 'string' || defender !== before[region].controller) continue;
      if (i.outcome.objective_outcome !== 'failed_garrison_held' || !attacks.has(i.campaign_id)) continue;
      const key = JSON.stringify([actor, region, defender, since.get(region)]);
      if (!groups.has(key)) groups.set(key, { actor, region, defender, months: [] });
      groups.get(key)!.months.push(month);
    }
    for (const [rid, r] of Object.entries(before)) {
      if (r.controller !== run.seriesStates[month].regions[rid].controller) since.set(rid, month);
    }
  }
  return [...groups.values()].filter(x => x.months.length >= 2);
}

// この再開用エンジンだけで、対象の合戦が現地に書く差分を識別する。
// 同じ月・地域の別の事件や、出撃元・援軍元の人口には触れない。
function isolate(e: IncidentEngine, x: Series, mode: Mode) {
  const ctx = e.ctx;
  const emit = ctx.emit.bind(ctx);
  const set = ctx.set.bind(ctx);
  const battles = new WeakMap<StateDiff[], Incident>();
  const removed = { population: 0, devastation: 0 };
  ctx.emit = (kind, args) => {
    const event = emit(kind, args);
    if (kind === 'battle' && event.region_id === x.region) battles.set(event.state_diffs, event);
    return event;
  };
  ctx.set = (diffs, section, key, field, value) => {
    if (diffs && section === 'regions' && key === x.region && (field === 'population' || field === 'devastation')
      && (mode === field || mode === 'both')) {
      const event = battles.get(diffs);
      if (event?.roles.attacker === x.actor && event.roles.defender === x.defender) {
        const before = e.state.regions[key][field];
        assert(typeof value === 'number');
        const change = field === 'population' ? before - value : value - before;
        assert(change >= 0);
        removed[field] += change;
        return;
      }
    }
    set(diffs, section, key, field, value);
  };
  return removed;
}

function replay(run: Run, x: Series, mode: Mode, skip?: number) {
  const start = skip ?? x.months[0];
  const e = IncidentEngine.fromSnapshot(run.timeline.keyframes.get(start - 1)!);
  const removed = isolate(e, x, mode);
  const r = e.state.regions[x.region];
  const fights = [];
  let month = start;
  for (; month <= run.last; month++) {
    const offset = e.chronicle.length;
    if (month === skip) skipOnce(e, { kind: 'invasion', month, actor: x.actor, region: x.region });
    else e.stepMonth(month);
    for (const i of e.chronicle.slice(offset)) {
      if (i.kind !== 'battle' || i.region_id !== x.region || i.roles.attacker !== x.actor
        || i.roles.defender !== x.defender) continue;
      const total = i.pre_state_ref.defender_troops;
      const loss = i.outcome.defender_losses;
      assert(typeof total === 'number' && typeof loss === 'number');
      fights.push({ month, objective: i.outcome.objective_outcome, total, remaining: total - loss,
        population: r.population, devastation: r.devastation, garrison: r.garrison });
    }
    if (r.controller !== x.defender) break;
  }
  if (mode === 'control' && skip === undefined) {
    const end = Math.min(month, run.last);
    const frame = run.timeline.keyframes.get(end)!;
    assert.deepEqual(e.state, frame.state);
    assert.deepEqual(e.rngCounters, frame.rng_counters);
    assert.deepEqual(e.chronicle, run.chronicle.filter(i => i.month_index >= start && i.month_index <= end));
  }
  if (mode !== 'control') {
    if (mode !== 'population') assert(removed.devastation > 0);
    if (mode !== 'devastation') assert(removed.population > 0);
  }
  const transfer = [...e.chronicle].reverse().find(i => i.month_index === month && i.region_id === x.region
    && i.kind === 'control_changed' && i.outcome.controller === r.controller);
  const infiltration = transfer && e.chronicle.some(i =>
    i.kind === 'infiltration_completed' && transfer.causal_links.includes(i.incident_id));
  const via = infiltration ? 'infiltration' : transfer?.campaign_id ? 'occupation' : 'other';
  const next = e.chronicle.map(launch).find(y => y?.kind === 'invasion' && y.actor === x.actor && y.region === x.region);
  return { change: month <= run.last ? { month: monthLabel(month), holder: r.controller, via } : null,
    next: next ? monthLabel(next.month) : null, removed, fights };
}

it('守備が残る連戦を、1回の見送り・現地人口・荒廃の対照で追う', () => {
  const out = process.env.GARRISON_OUTPUT;
  assert(out, 'GARRISON_OUTPUT に結果の出力先を指定する');
  const { run, report, facts } = national({}, undefined, 0, 0);
  assert.deepEqual(run.invariantViolations, []);
  const series = repeated(run);
  assert(series.length > 0);
  const rows = series.map(x => {
    const control = replay(run, x, 'control');
    const battles = control.fights.filter(b => x.months.includes(b.month) || b.objective === 'occupied');
    assert.deepEqual(battles.filter(b => b.objective === 'failed_garrison_held').map(b => b.month), x.months);
    const skipped = battles.map(({ month }) => {
      const { change, next } = replay(run, x, 'control', month);
      return { month: monthLabel(month), held: x.months.includes(month), change, next };
    });
    return { ...x, control, skipped, population: replay(run, x, 'population'),
      devastation: replay(run, x, 'devastation'), both: replay(run, x, 'both') };
  });
  writeFileSync(out, JSON.stringify({ baseline: report, facts, rows }, null, 2));
}, 600_000);
