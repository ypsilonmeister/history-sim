import { collectiveActive } from './collectiveDiplomacy.ts';
/** 死亡・継承・断絶・支配の移転。transferControl → afterConquest → distributeFaction の相互再帰をここに閉じる。 */
import * as lineage from './lineage.ts';
import type { Context } from './context.ts';
import type { Incident, State, StateDiff, Relation } from './types.ts';
import { req, sortedKeys, compareStr, compareTuple, safeInt, pyJson } from './pycompat.ts';
import { reconcileAbdication, reconcileInfiltrations } from './reconcile.ts';
import { activeCampaigns, effectiveAuthority, isActiveInfiltrationAgent, isStub, NON_AGENT_ROLES } from './state.ts';
import { abortCampaign, abortFriendlySiege, clearOccupation, disperse, closeCampaign, conquestGarrisonCap, returnTroopsToOrigins } from './forces.ts';
import { clearNominal, nominal } from './authority.ts';
import { acceptPatron } from './relations.ts';

/** 死亡を記録する。後始末は resolveDeathsAndSuccession が行う。 */
export function killPerson(ctx: Context, pid: string, cause: string | null, reason: string): Incident {
  const record = ctx.emit('person_died', {
    roles: { person: pid, faction: req(req(ctx.state.persons, pid), 'faction') },
    causalLinks: [cause],
    outcome: { reason },
  });
  ctx.invasionProbe?.({ kind: 'death', record }, ctx.state);
  ctx.set(record.state_diffs, 'persons', pid, 'alive', false);
  ctx.set(record.state_diffs, 'persons', pid, 'died_month', ctx.month_index);
  ctx.set(record.state_diffs, 'persons', pid, 'death_incident_id', record.incident_id);
  const fid = ctx.state.persons[pid].faction;
  if (fid !== null) reconcileAbdication(ctx, fid, record.state_diffs);
  ctx.pending_deaths.push([pid, record.incident_id, record]);
  return record;
}

/**
 * read: persons, factions, regions, campaigns, lineage, births, relations
 * write: factions.{head,status,exists,treasury_supply,regency_incident_id,
 * extinct_month,extinct_incident_id}, persons.{role,faction,active_campaign_id}, lineage.memberships,
 * regions.{controller,occupier,occupying_campaign_id,occupation_months,garrison,
 * mobilizable_troops,supply_stock}, campaigns.{phase,troops_active,supply_carried},
 * relations
 */
export function resolveDeathsAndSuccession(ctx: Context): void {
  const state = ctx.state;
  const deaths = ctx.pending_deaths;
  ctx.pending_deaths = [];
  if (!deaths.length) return;

  for (const [pid, , deathRecord] of deaths) {
    const isHead = Object.values(state.factions).some((f) => f.head === pid);
    ctx.set(deathRecord.state_diffs, 'persons', pid, 'role', isHead ? 'former_head' : 'deceased');
  }

  // 継承より先に、死者が指揮する作戦をすべて止める（作戦ID順で入力順に依らない）
  const deadMap = new Map<string | null, string>(deaths.map(([pid, deathId]) => [pid, deathId]));
  for (const [cid, c] of activeCampaigns(state)) {
    if (deadMap.has(c.commander)) abortCampaign(ctx, cid, deadMap.get(c.commander)!);
  }
  for (const [pid, , deathRecord] of deaths) {
    ctx.set(deathRecord.state_diffs, 'persons', pid, 'active_campaign_id', null);
  }

  const targets = new Map<string, Target>();
  for (const fid of sortedKeys(state.factions)) {
    const f = state.factions[fid];
    const authority = f.de_facto_leader;
    const causeId = authority == null ? undefined : deadMap.get(authority);
    if (causeId !== undefined) {
      const head = f.head;
      if (f.exists && f.status === 'active' && head !== null && state.persons[head].alive) {
        recordAuthorityTransfer(ctx, fid, authority!, head, causeId);
      } else {
        const death = deaths.find(([pid]) => pid === authority)![2];
        ctx.set(death.state_diffs, 'factions', fid, 'de_facto_leader', null);
      }
    }
    if (f.exists && deadMap.has(f.head)) targets.set(fid, { mode: 'head_died', causeId: deadMap.get(f.head)! });
  }
  if (targets.size) resolveFactions(ctx, targets);
  reconcileInfiltrations(ctx);
}

