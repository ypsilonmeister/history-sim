/** #226 手動比較。docs/decisions/2026-12-30_issue-226_retry-after-repulse.md */
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { it, vi } from 'vitest';
import { IncidentEngine, type Incident, type State } from '../src/engine/incident/index.ts';
import { freeCommanders } from '../src/engine/incident/state.ts';
import * as processes from '../src/engine/incident/processes.ts';
import { controlReversalDiagnostics } from '../src/spine/controlReversals.ts';
import { national } from './measure-front-continuity.ts';
import { launch } from './horizon.ts';
import { skipOnce } from './skipOnce.ts';

const policies = {
  default: { hold: 'never', delegate: 'never' },
  once: { hold: 'once', delegate: 'never' },
  until: { hold: 'until', delegate: 'never' },
  counter: { hold: 'counter', delegate: 'never' },
  recovering: { hold: 'recovering', delegate: 'never' },
  delegate: { hold: 'never', delegate: 'always' },
  both: { hold: 'counter', delegate: 'always' },
  surpriseOnly: { hold: 'never', delegate: 'superior' },
  surprise: { hold: 'counter', delegate: 'superior' },
  expected: { hold: 'counter', delegate: 'notSuperior' },
} as const;
type Mode = keyof typeof policies;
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

function alternative(state: State, actor: string, current: string) {
  const modifier = (id: string) => processes.commanderModifier(state.persons[id].stats);
  return freeCommanders(state, actor).reduce((best, id) => modifier(id) > modifier(best) ? id : best, current);
}

function play(mode: Mode) {
  const { hold, delegate } = policies[mode];
  const switches: { month: number; actor: string; region: string; from: string; to: string;
    previous: Fight; attack: number; effVisible: number }[] = [];
  const h = history();
  const held = new Set<Fight>();
  const mobile = new Map<number, Record<string, number>>();
  const scores = new Map<string, { strength: number; attack: number; effVisible: number }>();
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
          if (v.reason !== 'selected') return;
          const { attack, effVisible } = v.estimate;
          scores.set(key(v.attacker, v.target, String(month)), { strength: v.terms.strength, attack, effVisible });
        };
        const [orders, trace, goals] = decide(...args);
        const keep = orders.filter(i => {
          if (mode === 'default' || (i.kind && i.kind !== 'invasion') || i.scheduled) return true;
          const actor = i.attacker_id, region = i.target_region, r = state.regions[region];
          if (!r.controller || r.occupier || r.controller === actor) return true;
          const prev = h.last.get(key(actor, region, r.controller));
          if (prev?.result !== 'repulsed') return true;
          const prior = scores.get(key(actor, region, String(prev.month)));
          assert(prior);
          const { attack, effVisible, strength: a } = prior;
          if (delegate === 'always' || (delegate === 'superior' && attack > effVisible)
            || (delegate === 'notSuperior' && attack <= effVisible)) {
            const from = i.commander_id;
            const to = alternative(state, actor, from);
            if (to !== from) {
              switches.push({ month, actor, region, from, to, previous: prev, attack, effVisible });
              i.commander_id = to;
              return true;
            }
          }
          if (hold === 'never' || prev.origin !== i.origin_region || prev.commander !== i.commander_id
            || (hold !== 'until' && held.has(prev))) return true;
          const b = scores.get(key(actor, region, String(month)))?.strength;
          assert(b !== undefined);
          if (b > a) return true;
          const counter = h.fights.find(f => f.month > prev.month && f.actor === prev.defender
            && f.defender === actor && f.origin === region && f.region === prev.origin);
          if (hold === 'counter' && !counter) return true;
          if (hold === 'recovering') {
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
      switches: switches.map(x => {
        const events = run.chronicle.filter(i => i.month_index === x.month && i.region_id === x.region
          && i.roles.attacker === x.actor);
        const launched = events.find(i => i.kind === 'invasion_launched');
        return { ...x, actual: launched?.roles.attacker_commander ?? null,
          rejection: events.find(i => i.kind === 'intent_rejected')?.outcome.reason };
      }),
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

type Run = ReturnType<typeof national>['run'];

function battle(log: Incident[], x: Fight) {
  const b = log.find(i => i.kind === 'battle' && i.month_index === x.month
    && i.region_id === x.region && i.roles.attacker === x.actor);
  if (!b) return null;
  return { commander: b.roles.attacker_commander, attack: b.pre_state_ref.attacker_troops,
    defense: b.pre_state_ref.defender_troops, result: b.outcome.objective_outcome,
    attackerLosses: b.outcome.attacker_losses, defenderLosses: b.outcome.defender_losses };
}

// 前月末から一度だけ指揮官を替える。出陣処理が別の指揮官を選んだ場合も実際の戦闘を返す。
function changeCommander(run: Run, x: Fight) {
  const frame = run.timeline.keyframes.get(x.month - 1)!;
  const to = alternative(frame.state, x.actor, x.commander);
  if (to === x.commander) return [];
  const e = IncidentEngine.fromSnapshot(frame);
  const decide = processes.evaluateDecisions;
  const spy = vi.spyOn(processes, 'evaluateDecisions').mockImplementationOnce((...args) => {
    const result = decide(...args);
    let changed = 0;
    for (const i of result[0]) {
      if ((i.kind && i.kind !== 'invasion') || i.scheduled || i.attacker_id !== x.actor
        || i.target_region !== x.region) continue;
      assert.equal(i.commander_id, x.commander);
      assert.equal(alternative(args[0], x.actor, i.commander_id), to);
      i.commander_id = to;
      changed++;
    }
    assert.equal(changed, 1);
    return result;
  });
  try {
    e.stepMonth(x.month);
    return [{ x, to, before: battle(run.chronicle, x), after: battle(e.chronicle, x) }];
  } finally {
    spy.mockRestore();
  }
}

function postpone(run: Run, x: Fight) {
  const frame = run.timeline.keyframes.get(x.month - 1)!;
  const control = IncidentEngine.fromSnapshot(frame);
  control.stepMonth(x.month);
  assert.deepEqual(control.state, run.timeline.keyframes.get(x.month)!.state);
  if (x.month === run.last) return { x, status: 'end' };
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
  const changes = summary.retries.flatMap(x => changeCommander(run, x));
  const runs = (Object.keys(policies) as Mode[]).map(mode => mode === 'default' ? summary : play(mode).summary);
  for (const r of runs) {
    for (const s of r.switches) {
      assert(s.previous.month < s.month && s.from !== s.to);
      if (policies[r.mode].delegate === 'superior') assert(s.attack > s.effVisible);
      if (policies[r.mode].delegate === 'notSuperior') assert(s.attack <= s.effVisible);
    }
    for (const d of r.deferred) {
      assert(d.previous.month < d.month && d.strength <= d.priorStrength);
      if (policies[r.mode].hold === 'counter') assert(d.counter && d.previous.month < d.counter.month && d.counter.month < d.month);
    }
  }
  writeFileSync(file, JSON.stringify({ pairs, changes, runs }, null, 2));
}, 900_000);
