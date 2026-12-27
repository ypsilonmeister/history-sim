import { readFileSync, writeFileSync } from 'node:fs';
import { it, expect } from 'vitest';
import { IncidentEngine } from '../src/engine/incident/index.ts';
import { national } from './measure-front-continuity.ts';
import { monthLabel } from '../src/engine/integration/text.ts';

type Change = { points: number; actor: string; month: string; after: string[]; before: string[] };

it('加点で増えた侵攻だけを各月で独立に実行する', () => {
  const [base] = JSON.parse(readFileSync(process.env.CONFIDENCE_OUTPUT!, 'utf8'));
  expect([base.comparison, base.sign]).toEqual([0, 0]);
  const { run } = national({});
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
    return { ...x, region, launched: !!start, battle: battle?.outcome.battle_outcome, result: battle?.outcome.objective_outcome };
  });
  expect(rows.length).toBeGreaterThan(0);
  writeFileSync(process.env.OUTCOME_OUTPUT!, JSON.stringify(rows));
}, 180000);