export function recordAuthorityTransfer(ctx: Context, fid: string, predecessor: string, successor: string,
  causeId: string): void {
  const transfer = ctx.emit('authority_transferred', {
    roles: { faction: fid, predecessor, successor }, causalLinks: [causeId],
  });
  ctx.set(transfer.state_diffs, 'factions', fid, 'de_facto_leader', null);
  ctx.set(transfer.state_diffs, 'factions', fid, 'authority_transferred_month', ctx.month_index);
  ctx.set(transfer.state_diffs, 'factions', fid, 'authority_transfer_incident_id', transfer.incident_id);
}

/**
 * 未成年の当主 head の後見になれる、同じ勢力の最も近い父方の親族。いなければ undefined。
 * 直系尊属を近い順に探し、いなければ父の子（兄）、祖父の子（叔父）の順に、年長（生年不明は後）、ID の順で選ぶ。
 */
function nearestGuardian(state: State, fid: string, head: string): string | undefined {
  const parentage = state.lineage?.parentage ?? {};
  const fit = (pid: string) => {
    const p = state.persons[pid];
    return p?.alive && !p.minor && p.faction === fid && !NON_AGENT_ROLES.includes(p.role) && !isActiveInfiltrationAgent(state, pid);
  };
  const born = (pid: string) => state.persons[pid].birth_month ?? Number.MAX_SAFE_INTEGER;
  const line: string[] = [];
  // 血縁に循環が無いことは validateInvariants が確かめている
  for (let pid = parentage[head]?.father; pid != null; pid = parentage[pid]?.father) line.push(pid);
  return line.find(fit) ?? line.flatMap((father) => sortedKeys(parentage)
    .filter((pid) => parentage[pid].father === father && fit(pid)).sort((a, b) => born(a) - born(b)))[0];
}

/**
 * 当主が未成年で実権者もいない家では、父方の直系尊属か、兄・叔父などの傍系が後見として実権を持つ（Issue #384）。
 * 当主が成人するか替わったら実権を返し、後見は就く前の役に戻る。
 * 生年の記録がない当主は、未成年と記録されていても成人する月が決まらないので対象にしない。
 * 死亡と継承の後に呼ぶので、当主は生きている。
 * read: persons, lineage, infiltrations / write: factions.{guardian,de_facto_leader}, persons.role
 */
export function resolveGuardians(ctx: Context): void {
  const { state } = ctx;
  for (const fid of sortedKeys(state.factions)) {
    const f = state.factions[fid];
    const { head, guardian } = f;
    const child = head !== null && !isStub(state, fid) ? state.persons[head] : null;
    const ward = child?.minor && child.birth_month != null ? head : null;
    const handOver = (predecessor: string, successor: string | null, leader: string | null, person: string, role: string,
      outcome?: Record<string, unknown>) => {
      const { state_diffs: diffs } = ctx.emit('authority_transferred', {
        roles: { faction: fid, predecessor, successor }, outcome, causalLinks: [f.head_change_incident_id],
      });
      ctx.set(diffs, 'factions', fid, 'de_facto_leader', leader);
      ctx.set(diffs, 'persons', person, 'role', role);
    };
    if (guardian) {
      const { person, role } = guardian;
      const holds = f.de_facto_leader === person;
      if (holds && ward === guardian.ward) continue;
      ctx.set(null, 'factions', fid, 'guardian', null);
      // 後見が死ぬか家を出るか当主になったときは、実権は既に外れている
      if (holds) handOver(person, head, null, person, role);
    }
    const person = ward && f.de_facto_leader == null && nearestGuardian(state, fid, ward);
    if (!person) continue;
    ctx.set(null, 'factions', fid, 'guardian', { person, role: state.persons[person].role, ward });
    handOver(ward, person, person, person, 'de_facto_leader', { reason: 'guardian' });
  }
}

export interface Target {
  mode: 'head_died' | 'regency_reeval';
  causeId: string | null;
}

interface Plan {
  action: 'succeed' | 'regency_unknown' | 'regency_pending_birth' | 'stay_regency' | 'extinct';
  successor: string | null;
  candidates: lineage.HeirCandidate[];
  pending: string[] | null;
  /** 一覧の後継ぎも前当主もなく、一門から選んだときの候補（先頭が後継）。 */
  kin?: lineage.KinCandidate[];
}

