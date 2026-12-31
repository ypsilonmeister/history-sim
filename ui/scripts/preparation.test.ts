/** #440 手動実験。実行方法は docs/decisions/2026-12-31_issue-440_preparation.md。 */
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { it, vi } from 'vitest';
import { worlds } from '../src/data/worlds.ts';
import { IncidentConfig, IncidentEngine, type Incident, type InvasionIntent } from '../src/engine/incident/index.ts';
import type { InvasionEvaluation } from '../src/engine/incident/probes.ts';
import * as proc from '../src/engine/incident/processes.ts';
import { checkReferenceFacts } from '../src/engine/integration/referenceFacts.ts';
import { runWithNaming } from '../src/engine/integration/runner.ts';
import { assignTargets } from '../src/engine/integration/trace.ts';
import { controlReversalDiagnostics } from '../src/spine/controlReversals.ts';
import { score } from '../src/spine/score.ts';
import { launch } from './horizon.ts';
import { national } from './measure-front-continuity.ts';
import { advance, modes, startPlan, type Mode, type Plan } from './preparation.ts';
import { preparationGates } from './preparationGates.ts';
import { retryHistory, type Fight } from './retryHistory.ts';

const decide = proc.evaluateDecisions;
function experiment(mode: Mode, single?: Plan) {
  const spy = vi.spyOn(proc, 'evaluateDecisions');
  const h = retryHistory(), used = new Set<Fight>();
  const active = new Map<string, Plan>(), plans: Plan[] = [];
  const gates: ReturnType<typeof preparationGates> = [];
  let cursor = 0, unavailable = 0;
  function configureEngine(e: IncidentEngine) {
    spy.mockImplementation((...args) => {
      const [s, c, , amplitude, month] = args;
      assert.equal(amplitude, 0);
      if (!single) h.read(e.chronicle, month);
      const attacked = new Set<string>();
      while (cursor < e.chronicle.length && e.chronicle[cursor].month_index < month) {
        const x = e.chronicle[cursor++];
        if (x.month_index === month - 1 && x.kind === 'invasion_launched' && x.region_id) attacked.add(x.region_id);
      }
      const evaluations: InvasionEvaluation[] = [];
      assert.equal(args[6], undefined);
      if (!single) args[6] = v => evaluations.push(v);
      const [orders, trace, goals] = decide(...args);
      if (!single) gates.push(...preparationGates(s, c, month, evaluations));
      const invasions = new Map<string, InvasionIntent>();
      for (const i of orders) {
        if ((i.kind && i.kind !== 'invasion') || i.scheduled) continue;
        assert(!invasions.has(i.attacker_id));
        invasions.set(i.attacker_id, i);
        const { attacker_id: actor, target_region: region } = i;
        if (active.has(actor)) continue;
        if (single && (month !== single.start || actor !== single.actor || region !== single.region)) continue;
        const { controller, occupier } = s.regions[region];
        if (!controller || occupier || controller === actor) continue;
        const previous = single?.previous ?? h.last.get(JSON.stringify([actor, region, controller]));
        if (previous?.result !== 'repulsed' || used.has(previous)) continue;
        const p = startPlan(s, c, month, i, previous);
        if (!p) { unavailable++; continue; }
        used.add(previous);
        plans.push(p);
        active.set(actor, p);
      }
      const skip = new Set<InvasionIntent>();
      for (const [actor, p] of active) {
        const i = invasions.get(actor);
        if (!advance(p, mode, s, c, month, attacked, i)) active.delete(actor);
        else if (i) skip.add(i);
      }
      return [orders.filter(i => !((i.kind === undefined || i.kind === 'invasion') && skip.has(i))), trace, goals];
    });
  }
  return { configureEngine, restore: () => spy.mockRestore(), plans, gates, h, unavailable: () => unavailable };
}

function follow(p: Plan, month: number, log: Incident[], regions: Record<string, { controller: string | null }>) {
  const events = log.filter(i => i.month_index === month && i.region_id === p.region && i.roles.attacker === p.actor);
  const order = events.find(i => launch(i)?.kind === 'invasion');
  const battle = order && events.find(i => i.kind === 'battle' && i.campaign_id === order.campaign_id);
  return {
    held: regions[p.region].controller === p.actor, donorLost: regions[p.donor].controller !== p.actor,
    launched: !!order, origin: order?.pre_state_ref.origin, carried: order?.outcome.supply,
    battle: battle?.outcome.objective_outcome, field: battle?.outcome.battle_outcome,
    attack: battle?.pre_state_ref.attacker_troops, defense: battle?.pre_state_ref.defender_troops,
  };
}

