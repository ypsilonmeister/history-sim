/** #440 月初の制約を独立に観測する。実際の候補に残らない経路も含む。 */
import type { ConfigValues, State } from '../src/engine/incident/index.ts';
import type { InvasionEvaluation } from '../src/engine/incident/probes.ts';
import { nominal } from '../src/engine/incident/authority.ts';
import { concentrationShares } from '../src/engine/incident/processes.ts';
import { hasPassageRequestFor, invasionMotives, isMutualPeace, relationKind } from '../src/engine/incident/relations.ts';
import { launchSupply } from '../src/engine/incident/schedule.ts';
import {
  effectiveAuthority, freeCommanders, heldByStubFront, invasionDecisionMaker,
  isActiveInfiltrationAgent, isNominalHouse, isStub,
} from '../src/engine/incident/state.ts';
import { crossingSupplyPercent, edgeClosed, routeTroops } from '../src/engine/incident/terrain.ts';

// 戦闘時に兵数の寄与が減り始める境界。出陣を禁止する上限ではない。
function commandLimit(state: State, cfg: ConfigValues, actor: string) {
  const head = invasionDecisionMaker(state, actor);
  if (!head || !state.persons[head].alive || state.persons[head].minor) return null;
  const busy = state.persons[head].active_campaign_id !== null
    || (effectiveAuthority(state, actor) !== null && isActiveInfiltrationAgent(state, head));
  const commander = busy ? freeCommanders(state, actor, cfg.NON_COMBATANT_WIFE_ENABLED === 1)[0] : head;
  if (!commander) return null;
  const lead = state.persons[commander].stats.leadership;
  const cap = cfg.LORD_COMMAND_CAP_PERCENT > 0
    ? Math.floor(state.persons[head].stats.leadership * cfg.LORD_COMMAND_CAP_PERCENT / 100) : lead;
  return Math.min(lead, cap) * cfg.COMMAND_TROOPS_PER_LEADERSHIP;
}

export function preparationGates(state: State, cfg: ConfigValues, month: number, evaluations: InvasionEvaluation[]) {
  const rows = [];
  const { regions } = state;
  for (const [origin, from] of Object.entries(regions)) {
    const actor = from.controller;
    if (!actor || from.occupier || isStub(state, actor) || isNominalHouse(state, actor)) continue;
    const base = concentrationShares(state, cfg, actor, origin, month).reduce((sum, [, n]) => sum + n, 0);
    const limit = commandLimit(state, cfg, actor);
    for (const region of from.neighbors) {
      const target = regions[region];
      const defender = target.occupier ?? target.controller;
      if (defender === actor) continue;
      const relation = defender ? relationKind(state, actor, defender) : null;
      const { request, justification } = invasionMotives(state, cfg, month, actor, defender, region);
      // 戦争・敵対、または正の名分・大義・要請（通行拒否分も含む）を動機とする。
      const motivated = relation === 'war' || relation === 'hostile' || justification > 0
        || nominal(state, cfg, month, actor, defender).score > 0
        || request + (hasPassageRequestFor(state, cfg, month, actor, defender, region) ? cfg.MOTIVE_REQUEST_POINTS : 0) > 0;
      if (!motivated && !(actor === 'takeda' && region === 'mikawa')) continue;
      const frontSuppressed = !(cfg.FRONT_SUPPRESSION_RECENT_MONTHS > 0 && target.controller === actor && target.occupier)
        && heldByStubFront(state, actor, defender, cfg.FRONT_SUPPRESSION_GENERAL === 1,
          cfg.FRONT_NEGLIGIBLE_PERCENT, cfg.FRONT_SUPPRESSION_RECENT_MONTHS, month);
      // 後方動員を加える前の候補兵数・兵糧。積雪で閉じていても経路の格による上限は別に測る。
      const troops = routeTroops(cfg, regions, origin, region, base);
      const supply = launchSupply(cfg, from.supply_stock, troops, crossingSupplyPercent(cfg, regions, origin, region));
      const ev = evaluations.find(v => v.month === month && v.attacker === actor && v.origin === origin && v.target === region);
      rows.push({
        actor, origin, region, defender, month, motivated, relation,
        mutualPeace: defender !== null && isMutualPeace(state, actor, defender),
        frontSuppressed, routeClosed: edgeClosed(cfg, regions, origin, region, month),
        troops, supply, shortTroops: troops < cfg.MIN_INVASION_TROOPS, shortSupply: supply < cfg.MIN_LAUNCH_SUPPLY,
        exhausted: state.factions[actor].exhaustion >= cfg.MAX_EXHAUSTION_FOR_INVASION, commandLimit: limit,
        estimatedAttack: ev?.estimate.attack, estimatedDefense: ev?.estimate.effVisible,
        score: ev?.score ?? null, reason: ev?.reason ?? null,
      });
    }
  }
  return rows;
}
