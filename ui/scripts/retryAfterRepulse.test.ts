/** #226 手動比較。docs/decisions/2026-12-30_issue-226_retry-after-repulse.md */
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { it, vi } from 'vitest';
import { IncidentEngine, type Incident } from '../src/engine/incident/index.ts';
import * as processes from '../src/engine/incident/processes.ts';
import { controlReversalDiagnostics } from '../src/spine/controlReversals.ts';
import { national } from './measure-front-continuity.ts';
import { launch } from './horizon.ts';
import { skipOnce } from './skipOnce.ts';

type Mode = 'default' | 'once' | 'until' | 'counter' | 'recovering';
type Fight = {
  actor: string; region: string; defender: string; month: number; origin: string; commander: string;
  attack: number; defense: number; result: string;
};
const key = (actor: string, region: string, defender: string) => JSON.stringify([actor, region, defender]);

// 初戦だけを記録する。支配・占領が変わった地域では以前の相手への記憶を使わない。
function history() {
  const last = new Map<string, Fight>();
  const fights: Fight[] = [], retries: Fight[] = [];
  let cursor = 0;
  function read(log: Incident[], before: number) {
    const orders = new Map<string, Incident>();
    while (cursor < log.length && log[cursor].month_index < before) {
      const i = log[cursor++];
      for (const d of i.state_diffs) {
        const region = /^regions\.(.+)\.(controller|occupier)$/.exec(d.path)?.[1];
        if (region) for (const [k, x] of last) if (x.region === region) last.delete(k);
      }
      if (!i.campaign_id) continue;
      if (launch(i)?.kind === 'invasion') orders.set(i.campaign_id, i);
      if (i.kind !== 'battle') continue;
      const order = orders.get(i.campaign_id);
      orders.delete(i.campaign_id);
      const { attacker: actor, defender } = i.roles;
      const region = i.region_id, p = i.pre_state_ref;
      if (!order || order.month_index !== i.month_index || !region || typeof actor !== 'string'
        || typeof defender !== 'string' || p.controller !== defender || p.occupier) continue;
      const x = {
        actor, region, defender, month: i.month_index, origin: String(order.pre_state_ref.origin),
        commander: String(order.roles.attacker_commander), attack: Number(p.attacker_troops),
        defense: Number(p.defender_troops), result: String(i.outcome.objective_outcome),
      };
      assert(x.attack > 0 && x.defense >= 0);
      const k = key(actor, region, defender);
      if (last.get(k)?.result === 'repulsed') retries.push(x);
      fights.push(x);
      last.set(k, x);
    }
  }
  return { read, last, fights, retries };
}

function play(mode: Mode) {
  const h = history();
  const held = new Set<Fight>();
  const mobile = new Map<number, Record<string, number>>();
  const scores = new Map<string, number>();
  const deferred: { month: number; actor: string; region: string; previous: Fight;
    priorStrength: number; strength: number; counter?: Fight }[] = [];
  const decide = processes.evaluateDecisions;
  const spy = vi.spyOn(processes, 'evaluateDecisions');
  try {
    const base = national({}, e => {
      spy.mockImplementation((...args) => {
        const [state, , , amp, month] = args;
        assert.equal(amp, 0);
        h.read(e.chronicle, month);
        mobile.set(month, Object.fromEntries(Object.entries(state.regions).map(([id, r]) => [id, r.mobilizable_troops])));
        assert.equal(args[6], undefined);
        args[6] = v => {
          if (v.reason === 'selected') scores.set(key(v.attacker, v.target, String(month)), v.terms.strength);
        };
        const [orders, trace, goals] = decide(...args);
        const keep = orders.filter(i => {
          if (mode === 'default' || (i.kind && i.kind !== 'invasion') || i.scheduled) return true;
          const actor = i.attacker_id, region = i.target_region, r = state.regions[region];
          if (!r.controller || r.occupier || r.controller === actor) return true;
          const prev = h.last.get(key(actor, region, r.controller));
          if (prev?.result !== 'repulsed' || prev.origin !== i.origin_region || prev.commander !== i.commander_id
            || (mode !== 'until' && held.has(prev))) return true;
          const a = scores.get(key(actor, region, String(prev.month)));
          const b = scores.get(key(actor, region, String(month)));
          assert(a !== undefined && b !== undefined);
          if (b > a) return true;
          const counter = h.fights.find(f => f.month > prev.month && f.actor === prev.defender
            && f.defender === actor && f.origin === region && f.region === prev.origin);
          if (mode === 'counter' && !counter) return true;
          if (mode === 'recovering') {
            const available = (m: number) => mobile.get(m)![prev.origin];
            if (available(month) <= available(month - 1) || available(month) >= available(prev.month)) return true;
          }
          held.add(prev);
          deferred.push({ month, actor, region, previous: prev, priorStrength: a, strength: b, counter });
          return false;
        });
        return [keep, trace, goals];
      });
    });
    const { run, report, facts, observation, assignments } = base;
    h.read(run.chronicle, run.last + 1);
    assert.deepEqual(run.invariantViolations, []);
    const summary = {
      mode, report, facts, goals: Object.keys(assignments).filter(k => assignments[k].passed),
      missedExact: Object.keys(assignments).filter(k => assignments[k].tier === 'exact' && !assignments[k].exact),
      control: Object.fromEntries(Object.entries(run.state.regions).map(([id, r]) => [id, r.controller])),
      heads: Object.fromEntries(Object.entries(run.state.factions).map(([id, f]) => [id, f.head])),
      reversals: controlReversalDiagnostics(observation, Object.keys(run.state.regions)).returns,
      deferred, retries: h.retries, total: h.fights.length,
      occupied: h.fights.filter(x => x.result === 'occupied'), repulsed: h.fights.filter(x => x.result === 'repulsed').length,
    };
    return { run, summary };
  } finally {
    spy.mockRestore();
  }
}

function postpone(run: ReturnType<typeof national>['run'], x: Fight) {
  if (x.month === run.last) return { x, status: 'end' };
  const frame = run.timeline.keyframes.get(x.month - 1)!;
  const control = IncidentEngine.fromSnapshot(frame);
  control.stepMonth(x.month);
  assert.deepEqual(control.state, run.timeline.keyframes.get(x.month)!.state);
  const e = IncidentEngine.fromSnapshot(frame);
  skipOnce(e, { ...x, kind: 'invasion' });
  e.stepMonth(x.month + 1);
  const h = history();
  h.read(e.chronicle, x.month + 2);
  const y = h.fights.find(f => f.month === x.month + 1 && f.actor === x.actor
    && f.region === x.region && f.defender === x.defender);
  return y ? { x, y, status: 'paired', change: Math.sign(y.attack * x.defense - x.attack * y.defense) }
    : { x, status: 'no_match' };
}

it('撃退後の再挑戦を個別に延期し、兵力評価に基づく保留を通期で比較する', () => {
  const file = process.env.RETRY_OUTPUT;
  assert(file);
  const { run, summary } = play('default');
  const pairs = summary.retries.map(x => postpone(run, x));
  const runs = [summary, ...(['once', 'until', 'counter', 'recovering'] as const).map(mode => play(mode).summary)];
  for (const r of runs) {
    for (const d of r.deferred) {
      assert(d.previous.month < d.month && d.strength <= d.priorStrength);
      if (r.mode === 'counter') assert(d.counter && d.previous.month < d.counter.month && d.counter.month < d.month);
    }
  }
  writeFileSync(file, JSON.stringify({ pairs, runs }, null, 2));
}, 900_000);