function play(mode: Mode, oke: boolean) {
  const trial = experiment(mode);
  const overrides = { WAR_MUTUAL_PEACE: Number(mode === 'peace' || mode === 'jointPeace') };
  try {
    const def = worlds().okehazama_world;
    const base = oke ? null : national(overrides, trial.configureEngine);
    const run = base?.run ?? runWithNaming(def.world, {
      registry: def.registry, amplitude: 0, worldSeed: 0, config: new IncidentConfig(overrides),
      configureEngine: trial.configureEngine, captureEveryMonth: true,
    });
    assert.deepEqual(run.invariantViolations, []);
    const assignments = base?.assignments ?? assignTargets(run, def.traceTargets);
    const facts = base?.facts ?? checkReferenceFacts(run.chronicle, def.reference, m => run.timeline.getStateAtMonth(m));
    trial.h.read(run.chronicle, run.last + 1);
    const plans = trial.plans.map(p => ({ ...p, follow: Array.from({ length: Math.min(24, run.last - p.start + 1) },
      (_, j) => follow(p, p.start + j, run.chronicle, run.seriesStates[p.start + j].regions)) }));
    // 観測窓にある別の再攻撃と、計画を実行したその月の出兵を区別する。
    const releases = plans.filter(p => p.reason === 'sent' || p.reason === 'immediate').map(p => {
      const x = follow(p, p.end!, run.chronicle, run.seriesStates[p.end!].regions);
      return { actor: p.actor, region: p.region, month: p.end, executed: x.origin === p.origin, ...x };
    });
    const result = {
      releases,
      mode, last: run.last, plans, gates: trial.gates, unavailable: trial.unavailable(), fights: trial.h.fights,
      milestones: base && score(base.observation).rows.map(({ id, month }) => ({ id, month })),
      report: base?.report, facts, goals: Object.keys(assignments).filter(k => assignments[k].passed),
      missedExact: Object.keys(assignments).filter(k => assignments[k].tier === 'exact' && !assignments[k].exact),
      reversals: base && controlReversalDiagnostics(base.observation, Object.keys(run.state.regions)).returns,
      yoshimoto: run.chronicle.find(i => i.kind === 'person_died' && i.roles.person === 'imagawa-yoshimoto')?.month_index,
    };
    return { result, run };
  } finally {
    trial.restore();
  }
}

it.skipIf(process.env.PREP_MODE)('撃退後の再出兵を全家共通で準備する', () => {
  const file = process.env.PREP_OUTPUT;
  assert(file);
  const runs = [];
  for (const mode of modes) {
    const { result } = play(mode, false);
    runs.push({ ...result, oke: play(mode, true).result });
    writeFileSync(file, JSON.stringify({ runs }));
  }
}, 900_000);

// 既定の全機会を固定する。1走行で変更する計画は1件のみ。以後の通常判断は固定しない。
function replay(run: ReturnType<typeof national>['run'], p: Plan, mode: Mode) {
  const engine = IncidentEngine.fromSnapshot(run.timeline.keyframes.get(p.start - 1)!);
  const trial = experiment(mode, p);
  const rows = [];
  try {
    trial.configureEngine(engine);
    for (let m = p.start; m <= Math.min(p.start + 23, run.last); m++) {
      engine.stepMonth(m);
      if (mode === 'base') assert.deepEqual(engine.state, run.timeline.keyframes.get(m)!.state);
      rows.push(follow(p, m, engine.chronicle, engine.state.regions));
    }
    assert.equal(trial.plans.length, 1);
    const [actual] = trial.plans;
    assert.equal(actual.origin, p.origin);
    assert.equal(actual.donor, p.donor);
    assert.equal(actual.quota, p.quota);
    return { ...actual, follow: rows };
  } finally {
    trial.restore();
  }
}

it.runIf(process.env.PREP_MODE)('同じ前月末に戻り、ひとつの計画だけを変える', () => {
  const file = process.env.PREP_OUTPUT;
  assert(file);
  const mode = modes.find(m => m === process.env.PREP_MODE);
  assert(mode && mode !== 'peace' && mode !== 'jointPeace');
  const { result, run } = play('base', false);
  const plans = result.plans.map(p => replay(run, p, mode));
  writeFileSync(file, JSON.stringify({ runs: [{ mode, last: run.last, plans }] }));
}, 1_800_000);
