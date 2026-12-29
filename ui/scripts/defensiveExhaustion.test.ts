/** 手動対照。docs/decisions/2026-12-30_issue-366_defensive-exhaustion.md を参照。 */
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { it, vi } from 'vitest';
import { IncidentEngine, type StateDiff } from '../src/engine/incident/index.ts';
import * as processes from '../src/engine/incident/processes.ts';
import { activeCampaigns } from '../src/engine/incident/state.ts';
import { monthLabel } from '../src/engine/integration/text.ts';
import { controlReversalDiagnostics } from '../src/spine/controlReversals.ts';
import { launch } from './horizon.ts';
import { national } from './measure-front-continuity.ts';

type Run = ReturnType<typeof national>['run'];
type Episode = { faction: string; region: string; acquired: number };
const modes = ['control', 'defeat', 'capacity', 'both'] as const;
type Mode = typeof modes[number];

function episodes(run: Run) {
  const list: Episode[] = [];
  for (const i of run.chronicle) {
    const region = i.region_id, acquired = i.month_index, faction = i.outcome.controller;
    if (i.kind !== 'control_changed' || !region || typeof faction !== 'string') continue;
    const owner = (m: number) => run.timeline.keyframes.get(m)!.state.regions[region].controller;
    if (owner(acquired - 1) === faction || owner(acquired) !== faction) continue;
    let end = acquired;
    while (end < run.last && owner(end) === faction) end++;
    if (run.chronicle.some(b => b.kind === 'battle' && b.region_id === region && b.month_index > acquired
      && b.month_index <= end && b.roles.defender === faction && !b.pre_state_ref.occupier
      && b.outcome.battle_outcome === 'attacker_victory')) list.push({ faction, region, acquired });
  }
  return list;
}

function replay(run: Run, { faction, region, acquired }: Episode, mode: Mode) {
  const e = IncidentEngine.fromSnapshot(run.timeline.keyframes.get(acquired)!);
  const { ctx, state, config } = e;
  assert.equal(e.amplitude, 0);
  const f = state.factions[faction], r = state.regions[region];
  const battles = new WeakSet<StateDiff[]>();
  ctx.invasionProbe = event => {
    if (event.kind !== 'battle_power') return;
    const i = event.record;
    if (i.region_id === region && i.roles.defender === faction && !i.pre_state_ref.occupier
      && event.unvariedOutcome === 'attacker_victory') battles.add(i.state_diffs);
  };
  // 振幅0では上の野戦判定と実際の勝敗が一致する。引き分けや攻撃時の疲弊は残す。
  const set = ctx.set.bind(ctx);
  ctx.set = (diffs, section, id, field, value) => {
    if ((mode === 'defeat' || mode === 'both') && section === 'factions' && id === faction
      && field === 'exhaustion' && diffs && battles.has(diffs)) {
      assert.equal(value, Math.min(100, f.exhaustion + config.DEFEAT_EXHAUSTION_GAIN));
      return;
    }
    set(diffs, section, id, field, value);
  };

  let excess = 0, before = 0, atDecision = 0, probed = -1;
  ctx.capacityProbe = x => {
    if (x.faction !== faction) return;
    probed = x.month;
    excess = x.total - x.maintainable;
    before = f.exhaustion;
  };
  const economy = processes.advanceEconomyAndSupply;
  const spy = vi.spyOn(processes, 'advanceEconomyAndSupply').mockImplementation(c => {
    economy(c);
    assert.equal(probed, c.month_index);
    if (excess > 0 && (mode === 'capacity' || mode === 'both')) {
      // 補給処理での作戦終了に伴う別の疲弊を上書きしない。
      assert.equal(f.exhaustion, Math.min(100, before + config.OVER_CAPACITY_EXHAUSTION));
      const busy = activeCampaigns(state).some(([, campaign]) => campaign.attacker === faction);
      f.exhaustion = busy ? before : Math.max(0, before - config.EXHAUSTION_DECAY);
    }
  });
  const decide = processes.evaluateDecisions;
  const log = vi.spyOn(processes, 'evaluateDecisions').mockImplementation((...args) => {
    atDecision = f.exhaustion;
    return decide(...args);
  });
  const months = [];
  try {
    for (let m = acquired + 1; m <= run.last; m++) {
      const offset = e.chronicle.length;
      e.stepMonth(m);
      const events = e.chronicle.slice(offset);
      const fights = events.filter(i => i.kind === 'battle' && i.region_id === region).map(i => ({
        attacker: i.roles.attacker, defender: i.roles.defender, outcome: i.outcome.objective_outcome,
        troops: i.pre_state_ref.defender_troops, loss: i.outcome.defender_losses, relief: i.pre_state_ref.defense_relief ?? [],
      }));
      const orders = events.map(launch).filter(x => x?.actor === faction);
      const decision = e.decisionLog.at(-1)!.factions.find(x => x.faction === faction);
      months.push({ month: monthLabel(m), before, excess, atDecision, reason: decision?.reason, orders,
        fights, end: f.exhaustion, garrison: r.garrison, holder: r.controller, occupier: r.occupier });
      if (r.controller !== faction) break;
    }
    assert.equal(spy.mock.calls.length, months.length);
    assert.equal(log.mock.calls.length, months.length);
  } finally {
    log.mockRestore();
    spy.mockRestore();
  }
  if (mode === 'control') {
    const end = acquired + months.length;
    const snapshot = run.timeline.keyframes.get(end)!;
    assert.deepEqual(state, snapshot.state);
    assert.deepEqual(e.rngCounters, snapshot.rng_counters);
    assert.deepEqual(e.chronicle, run.chronicle.filter(i => i.month_index > acquired && i.month_index <= end));
  }
  return { mode, lost: r.controller !== faction ? months.at(-1)!.month : null, months };
}

