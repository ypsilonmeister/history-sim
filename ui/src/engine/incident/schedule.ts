/**
 * 仮勢力の予定の実行（§11-18、Stage 5）。予定はデータで、固有名や年では分岐しない。
 * 実行できない予定は理由を記録して見送り、再試行しない。
 */
import { abortCampaign } from './forces.ts';
import { crossingSupplyPercent, routeClosed, routeTroops, snowClosed } from './terrain.ts';
import type { Context } from './context.ts';
import { compareStr, compareTuple, floorDiv, req } from './pycompat.ts';
import { abortCampaignsBetween, canAct } from './repertoire.ts';
import { reconcileInfiltrations } from './reconcile.ts';
import { relationKind, setPairRelation } from './relations.ts';
import { activeCampaigns, isCollapsed, isFriendly, isStub } from './state.ts';
import type {
  AllianceProposalIntent, ConfigValues, InvasionIntent, ScheduledIntent, ScheduleEntry,
} from './types.ts';

type Entry<A extends ScheduleEntry['action']> = ScheduleEntry & { action: A };

/** 出陣に持たせる兵糧。野望による侵攻と予定の出兵で共通。 */
export const launchSupply = (
  cfg: ConfigValues, stock: number, troops: number, percent = 100, minSupply = cfg.MIN_LAUNCH_SUPPLY,
): number => Math.min(stock, Math.max(
  minSupply,
  floorDiv(floorDiv(troops * cfg.SUPPLY_PER_100_TROOPS * cfg.LAUNCH_SUPPLY_MONTHS, 100) * percent, 100),
));

const pairOf = (a: string, b: string) => [a, b].sort(compareStr);

function rejectEntry(ctx: Context, fid: string, entry: ScheduleEntry, reason: string): void {
  const scheduled = entry.id;
  if (entry.action === 'invade') {
    ctx.emit('intent_rejected', {
      regionId: entry.target,
      roles: { attacker: fid, attacker_commander: entry.commander ?? ctx.state.factions[fid].head },
      outcome: { reason, origin: entry.origin, scheduled },
    });
  } else if (entry.action === 'withdraw') {
    ctx.emit('intent_rejected', {
      regionId: entry.target, roles: { faction: fid }, outcome: { kind: 'withdraw', reason, scheduled },
    });
  } else {
    ctx.emit('intent_rejected', {
      roles: { faction: fid, factions: pairOf(fid, entry.with) }, outcome: { kind: 'relation', reason, scheduled },
    });
  }
}

/** 出兵・打診の列の1件。実行できない予定も、自分の順番で記録できるように列に残す。 */
export type QueuedAction = ScheduledInvasion | AllianceProposalIntent | { reject: () => void };

/** 順番待ちの出兵。同じ出撃元を使う先の出兵があるので、兵力と兵糧はまだ決めない。 */
export type ScheduledInvasion = Omit<InvasionIntent, 'troops_requested' | 'supply_requested'>
  & { commit_percent: number };

/** 列の先頭に来た出兵に、その時点の出撃元から兵力と兵糧を割り当てる。 */
export function sizeInvasion(ctx: Context, { commit_percent, ...intent }: ScheduledInvasion): InvasionIntent {
  const origin = req(ctx.state.regions, intent.origin_region);
  const rawTroops = floorDiv(origin.mobilizable_troops * commit_percent, 100);
  const troops = routeTroops(ctx.config, ctx.state.regions, intent.origin_region, intent.target_region, rawTroops);
  return { ...intent, troops_requested: troops, supply_requested: launchSupply(
      ctx.config, origin.supply_stock, troops,
      crossingSupplyPercent(ctx.config, ctx.state.regions, intent.origin_region, intent.target_region),
    ),
  };
}

/** 断絶した勢力は何も出さない。当主が自分の意思で動けなければ見送る。 */
function ready(ctx: Context, { faction_id: fid, entry }: ScheduledIntent): boolean {
  if (!req(ctx.state.factions, fid).exists) return false;
  if (canAct(ctx.state, fid)) return true;
  rejectEntry(ctx, fid, entry, 'faction_incapacitated');
  return false;
}

function withdraw(ctx: Context, fid: string, entry: Entry<'withdraw'>): void {
  const campaigns = activeCampaigns(ctx.state)
    .filter(([, c]) => c.attacker === fid && c.target === entry.target && c.phase !== 'retreating');
  if (!campaigns.length) rejectEntry(ctx, fid, entry, 'no_campaign');
  for (const [cid, c] of campaigns) {
    abortCampaign(ctx, cid, c.last_incident_id, 'scheduled_withdrawal', [], { scheduled: entry.id });
  }
}

