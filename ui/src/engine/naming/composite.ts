/**
 * 有向の causal_links（後続 -> 原因）による単発／複合候補の組み立て（engine/naming/composite.py の移植）。
 * campaign_id だけでは連結しない（同じ作戦の別の戦いの死を誤帰属させないため）。
 */
import { compareStr } from '../incident/pycompat.ts';
import type { HistoryPattern, NamingIncident } from './schema.ts';

export const precisionOf = (incident: NamingIncident): string | undefined => incident.date?.precision;

/** 月が確定しているか。年精度は代表月が入っていても未確定。 */
export function monthResolved(incident: NamingIncident): boolean {
  const precision = precisionOf(incident);
  return Number.isInteger(incident.month_index) && precision !== 'year' && precision !== 'unknown';
}

export function clearlyOutsideChain(primary: NamingIncident, dependent: NamingIncident, maxChainMonths: number): boolean {
  if (!(monthResolved(primary) && monthResolved(dependent))) return false;
  const gap = dependent.month_index! - primary.month_index!;
  return !(gap >= 0 && gap <= maxChainMonths);
}

/**
 * 原因方向へ辿る。主イベントに達した経路はそこで打ち切る（通り抜け禁止）。
 * 戻り値は [到達した主イベント ID の集合, 欠測・断絶を示すフィールド名の列]。
 */
export function traceCauses(
  incident: NamingIncident, byId: Map<string, NamingIncident>, primaryKind: string, maxDepth: number,
): [Set<string>, string[]] {
  const reached = new Set<string>();
  const broken: string[] = [];
  const seen = new Set([incident.incident_id]);
  let frontier = [incident];
  for (let depth = 0; depth < maxDepth; depth++) {
    const following: NamingIncident[] = [];
    for (const node of frontier) {
      const links = node.causal_links;
      if (links === undefined || links === null) {
        broken.push(`causal_links:${node.incident_id}`);
        continue;
      }
      for (const link of links) {
        if (seen.has(link)) continue;
        seen.add(link);
        const cause = byId.get(link);
        if (cause === undefined) broken.push(`dangling_causal_link:${link}`);
        else if (cause.kind === primaryKind) reached.add(link);
        else following.push(cause);
      }
    }
    frontier = following;
  }
  return [reached, broken.sort(compareStr)];
}

export const byIncidentId = (a: NamingIncident, b: NamingIncident) => compareStr(a.incident_id, b.incident_id);

/** [主インシデント, 従属インシデントの列] を主インシデント ID 順で返す。 */
export function buildCandidates(
  pattern: HistoryPattern, incidents: readonly NamingIncident[], byId: Map<string, NamingIncident>,
): [NamingIncident, NamingIncident[]][] {
  const primaries = incidents.filter((i) => i.kind === pattern.primary_kind).sort(byIncidentId);
  const attached = new Map<string, NamingIncident[]>(primaries.map((p) => [p.incident_id, []]));
  const chain = pattern.composite_chain;
  if (chain !== null) {
    for (const event of [...incidents].sort(byIncidentId)) {
      if (!chain.chain_kinds.includes(event.kind as string)) continue;
      const [reached] = traceCauses(event, byId, pattern.primary_kind, chain.max_causal_depth);
      for (const primaryId of reached) {
        if (!clearlyOutsideChain(byId.get(primaryId)!, event, chain.max_chain_months)) {
          attached.get(primaryId)!.push(event);
        }
      }
    }
  }
  return primaries.map((p) => [p, attached.get(p.incident_id)!]);
}
