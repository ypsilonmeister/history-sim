import assert from 'node:assert/strict';
import { national } from './measure-front-continuity.ts';
import { seatForecast } from './seatForecast.ts';
import { monthLabel } from '../src/engine/integration/text.ts';

function measure(amplitude: number, seed: number) {
  const finals = new Map<string, { occupier: string | null; resistsWithout: boolean; needsWin: boolean }>();
  const { run, facts, report } = national({}, e => {
    const ctx = e.ctx;
    const emit = ctx.emit.bind(ctx);
    ctx.emit = (kind, args) => {
      const record = emit(kind, args);
      if (kind === 'infiltration_completed' || kind === 'infiltration_resisted') {
        const rid = record.region_id!, actor = record.roles.actor;
        assert(typeof actor === 'string');
        const r = ctx.state.regions[rid];
        const snapshot = { ...ctx.state, regions: { ...ctx.state.regions, [rid]: { ...r, occupier: null } } };
        const resistsWithout = seatForecast(snapshot, ctx.config, actor, rid, record.month_index).resists;
        assert.equal(kind === 'infiltration_resisted', resistsWithout && r.occupier === null);
        const noWins = { ...snapshot, seat_wins: [] };
        const needsWin = !resistsWithout && seatForecast(noWins, ctx.config, actor, rid, record.month_index).resists;
        finals.set(record.incident_id, { occupier: r.occupier, resistsWithout, needsWin });
      }
      return record;
    };
  }, amplitude, seed);
  assert.deepEqual(run.invariantViolations, []);
  const log = run.chronicle;
  const rows = log.filter(i => i.kind === 'infiltration_started').map(i => {
    const m = i.month_index, region = i.region_id!, actor = i.roles.actor;
    assert(typeof actor === 'string');
    const frame = run.timeline.keyframes.get(m - 1)!;
    const defender = frame.state.regions[region].controller;
    const previous = log.filter(b => b.kind === 'battle' && b.region_id === region && b.month_index < m
      && m - b.month_index <= frame.config.REASON_WINDOW_MONTHS && b.roles.attacker !== actor
      && b.roles.attacker !== defender && b.roles.defender === defender && defender !== null);
    const end = log.find(b => b.outcome.infiltration_id === i.outcome.infiltration_id &&
      ['infiltration_completed','infiltration_resisted','infiltration_aborted','infiltration_exposed'].includes(b.kind));
    const detail = end && finals.get(end.incident_id);
    if (end?.kind === 'infiltration_completed') {
      const change = log.find(b => b.kind === 'control_changed' && b.causal_links.includes(end.incident_id));
      assert(change && change.roles.attacker === actor && change.region_id === region);
      assert.equal(change.pre_state_ref.occupier, detail?.occupier);
    }
    const third = !!detail?.occupier && detail.occupier !== actor;
    const complete = m + 11 <= run.last;
    let held = 0;
    for (let j = m; j <= Math.min(run.last, m + 11); j++) held += Number(run.seriesStates[j].regions[region].controller === actor);
    return { actor, region, defender, start: monthLabel(m), complete, held: complete ? held : null,
      resists: seatForecast(frame.state, frame.config, actor, region, m).resists,
      previous: [...new Set(previous.map(b => b.roles.attacker))], end: end?.kind, delay: end && end.month_index - m,
      route: end?.kind !== 'infiltration_completed' ? undefined : detail?.needsWin ? 'win'
        : !detail?.resistsWithout ? 'open' : third ? 'third' : 'own',
      third, pivotal: third && detail!.resistsWithout, occupier: detail?.occupier };
  });
  return { amplitude, seed, summary: report.summary, targets: report.targets, facts: Object.values(facts).filter(Boolean).length, rows };
}

export function main(args: string[]) {
  const [amp, start, end] = args.map(Number);
  assert((amp === 0 || amp === 20) && start >= 0 && start < end && end <= 20);
  for (let seed = start; seed < end; seed++) console.log(JSON.stringify(measure(amp, seed)));
}
