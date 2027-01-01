/**
 * 出兵のとき、起点に隣り合う自領から兵を寄せられなかった理由を数える（Issue #32・#226、全国版・振幅0・シード0）。
 *
 *   node scripts/run-ts.mjs scripts/measure-rear-levy.ts [KEY=JSON ...]
 *
 * 理由は出兵の前月末の盤面で見る。地形: 動かしやすさが0%。前線: 隣に友好でない家か開いた空白地がある。
 */
import { IncidentConfig, type ConfigValues, type State } from '../src/engine/incident/index.ts';
import { isFriendly } from '../src/engine/incident/state.ts';
import { isClosedVacancy, rearEasePercent } from '../src/engine/incident/terrain.ts';
import { monthLabel } from '../src/engine/integration/text.ts';
import { national } from './measure-front-continuity.ts';

const HOUSES = ['takeda', 'hojo', 'uesugi', 'oda', 'miyoshi', 'mori', 'matsudaira', 'amago', 'satake'];

function relation(state: State, a: string, b: string): string {
  return state.relations.find((r) => r.between.includes(a) && r.between.includes(b))?.kind ?? '無関係';
}

export function main(argv: string[]) {
  const overrides = Object.fromEntries(argv.map((a) => {
    const at = a.indexOf('=');
    return [a.slice(0, at), JSON.parse(a.slice(at + 1))];
  })) as Partial<ConfigValues>;
  const cfg = new IncidentConfig(overrides);
  const r = national(overrides);
  const launches = r.run.chronicle.filter((i) => i.kind === 'invasion_launched');
  const ok = Object.entries(r.report.statuses).filter(([, s]) => s.startsWith('合格')).map(([id]) => id.slice(-2));
  console.log(`背骨 ${ok.length}（必須 ${r.report.summary.required}） ${ok.join(',')}`);
  for (const house of HOUSES) {
    const own = launches.filter((i) => i.roles.attacker === house);
    const tally = new Map<string, number>();
    const add = (key: string) => tally.set(key, (tally.get(key) ?? 0) + 1);
    let levied = 0;
    let neighbours = 0;
    for (const i of own) {
      if (i.outcome.rear_levy) levied++;
      const state = r.run.timeline.getStateAtMonth(Math.max(r.run.first - 1, i.month_index - 1));
      const after = r.run.timeline.getStateAtMonth(i.month_index);
      const origin = after.campaigns[i.campaign_id!]?.origin;
      if (!origin) { add('起点不明'); continue; }
      const mine = state.regions[origin].neighbors!.filter((n) => state.regions[n].controller === house);
      if (!mine.length) add(`隣に自領なし（${origin}）`);
      for (const n of mine) {
        neighbours++;
        const hard = rearEasePercent(cfg, state.regions, n, origin) === 0;
        const open = state.regions[n].neighbors!.flatMap((x) => {
          const holder = state.regions[x].occupier ?? state.regions[x].controller;
          if (holder === null) return isClosedVacancy(cfg, state.regions[x]) ? [] : [`空白地:${x}`];
          return holder === house || isFriendly(state, house, holder) ? [] : [`${holder}:${relation(state, house, holder)}`];
        });
        add(`${n}→${origin} ${hard ? '地形' : ''}${open.length ? ` 前線[${[...new Set(open)].join(' ')}]` : ''}${!hard && !open.length ? ' 条件は満たす' : ''}`);
      }
    }
    console.log(`\n${house} 出兵${own.length} 集めた${levied} 隣の自領のべ${neighbours}`);
    for (const [key, n] of [...tally].sort((a, b) => b[1] - a[1]).slice(0, 9)) console.log(`  ${n}  ${key}`);
  }
  const aims = new Map<string, number>();
  for (const i of launches) if (['takeda', 'hojo', 'uesugi'].includes(i.roles.attacker as string)) {
    const key = `${i.roles.attacker}>${i.region_id}`;
    aims.set(key, (aims.get(key) ?? 0) + 1);
  }
  console.log(`\n行き先 ${[...aims].map(([k, n]) => `${k} ${n}`).join(', ')}`);
  const held = r.run.chronicle.filter((i) => i.kind === 'control_changed' && ['omi_south', 'mikawa', 'kazusa', 'suruga', 'mino', 'izumo', 'kozuke_west', 'shinano_north'].includes(i.region_id!));
  console.log(held.map((i) => `${monthLabel(i.month_index)} ${i.region_id}:${i.outcome.controller}`).join(' → '));
}
