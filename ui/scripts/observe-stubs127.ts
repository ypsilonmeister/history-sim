/**
 * Issue #127 V5/観測: 振幅 × シードで、新しい地域（全国の仮置き）への侵攻・合戦・支配の変化を数える（受け入れ線なし）。
 * 使い方: node scripts/run-ts.mjs scripts/observe-stubs127.ts [--amplitudes 0,10,20,40] [--seeds 0:20]
 * 出力は JSON Lines。
 */
import { type State } from '../src/engine/incident/index';
import { runWithNaming } from '../src/engine/integration/runner';
import { worlds } from '../src/data/worlds';
import { monthIndex } from '../src/engine/incident/index';
import { STUB_FACTIONS, STUB_REGIONS, STUB_SIDECARS } from '../src/data/stubs127.fixture';
import { intList } from './cli-common';

export function main(argv: string[]): void {
  const opt = (name: string, dflt: string) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : dflt; };
  const amplitudes = intList(opt('--amplitudes', '0,10,20,40'));
  const seeds = intList(opt('--seeds', '0:20'));
  const w = worlds()['national_1560'];
  const world = structuredClone(w.world) as State;
  if (argv.includes('--with-excluded')) { // 外した辺（sidecar の excluded_edges）を戻した世界
    for (const sc of Object.values(STUB_SIDECARS)) {
      for (const e of sc.meta.excluded_edges as { a: string; b: string }[]) {
        world.regions[e.a].neighbors.push(e.b);
        world.regions[e.b].neighbors.push(e.a);
      }
    }
  }
  const stubSet = new Set(STUB_REGIONS);
  for (const amplitude of amplitudes) {
    for (const worldSeed of seeds) {
      const r = runWithNaming(structuredClone(world) as State, { worldSeed, amplitude, enableNaming: false, catchInvariantErrors: true });
      const into = new Map<string, number>();
      const battles = new Map<string, number>();
      let firstInvasion: number | null = null;
      for (const i of r.chronicle) {
        if (i.region_id && stubSet.has(i.region_id)) {
          if (i.kind === 'invasion_launched') { into.set(i.region_id, (into.get(i.region_id) ?? 0) + 1); firstInvasion ??= i.month_index; }
          if (i.kind === 'battle') battles.set(i.region_id, (battles.get(i.region_id) ?? 0) + 1);
        }
      }
      const at = (m: number) => r.timeline.getStateAtMonth(m);
      const controllers = (m: number) => Object.fromEntries(STUB_REGIONS.map((id) => [id, at(m).regions[id].controller]));
      console.log(JSON.stringify({
        amplitude, seed: worldSeed, first_invasion_into_stub: firstInvasion,
        invasions_into_stub: Object.fromEntries(into), battles_in_stub: Object.fromEntries(battles),
        controllers_1567_12: controllers(monthIndex(1567, 12)), controllers_1573_12: controllers(monthIndex(1573, 12)),
        stub_factions_1573_12: Object.fromEntries(STUB_FACTIONS.map((f) => [f, at(monthIndex(1573, 12)).factions[f].status])),
        aborted: r.abortedOnInvariantViolation,
      }));
    }
  }
}
