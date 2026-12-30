// #225: node scripts/run-ts.mjs scripts/measure-front-continuity.ts
import { isDeepStrictEqual } from 'node:util';
import owariWorld from '@data/owari/world_1552.json';
import { worlds } from '../src/data/worlds.ts';
import { IncidentConfig, IncidentEngine, RULE_VERSION, type ConfigValues, type State } from '../src/engine/incident/index.ts';
import { evaluate, exchangeResources } from '../src/engine/integration/projection.ts';
import { checkReferenceFacts } from '../src/engine/integration/referenceFacts.ts';
import { runWithNaming } from '../src/engine/integration/runner.ts';
import { monthLabel } from '../src/engine/integration/text.ts';
import { assignTargets } from '../src/engine/integration/trace.ts';
import {
  anonymizedWorld, restoreIds, restoreMonths, stripDisplay, timeShiftedWorld,
} from '../src/engine/integration/transforms.ts';
import { observe } from '../src/spine/observe.ts';
import { score } from '../src/spine/score.ts';

const date = (month?: number) => month === undefined ? null : monthLabel(month);
const settings = (penalty: number) => ({
  FRONT_CONTINUITY_PENALTY: penalty, FRONT_CONTINUITY_MONTHS: 24, FRONT_CONTINUITY_MIN_LAUNCHES: 2,
});

/** 全国版の1走行（既定は振幅0・シード0）と背骨の集計。measure-strategy.ts（#238）・measure-odds.ts（#71）・measure-cohesion.ts（#63）と共用する。 */
export function national(overrides: Partial<ConfigValues>, configureEngine?: (engine: IncidentEngine) => void,
  amplitude = 0, worldSeed = 0, initialWorld?: State) {
  const def = worlds().national_1560;
  const { registry, traceTargets, reference } = def;
  const world = initialWorld ?? def.world;
  const run = runWithNaming(world, {
    registry, worldSeed, amplitude, captureEveryMonth: true,
    config: new IncidentConfig(overrides), configureEngine,
  });
  const facts = checkReferenceFacts(run.chronicle, reference, m => run.timeline.getStateAtMonth(m));
  const assignments = assignTargets(run, traceTargets);
  const observation = observe(run, assignments, facts, traceTargets);
  const { summary, rows } = score(observation);
  let firstTakeda;
  for (let m = run.first; m <= run.last; m++) {
    if (observation.controller('suruga', m) === 'takeda') {
      firstTakeda = m;
      break;
    }
  }
  const attacks = run.chronicle.filter(i => i.region_id === 'omi_south' && i.roles.attacker === 'oda');
  const battles = attacks.filter(i => i.kind === 'battle');
  const count = (result: string) => battles.filter(i => i.outcome.battle_outcome === result).length;
  const death = run.chronicle.find(i => i.kind === 'person_died' && i.roles.person === 'oda-nobunaga');
  const report = {
    summary, statuses: Object.fromEntries(rows.map(r => [r.id, r.status])),
    targets: Object.values(assignments).filter(a => a.passed).length, totalTargets: Object.keys(assignments).length,
    battles: run.chronicle.filter(i => i.kind === 'battle').length,
    suruga: { firstTakeda: date(firstTakeda), final: observation.controller('suruga', run.last) },
    omi: {
      launches: attacks.filter(i => i.kind === 'invasion_launched').length, battles: battles.length,
      wins: count('attacker_victory'), losses: count('defender_victory'), draws: count('stalemate'),
      repulsed: battles.filter(i => i.outcome.objective_outcome === 'repulsed').length,
    },
    nobunaga: { alive: observation.alive('oda-nobunaga', run.last), death: date(death?.month_index),
      reason: death?.outcome.reason },
  };
  return { report, run, observation, facts, assignments };
}

function frontNational(penalty: number) {
  let applications = 0;
  const { report } = national(settings(penalty), engine => {
    engine.ctx.invasionDecisionProbe = ev => {
      if (ev.terms.continuity !== undefined) applications++;
    };
  });
  const { summary, statuses, targets, totalTargets, ...rest } = report;
  return { summary, statuses, targets, totalTargets, applications, ...rest };
}

function owari(penalty: number) {
  const initial = owariWorld as unknown as State;
  function run(state = initial, enabled = 1, amplitude = 0, worldSeed = 0) {
    const config = new IncidentConfig({ ...settings(penalty), LORD_KILL_ENABLED: enabled });
    const engine = new IncidentEngine(state, { config, amplitude, worldSeed });
    return { state: engine.run(), events: engine.chronicle };
  }
  const base = run();
  const result = evaluate(base.state, base.events);
  const capture = (enabled: number, amplitude = 0, seed = 0) => {
    const { state, events } = run(initial, enabled, amplitude, seed);
    return evaluate(state, events).kiyosu;
  };
  const later = capture(0);
  const distribution = [10, 20, 40].map(amplitude => {
    let comparable = 0, reversals = 0, ties = 0;
    for (let seed = 0; seed < 20; seed++) {
      const first = capture(1, amplitude, seed);
      const control = capture(0, amplitude, seed);
      if (first !== undefined) comparable++;
      if ((control ?? Infinity) < (first ?? Infinity)) reversals++;
      if (first !== undefined && first === control) ties++;
    }
    return { amplitude, comparable, reversals, ties };
  });
  const swapped = run(exchangeResources(initial));
  const absorbed = ({ events }: typeof base) => events.some(i => i.kind === 'house_absorbed'
    && i.roles.attacker === 'oda' && i.roles.defender === 'oda_yamato');
  const anon = anonymizedWorld(initial);
  const restored = restoreIds(run(anon.world), anon.maps);
  const { meta: _a, ...actual } = stripDisplay(restored.state);
  const { meta: _b, ...expected } = stripDisplay(base.state);
  return {
    checks: result.checks, kiyosu: date(result.kiyosu), rebellion: date(result.rebellion), iwakura: date(result.iwakura),
    C1: { control: date(later), passed: result.kiyosu !== undefined && (later ?? Infinity) > result.kiyosu, distribution },
    C2: { absorbed: [absorbed(base), absorbed(swapped)],
      controller: [result.projected.controller, evaluate(swapped.state, swapped.events).projected.controller] },
    C3: {
      anonymous: isDeepStrictEqual(stripDisplay(restored.events), stripDisplay(base.events))
        && isDeepStrictEqual(actual, expected),
      shifted: isDeepStrictEqual(restoreMonths(run(timeShiftedWorld(initial).world)), base),
    },
  };
}

export function main() {
  for (const penalty of [0, 10, 20, 40]) {
    console.log(JSON.stringify({ version: RULE_VERSION, ...settings(penalty), national: frontNational(penalty), owari: owari(penalty) }));
  }
}