function incOrder(incId: unknown): [number, number] | null {
  if (typeof incId !== 'string') return null;
  const parts = incId.split('-');
  const isInt = (s: string | undefined): s is string => s !== undefined && /^\d+$/.test(s);
  return isInt(parts[1]) && isInt(parts[2]) ? [Number(parts[1]), Number(parts[2])] : null;
}

/** 家督履歴を更新し、指導者交代を伴うときは自立・忠誠判定向けの履歴にも記録する。 */
export function markHeadChange(ctx: Context, diffs: StateDiff[], fid: string, incidentId: string, leadershipChanged = true): void {
  if (ctx.state.factions[fid].de_facto_leader != null && effectiveAuthority(ctx.state, fid) === null) {
    ctx.set(diffs, 'factions', fid, 'de_facto_leader', null);
  }
  ctx.set(diffs, 'factions', fid, 'head_changed_month', ctx.month_index);
  ctx.set(diffs, 'factions', fid, 'head_change_incident_id', incidentId);
  if (leadershipChanged) {
    ctx.set(diffs, 'factions', fid, 'leadership_head_changed_month', ctx.month_index);
    ctx.set(diffs, 'factions', fid, 'leadership_head_change_incident_id', incidentId);
  }
  ctx.set(diffs, 'factions', fid, 'abdication_progress', null);
  ctx.set(diffs, 'factions', fid, 'retainer_burden_progress', null);
  ctx.set(diffs, 'factions', fid, 'favored_heir', null);
}

/** 当主不在の家で、最後に死んだ当主。同月なら死亡記録の連番で比べ、同順位は ID 順。 */
export function lastHead(state: State, fid: string): string | null {
  let last: string | null = null;
  let latest: [number, number] | null = null;
  for (const pid of sortedKeys(state.persons)) {
    const p = state.persons[pid];
    if (p.alive || p.faction !== fid || p.role !== 'former_head') continue;
    const death = incOrder(p.death_incident_id);
    const order: [number, number] = [p.died_month ?? 0, death && death[0] === p.died_month ? death[1] : -1];
    if (latest === null || compareTuple(order, latest) > 0) {
      latest = order;
      last = pid;
    }
  }
  return last;
}

