/** #222 層B単独の計測。引数に設定番号（0始まり）を並べると分割実行できる。 */
import { measureControls } from './measure-owari.ts';
import national from '@data/national/world_1560.json';
import { IncidentConfig, IncidentEngine, monthIndex, type State, type ConfigValues } from '../src/engine/incident/index.ts';
import type { InvasionEvaluation } from '../src/engine/incident/processes.ts';
import { attritionCost } from '../src/engine/incident/targetValue.ts';
import { runNational } from '../src/spine/observe.ts';
import { score } from '../src/spine/score.ts';

const grid: Partial<ConfigValues>[] = [
  {},
  ...[10, 25, 50].map(TARGET_RESOURCE_WEIGHT => ({ TARGET_RESOURCE_WEIGHT })),
  ...[10, 25, 50].map(TARGET_POSITION_WEIGHT => ({ TARGET_POSITION_WEIGHT })),
  ...[10, 25, 50].map(TARGET_ATTRITION_WEIGHT => ({ TARGET_ATTRITION_WEIGHT })),
  { TARGET_RESOURCE_WEIGHT: 25, TARGET_ATTRITION_WEIGHT: 25 },
  { TARGET_RESOURCE_WEIGHT: 25, TARGET_VALUE_IN_THRESHOLD: 0 },
  { TARGET_RESOURCE_WEIGHT: 25, TARGET_ATTRITION_WEIGHT: 25, TARGET_VALUE_IN_THRESHOLD: 0 },
];

function measure(config: IncidentConfig, amplitude: number, worldSeed: number) {
  const engine = new IncidentEngine(national as unknown as State, { config, amplitude, worldSeed });
  let deaths = 0;
  engine.ctx.invasionProbe = (ev, state) => {
    if (ev.kind !== 'death') return;
    const { roles, outcome } = ev.record;
    if ((outcome.reason === 'battle' || outcome.reason === 'wipeout') && roles.faction &&
        state.factions[String(roles.faction)].head === roles.person) deaths++;
  };
  const groups = new Map<string, InvasionEvaluation[]>();
  engine.ctx.invasionDecisionProbe = e => {
    if (e.reason === 'no_relation_no_motive') return;
    const key = e.month + '/' + e.attacker;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(e);
  };
  // §11-20 の受け入れ期間。背骨のみ通期で採点する。
  engine.run(null, monthIndex(1562, 12));
  // 同じ候補集合で損耗だけを外し、世界の分岐による差と順位差を分ける。
  const stats = [false, true].map(passed => {
    let count = 0, nonzero = 0, changes = 0;
    for (const group of groups.values()) {
      const rows = group.filter(e => !passed || e.reason !== 'below_threshold').map(e => {
        const loss = attritionCost(e.estimate.effVisible, e.estimate.attack, config.TARGET_ATTRITION_WEIGHT);
        count++;
        if (loss) nonzero++;
        return { target: e.target, origin: e.origin, score: e.score, before: e.score - loss };
      });
      if (rows.length < 2) continue;
      const top = (key: 'score' | 'before') => rows.reduce((a, b) =>
        a[key] !== b[key] ? (a[key] > b[key] ? a : b) :
          (a.target === b.target ? a.origin < b.origin : a.target < b.target) ? a : b);
      if (top('score') !== top('before')) changes++;
    }
    return { count, nonzero, changes };
  });
  const launches = engine.chronicle.filter(e => e.kind === 'invasion_launched');
  const targets = new Set(launches.map(e => e.region_id!));
  const takeda = engine.chronicle.some(e =>
    ['mikawa', 'owari', 'mino', 'suruga'].includes(e.region_id!) &&
    ((e.kind === 'invasion_launched' && e.roles.attacker === 'takeda') ||
     (e.kind === 'infiltration_started' && e.roles.actor === 'takeda')));
  const regions = (national as unknown as State).regions;
  return { amplitude, worldSeed, takeda, deaths, launches: launches.length, stats,
    targets: [...targets].filter(id => regions[id].provisional || regions[id].terrain === 'mountain') };
}

export function main(args: string[]) {
  const owariOnly = args.includes('--owari');
  const nationalOnly = args.includes('--national');
  const ids = args.filter(a => a !== '--national' && a !== '--owari').map(Number);
  if (ids.some(id => !grid[id]) || (owariOnly && nationalOnly)) throw new Error('invalid grid selection');
  for (const [id, options] of grid.entries()) {
    if (ids.length && !ids.includes(id)) continue;
    if (!nationalOnly) console.log(JSON.stringify({ id, owari: measureControls(options) }));
    if (owariOnly) continue;
    const { summary, rows } = score(runNational(true, false, options));
    console.log(JSON.stringify({ id, options, summary, fdm: rows.map(r => r.fdm ?? r.status) }));
    const config = new IncidentConfig(options);
    for (const amp of [0, 10, 20, 40])
      for (let seed = 0; seed < (amp ? 20 : 1); seed++)
        console.log(JSON.stringify({ id, ...measure(config, amp, seed) }));
  }
}
