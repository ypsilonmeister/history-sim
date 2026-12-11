/** Issue #85 の基準版と実装版を同じシード・振幅で照合する。 */
import { monthIndex } from '../src/engine/incident/index';
import { getWorld } from '../src/data/worlds';
import { runWithNaming } from '../src/engine/integration/runner';
import { assignTargets } from '../src/engine/integration/trace';

export function main(): void {
  const spec = getWorld('national_1560')!;
  const nobunagaDeadline = monthIndex(1567, 12);
  const imagawaDeadline = monthIndex(1564, 12);
  for (const amplitude of [0, 10, 20, 40]) {
    for (let seed = 0; seed < 20; seed++) {
      const run = runWithNaming(spec.world, { worldSeed: seed, amplitude, registry: spec.registry });
      if (run.abortedOnInvariantViolation) throw new Error(`invariant violation: ${amplitude}/${seed}`);
      const targets = Object.fromEntries(Object.entries(assignTargets(run, spec.traceTargets))
        .map(([id, { tier, passed }]) => [id, { tier, passed }]));
      const ofKind = (kind: string) => run.chronicle.filter((i) => i.kind === kind);
      const succession = ofKind('succession').filter((i) => ['saito', 'takeda'].includes(String(i.roles.faction)));
      const transfer = ofKind('authority_transferred').find((i) => i.roles.faction === 'imagawa'
        && i.roles.predecessor === 'imagawa-yoshimoto' && i.roles.successor === 'imagawa-ujizane');
      const battleIds = new Set(ofKind('battle').map((i) => i.incident_id));
      const death = ofKind('person_died').find((i) => i.roles.person === 'imagawa-yoshimoto'
        && i.causal_links.some((id) => battleIds.has(id)));
      const independence = ofKind('vassal_independence').find((i) => i.roles.faction === 'matsudaira');
      console.log(JSON.stringify({
        amplitude, seed,
        targets,
        succession: succession.map((i) => [i.month_index, i.roles]),
        abdications: ofKind('abdication').map((i) => [i.month_index, i.roles]),
        imagawaChain: Boolean(death && transfer?.causal_links.includes(death.incident_id)
          && independence?.causal_links.includes(transfer.incident_id)),
        nobunaga: run.seriesStates[nobunagaDeadline].persons['oda-nobunaga'].alive,
        imagawa: run.timeline.getStateAtMonth(imagawaDeadline).factions.imagawa.exists,
        ujizane: run.seriesStates[imagawaDeadline].persons['imagawa-ujizane'].alive,
      }));
    }
  }
}