/** 対象勢力を 4 段階（判定 → 継承・摂政 → 断絶1段 → 断絶2段）で一括処理する。 */
export function resolveFactions(ctx: Context, targets: Map<string, Target>, bornThisMonth?: Map<string, string>): void {
  const state = ctx.state;
  const fids = [...targets.keys()].sort(compareStr);

  // 1. 判定（状態を変えない）
  const plans = new Map<string, Plan>();
  for (const fid of fids) {
    const f = state.factions[fid];
    const { mode } = targets.get(fid)!;
    if (mode === 'regency_reeval' && collectiveActive(f)) {
      plans.set(fid, { action: 'stay_regency', successor: null, candidates: [], pending: null });
      continue;
    }
    const [heir, candidates] = lineage.evaluateHeirs(state, fid, ctx.month_index);
    const successor = heir ?? (mode === 'head_died' ? effectiveAuthority(state, fid) : null);
    if (successor !== null) {
      plans.set(fid, { action: 'succeed', successor, candidates, pending: null });
      continue;
    }
    const pending = lineage.pregnantHeirs(state, fid, ctx.month_index, ctx.config.GESTATION_MONTHS);
    if (!pending.length) {
      const kin = lineage.kinHeirs(state, fid, f.head ?? lastHead(state, fid), ctx.month_index);
      if (kin.length) {
        plans.set(fid, { action: 'succeed', successor: kin[0].person, candidates, pending: null, kin });
        continue;
      }
    }
    const hs = req(f, 'heir_status');
    if (hs === 'partial' || hs === 'unknown') {
      const action = mode === 'head_died' ? 'regency_unknown' : 'stay_regency';
      plans.set(fid, { action, successor: null, candidates, pending: null });
    } else {
      if (pending.length) {
        const action = mode === 'head_died' ? 'regency_pending_birth' : 'stay_regency';
        plans.set(fid, { action, successor: null, candidates, pending });
      } else {
        plans.set(fid, { action: 'extinct', successor: null, candidates, pending: null });
      }
    }
  }

  // 2. 継承と摂政を fid 順に反映
  const extinctFids: string[] = [];
  for (const fid of fids) {
    const { action, successor, candidates, pending, kin } = plans.get(fid)!;
    const f = state.factions[fid];
    const { mode, causeId } = targets.get(fid)!;

    if (action === 'succeed') {
      let roles: Incident['roles'];
      let links: (string | null)[];
      if (mode === 'head_died') {
        roles = { faction: fid, predecessor: f.head, successor };
        links = [causeId];
      } else {
        roles = { faction: fid, predecessor: null, successor };
        links = [];
        if (bornThisMonth?.has(successor!)) links.push(bornThisMonth.get(successor!)!);
        if (f.regency_incident_id) links.push(f.regency_incident_id);
      }
      const record = ctx.emit('succession', { roles, causalLinks: links, outcome: kin ? { candidates, kin } : { candidates } });
      const diffs = record.state_diffs;
      if (kin?.[0].tier === 4) lineage.adoptInto(ctx, diffs, successor!, fid);
      ctx.set(diffs, 'factions', fid, 'head', successor);
      ctx.set(diffs, 'factions', fid, 'status', 'active');
      ctx.set(diffs, 'factions', fid, 'regency_incident_id', null);
      ctx.set(diffs, 'persons', successor!, 'role', 'head');
      markHeadChange(ctx, diffs, fid, record.incident_id);
    } else if (action === 'regency_unknown' || action === 'regency_pending_birth') {
      const unknown = action === 'regency_unknown';
      const record = ctx.emit(unknown ? 'succession_unknown' : 'succession_pending_birth', {
        roles: { faction: fid, predecessor: f.head },
        causalLinks: [causeId],
        outcome: unknown ? { reason: 'heirs_unknown', candidates } : { pending, candidates },
      });
      const diffs = record.state_diffs;
      ctx.set(diffs, 'factions', fid, 'head', null);
      ctx.set(diffs, 'factions', fid, 'status', 'regency');
      ctx.set(diffs, 'factions', fid, 'regency_incident_id', record.incident_id);
      // 摂政が続く間の再判定（stay_regency）は交代に数えない
      markHeadChange(ctx, diffs, fid, record.incident_id);
    } else if (action === 'extinct') {
      extinctFids.push(fid);
    }
  }

  if (!extinctFids.length) {
    reconcileInfiltrations(ctx);
    return;
  }

  // 3. 断絶の第 1 段: exists=false、作戦中止、占領解除
  const extinctRecords = new Map<string, Incident>();
  for (const fid of extinctFids) {
    const f = state.factions[fid];
    const { mode, causeId } = targets.get(fid)!;
    let roles: Incident['roles'];
    let links: (string | null)[];
    if (mode === 'head_died') {
      roles = { faction: fid, predecessor: f.head };
      links = [causeId];
    } else {
      roles = { faction: fid, predecessor: null };
      const regencyId = f.regency_incident_id;
      const regencyOrd = regencyId ? incOrder(regencyId) : null;
      links = regencyId ? [regencyId] : [];
      const births = state.births ?? {};
      for (const bid of sortedKeys(births)) {
        const b = births[bid];
        const cid = b.cancel_incident_id;
        if (req(b, 'status') === 'cancelled' && b.heir_to === fid && cid) {
          const cidOrd = incOrder(cid);
          if (regencyOrd === null || cidOrd === null || compareTuple(cidOrd, regencyOrd) >= 0) {
            if (!links.includes(cid)) links.push(cid);
          }
        }
      }
    }

    const record = ctx.emit('faction_extinct', { roles, causalLinks: links });
    extinctRecords.set(fid, record);
    clearNominal(ctx, record.state_diffs, fid);
    retireFaction(ctx, fid, record, causeId);
  }

  // 4. 断絶の第 2 段: 吸収先決定、地域・物資・人物・relations の処分
  for (const fid of extinctFids) {
    const f = state.factions[fid];
    const record = extinctRecords.get(fid)!;
    const { candidates } = plans.get(fid)!;
    const transferCause = targets.get(fid)!.causeId || record.incident_id;

    let absorbedBy: string | null = null;
    for (const cand of f.absorbers ?? []) {
      if (cand !== fid && Object.hasOwn(state.factions, cand) && state.factions[cand].exists) {
        absorbedBy = cand;
        break;
      }
    }

    distributeFaction(ctx, fid, record, absorbedBy, transferCause, candidates);
  }
  reconcileInfiltrations(ctx);
}