function measure(preparation: number, closed: number) {
  const { run, observation, report, facts, assignments } = national({
    PREPARED_RELIEF_ENABLED: preparation, PROVISIONAL_VACANCY_CLOSED: closed,
  }, undefined, 0, 0);
  assert.deepEqual(run.invariantViolations, []);
  const regions = Object.keys(run.timeline.keyframes.get(run.first - 1)!.state.regions);
  const { returns, shortReturns } = controlReversalDiagnostics(observation, regions);
  const changes = [];
  for (let m = run.first; m <= run.last; m++) {
    for (const region of regions) {
      const owner = observation.controller(region, m);
      if (owner !== observation.controller(region, m - 1)) changes.push({ month: monthLabel(m), region, owner });
    }
  }
  const trace = Object.keys(assignments).filter(k => assignments[k].passed);
  const relief = run.chronicle.filter(i => i.kind === 'battle' && i.pre_state_ref.defense_relief)
    .map(i => ({ month: monthLabel(i.month_index), region: i.region_id, relief: i.pre_state_ref.defense_relief }));
  const exhausted = run.decisionLog.flatMap(({ month_index, factions }) =>
    factions.filter(f => f.reason === 'exhausted').map(f => ({ month: monthLabel(month_index), faction: f.faction })));
  const result = { preparation, closed, report, facts, trace, returns, shortReturns, changes, relief, exhausted };
  return { run, result };
}

it('支配交代後の防戦敗北と維持上限超過による疲弊を分ける', () => {
  const file = process.env.DEFENSE_OUTPUT;
  assert(file, 'DEFENSE_OUTPUT に出力先を指定する');
  const { run, result } = measure(0, 1);
  const rows = episodes(run).map(x => {
    const trials = modes.map(mode => replay(run, x, mode));
    const common = Math.min(...trials.map(t => t.months.length));
    const blocked = trials.map(t => t.months.slice(0, common).filter(m => m.reason === 'exhausted').length);
    console.log(x, common, blocked, trials.map(t => t.lost));
    return { ...x, common, blocked, trials };
  });
  assert(rows.length > 0);
  const comparisons = [result, measure(1, 1).result, measure(0, 0).result, measure(1, 0).result];
  writeFileSync(file, JSON.stringify({ comparisons, rows }, null, 2));
}, 600_000);
