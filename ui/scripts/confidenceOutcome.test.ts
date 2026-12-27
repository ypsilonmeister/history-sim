import { readFileSync, writeFileSync } from 'node:fs';
import { it, expect } from 'vitest';
import { IncidentEngine, type Incident, type State } from '../src/engine/incident/index.ts';
import { national } from './measure-front-continuity.ts';
import { monthLabel } from '../src/engine/integration/text.ts';

import type { InvasionEvaluation } from '../src/engine/incident/probes.ts';

type Change = { points: number; actor: string; month: string; after: string[]; before: string[] };

it('加点で増えた侵攻だけを各月で独立に実行して12か月追う', () => {
  const [base] = JSON.parse(readFileSync(process.env.CONFIDENCE_OUTPUT!, 'utf8'));
  expect([base.comparison, base.sign]).toEqual([0, 0]);
  const evaluations: InvasionEvaluation[] = [];
  const { run } = national({}, e => { e.ctx.invasionDecisionProbe = i => { evaluations.push(i); }; });
  const months = new Map([...run.timeline.keyframes.keys()].map(m => [monthLabel(m), m]));
  const rows = (base.changes as Change[]).filter(x => x.points > 0).map(x => {
    const added = x.after.filter(i => !x.before.includes(i));
    expect(added).toHaveLength(1);
    expect(added[0]).toMatch(/^attack\//);
    const region = added[0].slice(7);
    const month = months.get(x.month)!;
    const frame = run.timeline.keyframes.get(month - 1)!;
    const control = IncidentEngine.fromSnapshot(frame);
    control.stepMonth(month);
    expect(control.state).toEqual(run.timeline.keyframes.get(month)!.state);
    const trial = IncidentEngine.fromSnapshot(frame);
    trial.ctx.invasionScore = c => c.attacker === x.actor && trial.state.regions[c.target].controller !== x.actor ? x.points : 0;
    trial.stepMonth(month);
    const start = trial.chronicle.find(i => i.month_index === month && i.kind === 'invasion_launched'
      && i.roles.attacker === x.actor && i.region_id === region);
    const battle = start && trial.chronicle.find(i => i.kind === 'battle' && i.campaign_id === start.campaign_id);
    expect(month + 11).toBeLessThanOrEqual(run.last);
    trial.ctx.invasionScore = undefined;
    const reconsidered: InvasionEvaluation[] = [];
    trial.ctx.invasionDecisionProbe = i => { reconsidered.push(i); };
    const read = (state: State) => {
      const { controller, occupier, garrison } = state.regions[region];
      return { controller, occupier, garrison };
    };
    const initial = read(frame.state);
    const extra = [read(trial.state)];
    for (let m = month + 1; m <= month + 11; m++) {
      trial.stepMonth(m);
      extra.push(read(trial.state));
    }
    const normal = extra.map((_, j) => read(run.timeline.keyframes.get(month + j)!.state));
    function follow(log: Incident[], states: typeof extra) {
      const events = log.filter(i => i.region_id === region && i.month_index >= month && i.month_index <= month + 11);
      const retries = events.filter(i => i.month_index > month && i.kind === 'invasion_launched'
        && i.roles.attacker === x.actor && i.outcome.scheduled === undefined).map(i => {
          const b = events.find(j => j.kind === 'battle' && i.campaign_id === j.campaign_id);
          return { delay: i.month_index - month, defense: b?.pre_state_ref.defender_troops,
            attack: b?.pre_state_ref.attacker_troops, result: b?.outcome.objective_outcome };
        });
      const changes = events.filter(i => i.kind === 'control_changed').map(i => ({
        month: monthLabel(i.month_index), actor: i.roles.attacker,
        causes: i.causal_links.map(id => log.find(j => j.incident_id === id)?.kind),
      }));
      return { states, retries, changes, held: states.filter(s => s.controller === x.actor).length };
    }
    const baseline = follow(run.chronicle, normal), addedRun = follow(trial.chronicle, extra);
    const next = Math.min(baseline.retries[0]?.delay ?? Infinity, addedRun.retries[0]?.delay ?? Infinity);
    const stable = [normal, extra].every(states => states.slice(0, next).every(s =>
      s.controller === initial.controller && s.occupier === initial.occupier));
    const delta = (j: number) => extra[j].garrison - normal[j].garrison;
    for (const s of [...normal, ...extra]) expect(Number.isFinite(s.garrison)).toBe(true);
    const at = month + (baseline.retries[0]?.delay ?? Infinity);
    const selected = evaluations.find(i => i.month === at && i.attacker === x.actor && i.target === region && i.reason === 'selected');
    const revised = reconsidered.find(i => i.month === at && i.attacker === x.actor && i.target === region && i.origin === selected?.origin);
    const decision = trial.decisionLog.find(d => d.month_index === at)?.factions.find(f => f.faction === x.actor);
    return { selected, revised, decision, initial, baseline, addedRun, stable, next: Number.isFinite(next) ? next : null,
      endDelta: delta(0), retryDelta: Number.isFinite(next) ? delta(next - 1) : null,
      gain: addedRun.held - baseline.held, ...x, region, launched: !!start, battle: battle?.outcome.battle_outcome, result: battle?.outcome.objective_outcome };
  });
  expect(rows.length).toBeGreaterThan(0);
  writeFileSync(process.env.OUTCOME_OUTPUT!, JSON.stringify(rows));
}, 180000);