export function retireFaction(ctx: Context, fid: string, record: Incident, causeId: string | null): void {
  const { state } = ctx;
  const f = state.factions[fid];
  const diffs = record.state_diffs;
  ctx.set(diffs, 'factions', fid, 'exists', false);
  if (f.de_facto_leader != null) ctx.set(diffs, 'factions', fid, 'de_facto_leader', null);
  if (f.collective_diplomacy?.active) ctx.set(diffs, 'factions', fid, 'collective_diplomacy', { ...f.collective_diplomacy, active: false });
  ctx.set(diffs, 'factions', fid, 'status', 'extinct');
  ctx.set(diffs, 'factions', fid, 'head', null);
  ctx.set(diffs, 'factions', fid, 'abdication_progress', null);
  ctx.set(diffs, 'factions', fid, 'retainer_burden_progress', null);
  ctx.set(diffs, 'factions', fid, 'extinct_month', ctx.month_index);
  ctx.set(diffs, 'factions', fid, 'extinct_incident_id', record.incident_id);
  ctx.set(diffs, 'factions', fid, 'regency_incident_id', null);
  ctx.set(diffs, 'factions', fid, 'favored_heir', null);
  if (f.landless) ctx.set(diffs, 'factions', fid, 'landless', null);

  const abortCause = causeId || record.incident_id;
  for (const [cid, c] of activeCampaigns(state)) {
    if (c.attacker === fid) abortCampaign(ctx, cid, abortCause);
  }
  for (const rid of sortedKeys(state.regions)) {
    if (state.regions[rid].occupier === fid) clearOccupation(ctx, diffs, rid);
  }
}

export function distributeFaction(ctx: Context, fid: string, record: Incident, absorbedBy: string | null,
  transferCause: string, candidates: unknown): void {
  const { state } = ctx;
  const f = state.factions[fid];
  const diffs = record.state_diffs;
  const regionsOutcome: Record<string, { disposition: string; controller: string | null }> = {};
  for (const rid of sortedKeys(state.regions)) {
    const r = state.regions[rid];
    if (r.controller !== fid) continue;
    if (r.occupier !== null) {
      const newOwner = r.occupier;
      // 断絶処理の途中なので、浸透の整合は末尾でまとめて取る
      transferControl(ctx, r.occupying_campaign_id!, transferCause, false);
      regionsOutcome[rid] = { disposition: 'occupied', controller: newOwner };
    } else if (absorbedBy !== null) {
      ctx.set(diffs, 'regions', rid, 'controller', absorbedBy);
      abortFriendlySiege(ctx, rid, absorbedBy, transferCause);
      regionsOutcome[rid] = { disposition: 'absorbed', controller: absorbedBy };
    } else {
      disperse(diffs, 'regions', rid, 'garrison', r.garrison);
      disperse(diffs, 'regions', rid, 'mobilizable', r.mobilizable_troops);
      ctx.set(diffs, 'regions', rid, 'controller', null);
      ctx.set(diffs, 'regions', rid, 'garrison', 0);
      ctx.set(diffs, 'regions', rid, 'mobilizable_troops', 0);
      regionsOutcome[rid] = { disposition: 'fragmented', controller: null };
    }
  }

  if (absorbedBy !== null) {
    const treasury = f.treasury_supply;
    if (treasury > 0) {
      ctx.set(diffs, 'factions', absorbedBy, 'treasury_supply',
        safeInt(state.factions[absorbedBy].treasury_supply + treasury));
      ctx.set(diffs, 'factions', fid, 'treasury_supply', 0);
    }
  }

  for (const pid of sortedKeys(state.persons)) {
    const p = state.persons[pid];
    if (p.alive && p.faction === fid) {
      ctx.set(diffs, 'persons', pid, 'faction', absorbedBy);
      ctx.set(diffs, 'persons', pid, 'role', 'retainer');
      ctx.set(diffs, 'persons', pid, 'active_campaign_id', null);
      if (absorbedBy !== null && p.subverted_by === absorbedBy) {
        ctx.set(diffs, 'persons', pid, 'subverted_by', null);
      }
    }
  }

  if (absorbedBy !== null) reconcileAbdication(ctx, absorbedBy, diffs);

  const removed: Relation[] = [];
  const kept: Relation[] = [];
  for (const rel of req(state, 'relations')) {
    if (req(rel, 'between').includes(fid)) removed.push({ ...rel, between: [...rel.between].sort(compareStr) });
    else kept.push(rel);
  }
  if (removed.length) {
    const key = (rel: Relation) => pyJson(rel, { compact: true, ensureAscii: false });
    removed.sort((a, b) => compareStr(key(a), key(b)));
    state.relations = kept;
    for (const rel of removed) diffs.push({ path: 'relations', before: rel, after: null });
  }

  record.outcome = {
    disposition: absorbedBy !== null ? 'absorbed' : 'fragmented',
    absorbed_by: absorbedBy,
    regions: regionsOutcome,
    candidates,
  };
  for (const pid of sortedKeys(state.persons)) {
    if (state.persons[pid].subverted_by === fid) ctx.set(diffs, 'persons', pid, 'subverted_by', null);
  }
  // 断絶した勢力の従属関係は、どちら側でも解く
  ctx.set(diffs, 'factions', fid, 'overlord', null);
  for (const other of sortedKeys(state.factions)) {
    if (state.factions[other].overlord === fid) ctx.set(diffs, 'factions', other, 'overlord', null);
  }
}

