// #226 振幅0で再着手後の中断と、別の土地での中断を切り分ける。
import assert from 'node:assert/strict';
import type { Infiltration } from '../src/engine/incident/index.ts';
import type { InvasionEvaluation } from '../src/engine/incident/probes.ts';
import { monthLabel } from '../src/engine/integration/text.ts';
import { national } from './measure-front-continuity.ts';
import { policy, summary } from './measure-retarget.ts';

const pair = (i: Infiltration) => JSON.stringify([i.actor, i.target_region]);

function play(choose: (key: string, count: number) => boolean) {
  const counts = new Map<string, number>();
  const scores: InvasionEvaluation[] = [];
  const battles: object[] = [];
  const capacity = new Map<number, { troops: number; maintainable: number }>();
  const result = national({}, e => {
    e.ctx.capacityProbe = c => {
      if (c.faction === 'oda') capacity.set(c.month, { troops: c.total, maintainable: c.maintainable });
    };
    e.ctx.invasionProbe = v => {
      if (v.kind !== 'battle_power' || v.record.region_id !== 'omi_south') return;
      battles.push({ date: monthLabel(v.record.month_index), ...v.record.roles, attack: v.atkEff,
        defense: v.defEff, deployed: v.deployed, levy: v.levyAvailable });
    };
    policy((_, work) => {
      const key = pair(work);
      const count = (counts.get(key) ?? 0) + 1;
      counts.set(key, count);
      return choose(key, count);
    })(e);
    e.ctx.invasionDecisionProbe = c => {
      if (c.attacker === 'oda' && (c.reason === 'selected' || c.defender === 'takeda')) scores.push(c);
    };
  });
  const events = result.run.chronicle.filter(i => i.region_id === 'omi_south' || i.roles.attacker === 'oda')
    .filter(i => ['infiltration_started', 'infiltration_retargeted', 'infiltration_aborted', 'infiltration_completed',
      'invasion_launched', 'control_changed', 'battle'].includes(i.kind))
    .map(i => [monthLabel(i.month_index), i.kind, i.region_id, i.roles.attacker ?? i.roles.actor,
      i.roles.defender ?? i.roles.target_faction, i.outcome.objective_outcome ?? i.outcome.reason]);
  const oda = result.run.decisionLog.map(({ month_index: m, factions }) => ({
    date: monthLabel(m), reason: factions.find(f => f.faction === 'oda')?.reason,
    ...capacity.get(m), garrison: result.run.timeline.keyframes.get(m)!.state.regions.omi_south.garrison,
    exhaustionAtEnd: result.run.timeline.keyframes.get(m)!.state.factions.oda.exhaustion,
  }));
  return { ...summary(result), counts: Object.fromEntries(counts), scores, events, battles, oda };
}

export function main() {
  const all = play(() => true);
  const repeated = Object.keys(all.counts).filter(k => all.counts[k] > 1);
  assert.equal(repeated.length, 1, '一つの組だけで再中断がある場合の比較');
  const [key] = repeated;
  const once = play((_, n) => n === 1);
  const samePair = play(k => k === key);
  const single = play((k, n) => k === key && n === 1);
  const base = play(() => false);
  console.log(JSON.stringify({ base, single, samePair, once, all }));
}
