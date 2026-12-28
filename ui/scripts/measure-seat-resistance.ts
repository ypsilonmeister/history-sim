// #226・#280 全国版、振幅0の1走行ずつ。家・人物・地域の指定は事後の観測だけに用いる。
import assert from 'node:assert/strict';
import type { DecisionProbeEvent } from '../src/engine/incident/probes.ts';
import { monthLabel } from '../src/engine/integration/text.ts';
import { controlReversalDiagnostics } from '../src/spine/controlReversals.ts';
import { national } from './measure-front-continuity.ts';

function measure(gate: number, relief: number, bonus: number, memory: number) {
  const decisions: DecisionProbeEvent[] = [];
  const { run, report, observation, assignments, facts } = national({
    INTRIGUE_PERSON_GATE: gate, LOYALTY_DEFEAT_BYSTANDER_RELIEF_PERCENT: relief,
    INFILTRATION_WAR_BONUS: bonus, INFILTRATION_RESIST_MEMORY: memory,
  }, engine => {
    engine.ctx.decisionProbe = e => {
      if (e.actor === 'takeda' && e.kind === 'infiltration') decisions.push(e);
    };
  }, 0, 0);
  assert.deepEqual(run.invariantViolations, []);
  const log = run.chronicle;
  const of = (kind: string) => log.filter(e => e.kind === kind);
  const resisted = of('infiltration_resisted');
  const followed = resisted.filter(e => e.month_index + 3 <= run.last);
  const launches = of('invasion_launched');
  const completed = of('infiltration_completed');
  const defections = of('defection_succeeded');
  const takeda = log.filter(e => (e.roles.actor ?? e.roles.attacker) === 'takeda');
  const person = takeda.filter(e => e.kind.startsWith('intrigue_') && e.roles.target_kind === 'person');
  const echigo = takeda.filter(e => e.region_id === 'echigo');
  const first = echigo.find(e => e.kind === 'infiltration_resisted');
  const next = first && decisions.find(e => e.month === first.month_index + 1);
  const rev = controlReversalDiagnostics(observation, Object.keys(run.state.regions));
  return {
    gate, relief, bonus, memory,
    summary: report.summary, passed: Object.keys(report.statuses).filter(k => report.statuses[k] === '合格（発生）'),
    trace: Object.keys(assignments).filter(k => assignments[k].passed), facts: Object.keys(facts).filter(k => facts[k]),
    alive: report.nobunaga.alive, returns: rev.returns, short: rev.shortReturns,
    starts: of('infiltration_started').length, resisted: resisted.length, completed: completed.length,
    // 抵抗が成立した瞬間の差分。先行する地域調略での減少分は含めない。
    garrisonLoss: resisted.filter(e => e.state_diffs.some(d =>
      d.path === `regions.${e.region_id}.garrison` && Number(d.after) < Number(d.before))).length,
    loyaltyLoss: resisted.filter(e => e.state_diffs.some(d =>
      d.path.endsWith('.loyalty') && Number(d.after) < Number(d.before))).length,
    followed: followed.length,
    followedByInvasion: followed.filter(e => launches.some(i =>
      i.roles.attacker === e.roles.actor && i.region_id === e.region_id
      && i.month_index > e.month_index && i.month_index <= e.month_index + 3)).length,
    byTarget: resisted.reduce<Record<string, number>>((counts, e) => {
      const key = [e.roles.actor, e.region_id].join('/');
      counts[key] = (counts[key] ?? 0) + 1;
      return counts;
    }, {}),
    exposed: of('infiltration_exposed').length, aborted: of('infiltration_aborted').length,
    exposures: of('infiltration_exposed').map(e => [monthLabel(e.month_index), e.roles.actor, e.region_id]),
    suruga: of('control_changed').filter(e => e.region_id === 'suruga').map(e => [monthLabel(e.month_index), e.roles.attacker]),
    mino: completed.filter(e => e.region_id === 'mino').map(e => [monthLabel(e.month_index), e.roles.actor, e.roles.agent]),
    defections: defections.length, fromOda: defections.filter(e => e.roles.faction === 'oda').length,
    takeda: {
      starts: echigo.filter(e => e.kind === 'infiltration_started').length,
      resisted: echigo.filter(e => e.kind === 'infiltration_resisted').length,
      invasions: echigo.filter(e => e.kind === 'invasion_launched').length,
      afterResistance: next && { ...next, month: monthLabel(next.month) },
      fromUesugi: defections.filter(e => e.roles.faction === 'uesugi' && e.roles.target_faction === 'takeda')
        .map(e => [monthLabel(e.month_index), e.roles.person]),
      intrigue: person.length,
      vsUesugi: person.filter(e => e.roles.target_faction === 'uesugi')
        .map(e => [monthLabel(e.month_index), e.roles.target, e.kind]),
      // 最初の抵抗から3か月だけ、誰に何をしたかを確認する。
      response: first && takeda.filter(e => e.month_index >= first.month_index && e.month_index <= first.month_index + 3)
        .map(e => [monthLabel(e.month_index), e.kind, e.roles.target ?? e.region_id]),
    },
  };
}

export function main() {
  for (const [gate, relief, bonus] of [[0, 0, 0], [2, 50, 10], [0, 100, 10], [2, 100, 10]]) {
    for (const memory of [0, 1]) console.log(JSON.stringify(measure(gate, relief, bonus, memory)));
  }
}