/** 占領軍を守備隊にして支配を確定する。旧支配者の兵は離散し、現地の物資は残る。 */
export function transferControl(ctx: Context, cid: string, cause: string | null | undefined, reconcile = true): void {
  const state = ctx.state;
  const c = req(state.campaigns, cid);
  const rid = req(c, 'target');
  const r = req(state.regions, rid);
  const record = ctx.emit('control_changed', {
    campaignId: cid,
    regionId: rid,
    roles: { attacker: c.attacker, defender: r.controller, attacker_commander: c.commander },
    causalLinks: [cause],
    preStateRef: { controller: r.controller, occupier: r.occupier },
    outcome: { controller: c.attacker },
  });
  const diffs = record.state_diffs;
  acceptPatron(ctx, diffs, c.attacker, r.controller, rid, record.incident_id);
  disperse(diffs, 'regions', rid, 'garrison', r.garrison);
  disperse(diffs, 'regions', rid, 'mobilizable', r.mobilizable_troops);
  ctx.set(diffs, 'regions', rid, 'mobilizable_troops', 0);
  ctx.takeControl(diffs, rid, c.attacker);
  // 攻囲中に付いた家臣は、拠点を新しい主の下で保つ（#280）
  const kept = (c.siege_turned ?? []).filter((pid) => state.persons[pid].alive
    && state.persons[pid].faction === c.attacker && state.factions[c.attacker].head !== pid);
  if (kept.length) ctx.set(diffs, 'regions', rid, 'resource_bases', kept.sort(compareStr));
  clearOccupation(ctx, diffs, rid);
  let garrison = c.troops_active;
  if (ctx.config.CONQUEST_RETURN_EXCESS === 1) {
    const cap = conquestGarrisonCap(state, ctx.config, rid);
    const excess = safeInt(c.troops_active - cap);
    if (excess > 0 && returnTroopsToOrigins(ctx, diffs, cid, excess, 0, [rid])) {
      garrison = cap;
    }
  }
  ctx.set(diffs, 'regions', rid, 'garrison', garrison);
  ctx.set(diffs, 'regions', rid, 'supply_stock', safeInt(r.supply_stock + c.supply_carried));
  closeCampaign(ctx, diffs, cid, 'completed');
  if (reconcile) afterConquest(ctx, record);
  if (reconcile) reconcileInfiltrations(ctx, record.incident_id);
}

export function afterConquest(ctx: Context, change: Incident) {
  const { state: s } = ctx;
  const { attacker: a, defender: h } = change.roles;
  if (typeof a !== 'string' || typeof h !== 'string' || Object.values(s.regions).some((r) => r.controller === h))
    return;
  const { kind } = nominal(s, ctx.config, ctx.month_index, a, h);
  if (!kind) return;
  const head = s.factions[h].head;
  const record = ctx.emit(kind, {
    roles: { attacker: a, defender: h, head },
    causalLinks: [change.incident_id],
    regionId: change.region_id,
  });
  if (kind === 'house_usurped') return;
  clearNominal(ctx, record.state_diffs, h, a);
  retireFaction(ctx, h, record, change.incident_id);
  if (head) {
    ctx.set(record.state_diffs, 'persons', head, 'faction', null);
    ctx.set(record.state_diffs, 'persons', head, 'role', 'retainer');
  }
  distributeFaction(ctx, h, record, a, change.incident_id, []);
}
