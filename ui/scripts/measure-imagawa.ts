/** Issue #74 の同一シード比較。引数に比較する初期世界の JSON を指定できる。 */
import { readFileSync } from 'node:fs';
import { monthIndex, type State } from '../src/engine/incident/index';
import { checkReferenceFacts } from '../src/engine/integration/referenceFacts';
import { assignTargets } from '../src/engine/integration/trace';
import { getWorld } from '../src/data/worlds';
import { runWithNaming } from '../src/engine/integration/runner';

const end = monthIndex(1567, 12);
const earlyEnd = monthIndex(1562, 12);
const away = ['mikawa', 'owari', 'mino', 'suruga'];
const oldRoster = ['imagawa-yoshimoto', 'imagawa-ujizane'];
const battleDeath = (reason: unknown) => reason === 'battle' || reason === 'wipeout';

export function main(args: string[]): void {
  const spec = getWorld('national_1560')!;
  const world = args[0] ? JSON.parse(readFileSync(args[0], 'utf8')) as State : spec.world;
  for (const amplitude of [0, 10, 20, 40]) {
    for (let seed = 0; seed < 20; seed++) {
      const run = runWithNaming(world, { worldSeed: seed, amplitude, enableNaming: amplitude === 0, registry: spec.registry });
      const { chronicle, seriesStates, state } = run;
      const deaths = chronicle.filter((i) => i.kind === 'person_died');
      const matsudairaAttacks = chronicle.filter((i) => i.roles.attacker === 'matsudaira' && i.region_id === 'suruga'
        && ['invasion_launched', 'battle', 'control_changed', 'retreat'].includes(i.kind));
      const attacks = chronicle.filter((i) =>
        i.kind === 'invasion_launched' && i.roles.attacker === 'takeda' && away.includes(i.region_id!));
      const added = (id: unknown) => typeof id === 'string' && world.persons[id]?.faction === 'imagawa'
        && !oldRoster.includes(id);
      const transitions = (id: string) => {
        let previous = world.regions[id].controller;
        return Object.entries(seriesStates).flatMap(([month, series]) => {
          const controller = series.regions[id].controller;
          if (controller === previous) return [];
          previous = controller;
          return [{ month: Number(month), controller }];
        });
      };
      console.log(JSON.stringify({
        amplitude, seed,
        nobunagaAlive: state.persons['oda-nobunaga'].alive,
        battleDeaths: deaths.filter((i) => battleDeath(i.outcome.reason)).length,
        ujizaneDeaths: deaths.filter((i) => i.roles.person === 'imagawa-ujizane')
          .map((i) => ({ month: i.month_index, reason: i.outcome.reason })),
        extinction: chronicle.find((i) => i.kind === 'faction_extinct' && i.roles.faction === 'imagawa')?.month_index,
        head: state.factions.imagawa.head,
        suruga: seriesStates[end].regions.suruga.controller,
        surugaChanges: transitions('suruga'), mikawaChanges: transitions('mikawa'),
        rosterDeaths: deaths.filter((i) => added(i.roles.person))
          .map((i) => ({ person: i.roles.person, month: i.month_index, reason: i.outcome.reason })),
        defections: chronicle.filter((i) => i.kind === 'defection_succeeded' && added(i.roles.person))
          .map((i) => ({ person: i.roles.person, month: i.month_index, mode: i.outcome.mode })),
        defenders: chronicle.filter((i) => i.kind === 'battle' && i.roles.defender === 'imagawa')
          .map((i) => i.roles.defender_commander),
        commanders: chronicle.filter((i) => i.kind === 'invasion_launched' && i.roles.attacker === 'imagawa')
          .map((i) => i.roles.attacker_commander),
        matsudairaAttacks: matsudairaAttacks.map((i) => ({
          kind: i.kind, month: i.month_index, defender: i.roles.defender_commander, outcome: i.outcome.battle_outcome,
        })),
        earlyTakeda: attacks.some((i) => i.month_index <= earlyEnd),
        lateTakeda: attacks.some((i) => i.month_index > earlyEnd),
        targets: amplitude === 0 ? Object.fromEntries(
          Object.entries(assignTargets(run, spec.traceTargets)).map(([id, assignment]) => [id, assignment.passed]),
        ) : undefined,
        authorityFact: amplitude === 0 ? checkReferenceFacts(run.chronicle, spec.reference).ujizane_received_imagawa_authority : undefined,
      }));
    }
  }
}
