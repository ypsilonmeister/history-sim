/**
 * 斎藤の本データ化（Issue #59）の実測。振幅 0/10/20/40 × 20シードで、
 *  - 1567年の美濃の支配替え（evt-1567-inabayama）の成否
 *  - 武田の西・南への侵攻 run の数（〜1562/12 と 1563〜1567）と、1562/12・期末に武田が西を保持した run
 *  - 龍興の期末の生存、義龍の死の月
 * を表にする。使い方: node scripts/run-ts.mjs scripts/measure-saito.ts [world.json]
 */
import { readFileSync } from 'node:fs';
import { type State } from '../src/engine/incident/index';
import { runWithNaming } from '../src/integration/realRuns';

const AWAY = ['mikawa', 'owari', 'mino', 'suruga'];
const WEST = ['mikawa', 'owari', 'mino'];
const END_ACCEPTED = 1562 * 12 + 12;
const W1567 = [1567 * 12 + 1, 1567 * 12 + 12];

export function main(argv: string[]): void {
  const path = argv[0] ?? new URL('../../data/national/world_1560.json', import.meta.url).pathname;
  const world = JSON.parse(readFileSync(path, 'utf8'));
  console.log('amp | 西南侵攻(〜1562) | 西南侵攻(1563〜) | うち駿河のみ | 1562末に西保持 | 期末に西保持 | 美濃の支配替え(全期間) | 1567に織田が美濃を取る | 期末に美濃が織田 | 龍興の期末生存(目標成立run) | 義龍の死の月');
  for (const amplitude of [0, 10, 20, 40]) {
    let early = 0, late = 0, surugaOnly = 0, held1562 = 0, heldEnd = 0, anyChange = 0, hit1567 = 0, minoOda = 0, survive = 0;
    const deaths: number[] = [];
    for (let worldSeed = 0; worldSeed < 20; worldSeed++) {
      const r = runWithNaming(structuredClone(world) as State, { worldSeed, amplitude, enableNaming: false });
      const moves = r.chronicle.filter((i) => AWAY.includes(i.region_id!)
        && ((i.kind === 'invasion_launched' && i.roles.attacker === 'takeda')
          || (i.kind === 'infiltration_started' && i.roles.actor === 'takeda')));
      const e = moves.filter((i) => i.month_index <= END_ACCEPTED);
      const l = moves.filter((i) => i.month_index > END_ACCEPTED);
      if (e.some((i) => i.kind === 'invasion_launched')) early++;
      if (l.length) late++;
      if (l.length && l.every((i) => i.region_id === 'suruga')) surugaOnly++;
      if (WEST.some((id) => r.seriesStates[END_ACCEPTED]?.regions[id].controller === 'takeda')) held1562++;
      if (WEST.some((id) => r.state.regions[id].controller === 'takeda')) heldEnd++;
      const changes = r.chronicle.filter((i) => i.kind === 'control_changed' && i.region_id === 'mino');
      if (changes.length) anyChange++;
      const target = changes.filter((i) => i.roles.attacker === 'oda' && i.roles.defender === 'saito'
        && i.month_index >= W1567[0] && i.month_index <= W1567[1]);
      if (target.length) { hit1567++; if (r.state.persons['saito-tatsuoki'].alive) survive++; }
      if (r.state.regions.mino.controller === 'oda') minoOda++;
      const d = r.chronicle.find((i) => i.kind === 'person_died' && i.roles.person === 'saito-yoshitatsu');
      if (d) deaths.push(d.month_index);
    }
    const fmt = (m: number) => `${Math.floor((m - 1) / 12)}-${String(((m - 1) % 12) + 1).padStart(2, '0')}`;
    const range = deaths.length ? `${fmt(Math.min(...deaths))}〜${fmt(Math.max(...deaths))} (${deaths.length}/20)` : '-';
    console.log([amplitude, early, late, surugaOnly, held1562, heldEnd, anyChange, hit1567, minoOda, `${survive}/${hit1567}`, range].join(' | '));
  }
}
