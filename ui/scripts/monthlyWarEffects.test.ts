/** #226 手動比較。docs/decisions/2026-12-30_issue-226_monthly-war-effects.md */
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { it, vi } from 'vitest';
import { IncidentEngine, type Incident, type State } from '../src/engine/incident/index.ts';
import * as processes from '../src/engine/incident/processes.ts';
import { relationKind } from '../src/engine/incident/relations.ts';
import { factionTotalTroops } from '../src/engine/incident/state.ts';
import { launch } from './horizon.ts';
import { national } from './measure-front-continuity.ts';
import { retryHistory, type Fight } from './retryHistory.ts';

const months = 12;
type Run = ReturnType<typeof national>['run'];

function measure(state: State, events: Incident[], x: Fight) {
  const troops = (id: string) => ({
    mobile: Object.values(state.regions).reduce((n, r) => n + (r.controller === id ? r.mobilizable_troops : 0), 0),
    total: factionTotalTroops(state, id),
    exhaustion: state.factions[id].exhaustion,
    overlord: state.factions[id].overlord ?? null,
  });
  const attacks = events.map(launch).filter(i => i?.kind === 'invasion');
  return {
    attacker: troops(x.actor), defender: troops(x.defender),
    target: {
      garrison: state.regions[x.region].garrison, devastation: state.regions[x.region].devastation,
      events: events.filter(i => i.region_id === x.region).map(i => ({
        kind: i.kind, actor: i.roles.attacker ?? i.roles.actor, result: i.outcome.objective_outcome,
      })),
    },
    held: Number(state.regions[x.region].controller === x.actor),
    relation: relationKind(state, x.actor, x.defender),
    repeat: attacks.filter(i => i?.actor === x.actor && i.region === x.region).length,
    counter: attacks.filter(i => i?.actor === x.defender && i.region === x.origin).length,
    elsewhere: attacks.filter(i => i?.actor === x.defender && i.region !== x.origin).length,
  };
}

function replay(run: Run, x: Fight, skipFirst: boolean, blockLater: boolean) {
  const e = IncidentEngine.fromSnapshot(run.timeline.keyframes.get(x.month - 1)!);
  const decide = processes.evaluateDecisions;
  const removed: number[] = [];
  const spy = vi.spyOn(processes, 'evaluateDecisions').mockImplementation((...args) => {
    const [orders, trace, goals] = decide(...args);
    const month = args[4];
    const keep = orders.filter(i => {
      if (!(month === x.month ? skipFirst : blockLater)) return true;
      if ((i.kind && i.kind !== 'invasion') || i.scheduled || i.attacker_id !== x.actor
        || i.target_region !== x.region) return true;
      removed.push(month);
      return false;
    });
    return [keep, trace, goals];
  });
  try {
    const values = Array.from({ length: months }, (_, offset) => {
      const month = x.month + offset;
      const start = e.chronicle.length;
      e.stepMonth(month);
      if (removed.length === 0) assert.deepEqual(e.state, run.timeline.keyframes.get(month)!.state);
      return measure(e.state, e.chronicle.slice(start), x);
    });
    assert.equal(removed.filter(m => m === x.month).length, Number(skipFirst));
    assert.equal(values[0].repeat, Number(!skipFirst));
    if (blockLater) assert(values.slice(1).every(v => !v.repeat));
    return { removed, values };
  } finally {
    spy.mockRestore();
  }
}

it('撃退後の再挑戦について出兵と見送りの月次差を追う', () => {
  const out = process.env.WAR_EFFECTS_OUTPUT;
  assert(out);
  const { run, report } = national({});
  assert.deepEqual(run.invariantViolations, []);
  const h = retryHistory();
  h.read(run.chronicle, run.last + 1);
  const eligible = h.retries.filter(x => x.month + months - 1 <= run.last);
  assert(eligible.length);
  const rows = eligible.map(x => {
    const actual = Array.from({ length: months }, (_, offset) => {
      const m = x.month + offset;
      return measure(run.timeline.keyframes.get(m)!.state, run.chronicle.filter(i => i.month_index === m), x);
    });
    const skipped = replay(run, x, true, false);
    const once = replay(run, x, false, true);
    const none = replay(run, x, true, true);
    assert.deepEqual(actual[0], once.values[0]);
    assert.deepEqual(skipped.values[0], none.values[0]);
    return { x, actual, skipped, once, none };
  });
  writeFileSync(out, JSON.stringify({ report, retries: h.retries.length, months, rows }));
}, 1_800_000);
