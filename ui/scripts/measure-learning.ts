import { national } from './measure-front-continuity.ts';
import { launch } from './horizon.ts';

type Trial = {
  actor: string; commander: string; region: string; start: number; resolved: number;
  victory: boolean; occupied: boolean; held: boolean;
};

export function predict(trials: Trial[]) {
  function estimate(history: Trial[], key: 'victory' | 'occupied') {
    return (1 + history.filter(t => t[key]).length) / (2 + history.length);
  }
  const seen = new Set<string>();
  return trials.flatMap(t => {
    const past = trials.filter(p => p.resolved < t.start).sort((a, b) => a.resolved - b.resolved);
    const own = past.filter(p => p.actor === t.actor && p.commander === t.commander);
    const prev = own.at(-1);
    if (!prev) return [];
    const key = JSON.stringify([t.actor, t.commander, t.region]);
    const first = !seen.has(key);
    seen.add(key);
    return [{ ...t, first, afterHeld: prev.held, experience: own.length,
      personalWin: estimate(own, 'victory'), personalOccupation: estimate(own, 'occupied'),
      generalWin: estimate(past, 'victory'), generalOccupation: estimate(past, 'occupied') }];
  });
}

function measure(amplitude: number, seed: number) {
  const { run, report, facts } = national({}, undefined, amplitude, seed);
  if (run.invariantViolations.length) throw new Error(JSON.stringify(run.invariantViolations));
  const trials: Trial[] = [];
  for (const i of run.chronicle) {
    const x = launch(i);
    if (x?.kind !== 'invasion' || run.timeline.keyframes.get(x.month - 1)!.state.regions[x.region].controller === x.actor) continue;
    if (!i.campaign_id || typeof i.roles.attacker_commander !== 'string') throw new Error(i.incident_id);
    const battle = run.chronicle.find(e => e.kind === 'battle' && e.campaign_id === i.campaign_id);
    if (!battle) continue;
    trials.push({ actor: x.actor, commander: i.roles.attacker_commander, region: x.region,
      start: x.month, resolved: battle.month_index, victory: battle.outcome.battle_outcome === 'attacker_victory',
      occupied: battle.outcome.objective_outcome === 'occupied', held: battle.outcome.objective_outcome === 'failed_garrison_held' });
  }
  console.log(JSON.stringify({ amplitude, seed, baseline: report.summary, targets: report.targets,
    facts: Object.values(facts).filter(Boolean).length, battles: trials.length, rows: predict(trials) }));
}

export function main() {
  measure(0, 0);
  for (let seed = 0; seed < 20; seed++) measure(20, seed);
}
