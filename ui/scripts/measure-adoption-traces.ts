/** Issue #71 — 桶狭間 exact と今川の実権移行をシード別に照合する。 */
import { readFileSync } from 'node:fs';
import { isDeepStrictEqual, parseArgs } from 'node:util';
import { getWorld } from '../src/data/worlds.ts';
import { IncidentConfig, monthIndex, type State } from '../src/engine/incident/index.ts';
import { historyDeviations } from '../src/engine/integration/digest.ts';
import { checkReferenceFacts } from '../src/engine/integration/referenceFacts.ts';
import { runWithNaming } from '../src/engine/integration/runner.ts';
import { assignTargets } from '../src/engine/integration/trace.ts';

export function main(argv: string[]) {
  const { values } = parseArgs({ args: argv, options: {
    world: { type: 'string' }, config: { type: 'string' },
    seeds: { type: 'string', default: '0:20' }, end: { type: 'string' },
    'check-imagawa': { type: 'boolean' },
  } });
  const [start, stop] = values.seeds.split(':').map(Number);
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(stop) || start < 0 || stop <= start) {
    throw new Error('--seeds must be a nonempty start:end range');
  }
  if (!values.world || !values.config) throw new Error('--world and --config are required');
  const world = JSON.parse(readFileSync(values.world, 'utf8')) as State;
  const config = new IncidentConfig(JSON.parse(readFileSync(values.config, 'utf8')));
  const { registry, reference, traceTargets, factLabels } = getWorld('national_1560')!;
  let end: number | undefined;
  if (values.end) {
    const [year, month] = values.end.split('-').map(Number);
    end = monthIndex(year, month);
  }
  const fact = 'ujizane_received_imagawa_authority';
  const runs = Array.from({ length: stop - start }, (_, index) => {
    const seed = start + index;
    const run = runWithNaming(world, { worldSeed: seed, amplitude: 0, registry, config, end });
    const targets = assignTargets(run, traceTargets);
    const exact = targets['evt-1560-okehazama'].exact;
    if (!values['check-imagawa']) return { seed, exact };
    const transfers = run.chronicle.filter(i => i.kind === 'authority_transferred');
    const [transfer] = transfers;
    const death = run.chronicle.find(i => i.kind === 'person_died' && i.roles.person === 'imagawa-yoshimoto');
    const battle = run.chronicle.find(i => i.kind === 'battle' && death?.causal_links.includes(i.incident_id));
    const independence = run.chronicle.find(i => i.kind === 'vassal_independence' && i.roles.faction === 'matsudaira');
    const checks = {
      roles: isDeepStrictEqual(transfer?.roles, {
        faction: 'imagawa', predecessor: 'imagawa-yoshimoto', successor: 'imagawa-ujizane',
      }),
      linkedDeath: !!death && !!transfer?.causal_links.includes(death.incident_id),
      battleCommander: battle?.roles.attacker_commander === 'imagawa-yoshimoto',
      linkedIndependence: !!transfer && !!independence?.causal_links.includes(transfer.incident_id),
      head: Object.values(run.seriesStates).every(series => series.factions.imagawa.head === 'imagawa-ujizane'),
      okazaki: targets['evt-1560-motoyasu-okazaki'].passed,
      fact: checkReferenceFacts(run.chronicle, reference, month => run.timeline.getStateAtMonth(month))[fact] === true,
      noDeviation: !historyDeviations(run, reference, registry, traceTargets).some(d => d.title === factLabels[fact]),
    };
    const passed = exact && transfers.length === 1 && Object.values(checks).every(Boolean);
    return { seed, exact, transfers: transfers.length, checks, passed,
      incidents: passed ? undefined : {
        transfers: transfers.map(i => i.incident_id), death: death?.incident_id, battle: battle?.incident_id,
        independence: independence?.incident_id,
      },
    };
  });
  console.log(JSON.stringify(runs));
}
