/** Issue #71 の出兵と実戦の照合。 */
import type { Incident } from '../incident/index.ts';

export const nonScheduled = (i: Incident) => i.kind === 'invasion_launched' && i.outcome.scheduled === undefined;
export function invasionHistory(chronicle: Incident[], memory: number) {
  const launches = chronicle.filter(nonScheduled);
  const firstBattles = new Map<string, Incident>();
  const last = new Map<string, Incident>();
  const repeats: { previous: string | null; next: string | null; month: number; key: string }[] = [];
  for (const i of chronicle) {
    if (i.kind !== 'battle' || !i.campaign_id || !i.roles.defender || !(Number(i.pre_state_ref.defender_troops) > 0)) continue;
    if (!firstBattles.has(i.campaign_id)) firstBattles.set(i.campaign_id, i);
  }
  const neverObserved = launches.filter((i) => !firstBattles.has(i.campaign_id!));
  const observed = launches.flatMap((i) => firstBattles.get(i.campaign_id!) ?? []);
  observed.sort((a, b) => a.month_index - b.month_index);
  for (const i of observed) {
    const key = JSON.stringify([i.roles.attacker, i.region_id, i.roles.defender]);
    const previous = last.get(key);
    if (previous && i.month_index - previous.month_index <= memory) {
      repeats.push({ previous: previous.campaign_id, next: i.campaign_id, month: i.month_index, key });
    }
    last.set(key, i);
  }
  return { launches, repeats, neverObserved };
}
