/**
 * 仮勢力の予定の実行（§11-18、Stage 5）。予定はデータで、固有名や年では分岐しない。
 * 実行できない予定は理由を記録して見送り、再試行しない。
 */
import { abortCampaign } from './forces.ts';
import type { Context } from './processes.ts';
import { compareStr, compareTuple, floorDiv, req } from './pycompat.ts';
import { abortCampaignsBetween, canAct, reconcileInfiltrations, relationKind, setPairRelation } from './repertoire.ts';
import { activeCampaigns, isFriendly, isStub } from './state.ts';
import type {
  AllianceProposalIntent, ConfigValues, InvasionIntent, ScheduledIntent, ScheduleEntry,
} from './types.ts';

type Entry<A extends ScheduleEntry['action']> = ScheduleEntry & { action: A };

/** 出陣に持たせる兵糧。野望による侵攻と予定の出兵で共通。 */
export const launchSupply = (cfg: ConfigValues, stock: number, troops: number): number => Math.min(stock, Math.max(
  cfg.MIN_LAUNCH_SUPPLY,
  floorDiv(troops * cfg.SUPPLY_PER_100_TROOPS * cfg.LAUNCH_SUPPLY_MONTHS, 100),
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
    abortCampaign(ctx, cid, c.last_incident_id, 'scheduled_withdrawal', null, { scheduled: entry.id });
  }
}

/** 実勢力との同盟だけは、相手の判定を通す打診にする。 */
const isProposal = (ctx: Context, entry: Entry<'relation'>) =>
  entry.relation === 'alliance' && !isStub(ctx.state, entry.with);

function changeRelation(ctx: Context, fid: string, entry: Entry<'relation'>): void {
  const { with: other, relation } = entry;
  if (!req(ctx.state.factions, other).exists) return rejectEntry(ctx, fid, entry, 'target_extinct');
  if (relationKind(ctx.state, fid, other) === relation) return rejectEntry(ctx, fid, entry, 'no_change');
  const record = ctx.emit('relation_changed', {
    roles: { faction: fid, factions: pairOf(fid, other) }, outcome: { relation, scheduled: entry.id },
  });
  setPairRelation(ctx, record.state_diffs, fid, other, relation);
  if (relation === 'alliance') {
    abortCampaignsBetween(ctx, fid, other, record.incident_id);
    reconcileInfiltrations(ctx, record.incident_id);
  }
}

function proposal(ctx: Context, fid: string, entry: Entry<'relation'>): AllianceProposalIntent | null {
  const other = entry.with;
  const reason = !req(ctx.state.factions, other).exists ? 'target_extinct'
    : isFriendly(ctx.state, fid, other) ? 'no_change' : null;
  if (reason) {
    rejectEntry(ctx, fid, entry, reason);
    return null;
  }
  return {
    kind: 'alliance', proposer_id: fid, deciding_head_id: ctx.state.factions[fid].head!, target_id: other,
    priority_score: ctx.config.ALLIANCE_PROPOSE_THRESHOLD, scheduled: entry.id,
  };
}

function invasion(ctx: Context, fid: string, entry: Entry<'invade'>): InvasionIntent | null {
  const { state, config: cfg } = ctx;
  const origin = req(state.regions, entry.origin);
  if (!req(origin, 'neighbors').includes(entry.target)) {
    rejectEntry(ctx, fid, entry, 'not_adjacent');
    return null;
  }
  const head = state.factions[fid].head!;
  // 指定の指揮官が未出生・死亡・離籍・幼少なら当主が率いる
  const named = entry.commander !== undefined && Object.hasOwn(state.persons, entry.commander)
    ? state.persons[entry.commander] : null;
  const commander = named && named.alive && named.faction === fid && !named.minor ? entry.commander! : head;
  const troops = floorDiv(origin.mobilizable_troops * (entry.commit_percent ?? cfg.COMMIT_RATIO_PERCENT), 100);
  return {
    attacker_id: fid, deciding_head_id: head, commander_id: commander, origin_region: entry.origin,
    target_region: entry.target, troops_requested: troops,
    supply_requested: launchSupply(cfg, origin.supply_stock, troops),
    priority_score: cfg.INVASION_THRESHOLD, scheduled: entry.id,
  };
}

/**
 * 撤収 → 即時の関係 → 出兵と同盟打診の組み立て、の順。各段は (勢力 ID, 予定 ID) 順。
 * read: intents, factions, persons, regions, campaigns, relations
 * write: relations, campaigns（撤収）, regions, persons.active_campaign_id, infiltrations（中断）
 */
export function resolveSchedule(ctx: Context, intents: ScheduledIntent[]):
  { invasions: InvasionIntent[]; alliances: AllianceProposalIntent[] } {
  const ordered = [...intents].sort((a, b) => compareTuple([a.faction_id, a.entry.id], [b.faction_id, b.entry.id]));
  for (const intent of ordered) {
    const { faction_id: fid, entry } = intent;
    if (entry.action === 'withdraw' && ready(ctx, intent)) withdraw(ctx, fid, entry);
  }
  for (const intent of ordered) {
    const { faction_id: fid, entry } = intent;
    if (entry.action === 'relation' && !isProposal(ctx, entry) && ready(ctx, intent)) changeRelation(ctx, fid, entry);
  }
  const invasions: InvasionIntent[] = [];
  const alliances: AllianceProposalIntent[] = [];
  for (const intent of ordered) {
    const { faction_id: fid, entry } = intent;
    if (entry.action === 'invade' && ready(ctx, intent)) {
      const built = invasion(ctx, fid, entry);
      if (built) invasions.push(built);
    } else if (entry.action === 'relation' && isProposal(ctx, entry) && ready(ctx, intent)) {
      const built = proposal(ctx, fid, entry);
      if (built) alliances.push(built);
    }
  }
  return { invasions, alliances };
}