/** 実勢力との同盟だけは、相手の判定を通す打診にする。 */
const isProposal = (ctx: Context, entry: Entry<'relation'>) =>
  entry.relation === 'alliance' && !isStub(ctx.state, entry.with);

function changeRelation(ctx: Context, fid: string, entry: Entry<'relation'>): void {
  const { with: other, relation } = entry;
  if (!req(ctx.state.factions, other).exists) return rejectEntry(ctx, fid, entry, 'target_extinct');
  if (relationKind(ctx.state, fid, other) === relation) return rejectEntry(ctx, fid, entry, 'no_change');
  if (relation === 'alliance' && (isCollapsed(ctx.state, fid) || isCollapsed(ctx.state, other))) {
    return rejectEntry(ctx, fid, entry, 'collapsed');
  }
  const record = ctx.emit('relation_changed', {
    roles: { faction: fid, factions: pairOf(fid, other) }, outcome: { relation, scheduled: entry.id },
  });
  setPairRelation(ctx, record.state_diffs, fid, other, relation);
  if (relation === 'alliance') {
    abortCampaignsBetween(ctx, fid, other, record.incident_id);
    reconcileInfiltrations(ctx, record.incident_id);
  }
}

function proposal(ctx: Context, fid: string, entry: Entry<'relation'>): AllianceProposalIntent | string {
  const other = entry.with;
  const reason = !req(ctx.state.factions, other).exists ? 'target_extinct'
    : isFriendly(ctx.state, fid, other) ? 'no_change' : null;
  if (reason) return reason;
  return {
    kind: 'alliance', proposer_id: fid, deciding_head_id: ctx.state.factions[fid].head!, target_id: other,
    priority_score: ctx.config.ALLIANCE_PROPOSE_THRESHOLD, scheduled: entry.id,
  };
}

function invasion(ctx: Context, fid: string, entry: Entry<'invade'>): ScheduledInvasion | string {
  const { state, config: cfg } = ctx;
  const origin = req(state.regions, entry.origin);
  if (!req(origin, 'neighbors').includes(entry.target)) return 'not_adjacent';
  if (routeClosed(cfg, state.regions, entry.origin, entry.target)) return 'no_passable_route';
  if (snowClosed(cfg, state.regions, entry.origin, entry.target, ctx.month_index)) {
    ctx.snowClosureProbe?.('scheduled', ctx.month_index, fid, entry.origin, entry.target);
    return 'snow_closed';
  }
  const head = state.factions[fid].head!;
  // 指定の指揮官が未出生・死亡・離籍・幼少なら当主が率いる
  const named = entry.commander !== undefined && Object.hasOwn(state.persons, entry.commander)
    ? state.persons[entry.commander] : null;
  const commander = named && named.alive && named.faction === fid && !named.minor ? entry.commander! : head;
  return {
    attacker_id: fid, deciding_head_id: head, commander_id: commander, origin_region: entry.origin,
    target_region: entry.target, commit_percent: entry.commit_percent ?? cfg.COMMIT_RATIO_PERCENT,
    priority_score: cfg.INVASION_THRESHOLD, scheduled: entry.id,
  };
}

/**
 * 撤収 → 即時の関係を実行し、出兵と同盟打診は (勢力 ID, 予定 ID) 順の1本の列にして返す。
 * 列は呼び出し側が順に解決する。各段も同じ順。
 * read: intents, factions, persons, regions, campaigns, relations
 * write: relations, campaigns（撤収）, regions, persons.active_campaign_id, infiltrations（中断）
 */
export function resolveSchedule(ctx: Context, intents: ScheduledIntent[]): QueuedAction[] {
  const ordered = [...intents].sort((a, b) => compareTuple([a.faction_id, a.entry.id], [b.faction_id, b.entry.id]));
  for (const intent of ordered) {
    const { faction_id: fid, entry } = intent;
    if (entry.action === 'withdraw' && ready(ctx, intent)) withdraw(ctx, fid, entry);
  }
  for (const intent of ordered) {
    const { faction_id: fid, entry } = intent;
    if (entry.action === 'relation' && !isProposal(ctx, entry) && ready(ctx, intent)) changeRelation(ctx, fid, entry);
  }
  const queue: QueuedAction[] = [];
  for (const { faction_id: fid, entry } of ordered) {
    if (entry.action === 'withdraw' || (entry.action === 'relation' && !isProposal(ctx, entry))) continue;
    if (!req(ctx.state.factions, fid).exists) continue;
    const built = !canAct(ctx.state, fid) ? 'faction_incapacitated'
      : entry.action === 'invade' ? invasion(ctx, fid, entry) : proposal(ctx, fid, entry);
    queue.push(typeof built === 'string' ? { reject: () => rejectEntry(ctx, fid, entry, built) } : built);
  }
  return queue;
}
