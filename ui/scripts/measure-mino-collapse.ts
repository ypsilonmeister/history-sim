/** Issue #63 の採否計測。月次の基準走行と仮判定を JSON Lines で出力する。 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import world from '../../data/national/world_1560.json';
import { IncidentEngine, monthIndex, type State } from '../src/engine/incident/index';
import { RULE_VERSION } from '../src/engine/incident/rng';
import { isCloseKin, isRetainer, isSlighted, advanceLoyalty } from '../src/engine/incident/loyalty';
import * as context from '../src/engine/incident/context';
import * as relations from '../src/engine/incident/relations';
import * as succession from '../src/engine/incident/succession';
import * as processes from '../src/engine/incident/processes';
import * as repertoire from '../src/engine/incident/repertoire';
import { compareStr, compareTuple } from '../src/engine/incident/pycompat';
import { PurposeRNG } from '../src/engine/incident/rng';
import { effectiveAuthority, factionTotalTroops, invasionDecisionMaker, isAutonomousLord, isStub,
  latestLeadershipChange, loyaltyOf } from '../src/engine/incident/state';
import type { DefectionIntent, Person } from '../src/engine/incident/types';

const FACTIONS = ['saito', 'takeda', 'uesugi', 'hojo', 'oda'];
const WINDOW = 12;
const DECAY_POINTS = 10;
const clamp = (n: number, max: number) => Math.min(max, Math.max(0, n));
const ability = (p: Person) => p.stats.leadership + p.stats.politics;
const weight = (p: Person) => 1 + ability(p) / 200;
// 引力を 400 倍した整数。同値比較でも丸め差を生まない。
const pull = (p: Person) => 2 * p.stats.ambition + ability(p);
// 同じ初期データ・実行順の比較なので、JSON のキー順も含めて照合する。
const stateHash = (state: State) => createHash('sha256').update(JSON.stringify(state)).digest('hex');
const singleRole = (role: unknown) => typeof role === 'string' ? role : null;

function recipients(state: State, origin: string, owned: string[]) {
  const head = state.factions[origin].head;
  return Object.keys(state.factions).sort(compareStr).filter((fid) => fid !== origin).map((fid) => {
    const f = state.factions[fid];
    const p = f.head ? state.persons[f.head] : null;
    const active = f.exists && f.status === 'active' && !!p?.alive && !isStub(state, fid);
    const war = relations.relationKind(state, origin, fid) === 'war';
    const adjacent = [...new Set(owned.flatMap((rid) => state.regions[rid].neighbors))]
      .filter((rid) => state.regions[rid].controller === fid);
    const available = adjacent.filter((rid) => state.regions[rid].occupier === null);
    const troops = available.reduce((sum, rid) => sum + state.regions[rid].mobilizable_troops, 0);
    const advantage = p && head ? pull(p) - pull(state.persons[head]) : null;
    return { fid, active, war, adjacent, available, troops, advantage,
      eligible: active && war && available.length > 0 && advantage !== null && advantage > 0 };
  }).sort((a, b) => compareTuple([-(a.advantage ?? 0), -a.troops, a.fid],
    [-(b.advantage ?? 0), -b.troops, b.fid]));
}

function members(state: State, fid: string, unknownAdult = true) {
  return Object.entries(state.persons).filter(([, p]) => p.faction === fid && p.alive && !p.minor
    && (unknownAdult || p.birth_month != null));
}

function influence(state: State, fid: string, unknownAdult = true) {
  const adults = members(state, fid, unknownAdult);
  const total = adults.reduce((sum, [, p]) => sum + weight(p), 0);
  const lords = adults.filter(([id]) => isAutonomousLord(state, id))
    .map(([id, p]) => ({ id, weight: weight(p), share: weight(p) / total }));
  return { total, adults: adults.length, lords, equalWeight: adults.length ? lords.length / adults.length : null,
    weighted: total ? lords.reduce((sum, l) => sum + l.share, 0) : null };
}

interface Loss {
  person: string;
  month: number;
  weight: number;
  denominator: number;
  incident: string;
}

function addLoss(window: Loss[], loss: Loss) {
  if (!window.some((entry) => entry.person === loss.person)) window.push(loss);
}

function defensePower(base: number, share: number): number {
  return Math.max(1, Math.floor(base * (1 - share)));
}

function checkControls(state: State): void {
  const copy = structuredClone(state);
  const pick = () => recipients(copy, 'saito', ['mino']).find((candidate) => candidate.eligible)?.fid;
  assert.equal(pick(), 'oda');
  copy.regions.owari.occupier = 'saito';
  assert.equal(pick(), undefined);
  copy.regions.owari.occupier = null;
  copy.relations.push({ between: ['saito', 'takeda'], kind: 'war' });
  assert.equal(pick(), 'takeda');
  copy.persons[copy.factions.takeda.head!].stats = { ...copy.persons[copy.factions.oda.head!].stats };
  copy.regions.shinano_south.mobilizable_troops = copy.regions.owari.mobilizable_troops;
  assert.equal(pick(), 'oda');
  copy.regions.shinano_south.mobilizable_troops++;
  assert.equal(pick(), 'takeda');
  const window: Loss[] = [];
  const loss = { person: 'lord', month: 1, weight: 2, denominator: 4, incident: 'trial' };
  addLoss(window, loss);
  addLoss(window, { ...loss, month: 2 });
  assert.equal(window.length, 1);
  assert.equal(defensePower(200, 0), 200);
  assert.equal(defensePower(200, 0.1), 180);
  assert.equal(defensePower(200, 0.5), 100);
}

function measure(state: State, amplitude: number, worldSeed: number, emit: (row: object) => void) {
  const engine = new IncidentEngine(state, { amplitude, worldSeed });
  const { config: cfg } = engine;
  const [startYear, startMonth] = state.period.start as [number, number];
  const [endYear, endMonth] = state.period.end as [number, number];
  const first = monthIndex(startYear, startMonth);
  const last = monthIndex(endYear, endMonth);
  const loyalty = new Map<string, { faction: string; value: number; baseline: number }>();
  const departed = new Set<string>();
  const losses = new Map<string, Loss[]>();
  const totals = Object.fromEntries(FACTIONS.map((fid) => [fid, {
    months: 0, emptyRosterMonths: 0, unattributedMonths: 0, minorGate: 0,
    launches: 0, restrainedAmbition: 0, restrainedMargin: 0, capableLaunches: 0,
    proposed: 0, switched: 0, withoutRecipient: 0, noDecayEligible: 0,
    pressure: 0, battleFlips: 0, consolidatedAfterLoss: 0, actualSwitches: 0,
  }]));
  let preSuccessionOwari = 0, postSuccessionOwari = 0, pre1567Mino = 0, target1567 = 0;
  const occupationCauses = new Map<string, { attacker: string; defender: string; region: string; causes: Loss[] }>();
  const hashes: string[] = [];

  for (let month = first; month <= last; month++) {
    for (const [key, window] of losses) {
      const live = window.filter((loss) => month - loss.month < WINDOW);
      if (live.length) losses.set(key, live);
      else losses.delete(key);
    }
    // stepMonth の判断直前までをコピーで再現。基準走行の乱数カウンタは共有しない。
    const rng = () => new PurposeRNG(worldSeed, { ...engine.rngCounters });
    const ctx = new context.Context(structuredClone(engine.state), cfg, rng(), amplitude, [],
      engine.ctx.next_incident_seq);
    ctx.month_index = month;
    processes.expireDefenseObservations(ctx);
    relations.expireWarGrievances(ctx);
    processes.advanceEconomyAndSupply(ctx);
    repertoire.advanceInfiltrationUpkeep(ctx);
    advanceLoyalty(ctx);
    const snapshot = ctx.state;
    const [baseline, decisions] = processes.evaluateDecisions(snapshot, cfg, rng(), amplitude, month);
    const alternatives = (margin: boolean, assumeAdult: boolean) =>
      processes.evaluateDecisions(snapshot, cfg, rng(), amplitude, month, (candidate) => {
        const fid = candidate.attacker;
        const p = snapshot.persons[invasionDecisionMaker(snapshot, fid)!];
        const q = effectiveAuthority(snapshot, fid) ? 1
          : p.birth_month == null && !assumeAdult ? 0 : clamp(ability(p), 100) / 100;
        const otherLeaderTerms = p.stats.leadership * cfg.LEADER_WEIGHT_LEADERSHIP
          + (cfg.INVASION_LEADER_INTELLECT && !cfg.INVASION_INTELLECT_NOISE
            ? p.stats.intellect * cfg.LEADER_WEIGHT_INTELLECT : 0);
        const weightedAmbition = p.stats.ambition * cfg.LEADER_WEIGHT_AMBITION;
        const ambitionLoss = Math.floor((otherLeaderTerms + weightedAmbition) / 100)
          - Math.floor((otherLeaderTerms + q * weightedAmbition) / 100);
        const adjusted = candidate.score - ambitionLoss;
        return -ambitionLoss - (margin ? Math.ceil((1 - q) *
          Math.max(0, adjusted - cfg.INVASION_THRESHOLD + 1)) : 0);
      })[1];
    const ambition = alternatives(false, true);
    const margin = alternatives(true, true);
    const unknownMinor = alternatives(true, false);
    const proposalRows = new Map<string, { fid: string; pid: string; target: string; region: string | null;
      weight: number; loyalty: number }>();
    const plans: DefectionIntent[] = [];

    for (const fid of FACTIONS) {
      const f = snapshot.factions[fid];
      const t = totals[fid];
      const owned = Object.keys(snapshot.regions).filter((rid) => snapshot.regions[rid].controller === fid);
      const ranked = recipients(snapshot, fid, owned);
      const recipient = ranked.find((r) => r.eligible);
      const { month: changed } = latestLeadershipChange(f);
      const head = f.head ? snapshot.persons[f.head] : null;
      const roster = influence(snapshot, fid);
      t.months++;
      if (!roster.lords.length) t.emptyRosterMonths++;
      if (owned.length !== 1) t.unattributedMonths++;
      const retainers = members(snapshot, fid).filter(([pid]) => isRetainer(snapshot, pid))
        .map(([pid, p]) => {
          const before = loyaltyOf(p);
          const prior = loyalty.get(pid);
          const gap = Math.max(0, (4 * p.stats.ambition - pull(head!)) / 400);
          const decay = DECAY_POINTS * gap;
          const value = clamp((prior?.faction === fid ? prior.value + before - prior.baseline : before) - decay, 100);
          loyalty.set(pid, { faction: fid, value, baseline: before });
          const autonomous = isAutonomousLord(snapshot, pid);
          const available = autonomous && !departed.has(pid);
          const threshold = cfg.DEFECTION_LOYALTY_THRESHOLD;
          if (available && value <= threshold) {
            if (before <= threshold && recipient) t.noDecayEligible++;
            if (recipient) {
              plans.push({ kind: 'defection', person_id: pid, origin_faction_id: fid,
                mode: 'switch_faction', target_faction_id: recipient.fid,
                priority_score: (threshold - Math.floor(value)) * 2 + p.stats.ambition });
              t.proposed++;
              proposalRows.set(pid, { fid, pid, target: recipient.fid, region: owned.length === 1 ? owned[0] : null,
                weight: weight(p), loyalty: Math.floor(value) });
            } else t.withoutRecipient++;
          }
          return { pid, autonomous, before, shadow: value, gap, decay, toThreshold: value - threshold,
            gradient: {
              kinship: isCloseKin(snapshot, pid, f.head!, month),
              slighted: isSlighted(snapshot, fid, pid),
              unsettled: changed !== null && month - changed <= cfg.SUCCESSION_UNSETTLED_MONTHS,
            } };
        });
      const decisionMaker = invasionDecisionMaker(snapshot, fid);
      const p = decisionMaker ? snapshot.persons[decisionMaker] : null;
      const totalTroops = factionTotalTroops(snapshot, fid);
      const totalLand = owned.reduce((sum, rid) => sum + snapshot.regions[rid].kokudaka, 0);
      emit({ kind: 'faction', month, fid, head: f.head, authority: effectiveAuthority(snapshot, fid),
        decisionMaker, monthsSinceSuccession: changed === null ? null : month - changed,
        discretion: p?.alive ? (effectiveAuthority(snapshot, fid) ? 1 : p.minor ? 0 : clamp(ability(p), 100) / 100) : null,
        headPull: head ? pull(head) / 400 : null, roster, knownAdults: influence(snapshot, fid, false),
        directControl: {
          troops: { ratio: null, known: 0, total: totalTroops, coverage: totalTroops ? 0 : null },
          land: { ratio: null, known: 0, total: totalLand, coverage: totalLand ? 0 : null },
        },
        owned, ranked, retainers, ambition: ambition.find((i) => i.faction === fid),
        margin: margin.find((i) => i.faction === fid), unknownMinor: unknownMinor.find((i) => i.faction === fid) });
    }

    processes.applyInterventions(ctx, []);
    processes.advanceMortality(ctx);
    succession.resolveDeathsAndSuccession(ctx);
    processes.resolveBirthsAndRegencies(ctx);
    processes.resolveAbdications(ctx);
    // 同月の継承や死亡を反映し、受け皿と対象地域を解決直前に再検査する。
    const shadow = new context.Context(structuredClone(ctx.state), cfg, ctx.rng, amplitude, [], ctx.next_incident_seq);
    shadow.month_index = month;
    const qualified = plans.filter((plan) => {
      const fid = plan.origin_faction_id;
      const row = proposalRows.get(plan.person_id)!;
      const regions = Object.keys(shadow.state.regions).filter((rid) => shadow.state.regions[rid].controller === fid);
      const eligible = shadow.state.persons[plan.person_id].faction === fid
        && isAutonomousLord(shadow.state, plan.person_id)
        && (row.region === null || (regions.length === 1 && regions[0] === row.region))
        && recipients(shadow.state, fid, regions).some((r) => r.fid === row.target && r.eligible);
      if (eligible) shadow.state.persons[plan.person_id].stats.loyalty = row.loyalty;
      else emit({ kind: 'provisional_rejected', month, ...row });
      return eligible;
    });
    const denominators = Object.fromEntries(FACTIONS.map((fid) => [fid, influence(shadow.state, fid).total]));
    repertoire.resolveDefections(shadow, qualified);
    for (const event of shadow.chronicle.filter((i) => i.kind.startsWith('defection_'))) {
      const plan = proposalRows.get(singleRole(event.roles.person) ?? '')!;
      const succeeded = event.kind === 'defection_succeeded';
      emit({ kind: 'provisional_defection', month, ...plan, succeeded, event });
      if (!succeeded) continue;
      totals[plan.fid].switched++;
      departed.add(plan.pid);
      if (plan.region !== null) {
        const key = JSON.stringify([plan.fid, plan.target, plan.region]);
        const window = losses.get(key) ?? [];
        addLoss(window, { person: plan.pid, month, weight: plan.weight,
          denominator: denominators[plan.fid], incident: `provisional:${event.incident_id}` });
        losses.set(key, window);
      }
    }

    engine.ctx.invasionProbe = (event, live) => {
      if (event.kind !== 'battle_power') return;
      const { record, defEff, atkEff } = event;
      const attacker = singleRole(record.roles.attacker);
      const defender = singleRole(record.roles.defender);
      const rid = record.region_id!;
      if (!defender || !attacker || live.regions[rid].controller !== defender || live.regions[rid].occupier !== null
        || !recipients(live, defender, [rid]).some((r) => r.fid === attacker && r.eligible)) return;
      const recent = losses.get(JSON.stringify([defender, attacker, rid]));
      if (!recent?.length) return;
      totals[defender].pressure++;
      const share = clamp(recent.reduce((sum, loss) => sum + loss.weight, 0) / recent[0].denominator, 1);
      const defense = defensePower(defEff, share);
      const threshold = (power: number) => Math.floor(power * cfg.BATTLE_DECISIVE_RATIO_PERCENT / 100);
      const flip = atkEff <= threshold(defEff) && atkEff > threshold(defense);
      if (flip) totals[defender].battleFlips++;
      occupationCauses.set(record.incident_id, { attacker, defender, region: rid, causes: [...recent] });
      emit({ kind: 'provisional_pressure', month, battle: record.incident_id, region: rid, attacker, defender,
        causes: recent, defEff, defense, atkEff, flip, share, margin: atkEff - threshold(defense),
        lowerShareMargin: atkEff - threshold(defensePower(defEff, share / 2)) });
    };

    const offset = engine.chronicle.length;
    engine.stepMonth(month);
    const log = engine.decisionLog.at(-1)!.factions;
    assert.deepEqual(log, decisions, `copied decision phase diverged at ${month}`);
    for (const row of log.filter((i) => FACTIONS.includes(i.faction))) {
      const t = totals[row.faction];
      if (row.reason === 'minor_head') t.minorGate++;
      const choice = baseline.find((i) => 'attacker_id' in i && i.attacker_id === row.faction);
      emit({ kind: 'baseline_decision', month, ...row, choice });
    }

    for (const event of engine.chronicle.slice(offset)) {
      const attacker = singleRole(event.roles.attacker);
      const defender = singleRole(event.roles.defender);
      const faction = singleRole(event.roles.faction);
      if (event.kind === 'defection_succeeded' && faction && totals[faction]) totals[faction].actualSwitches++;
      if (event.kind === 'invasion_launched' && attacker && totals[attacker]) {
        const t = totals[attacker];
        t.launches++;
        if (ambition.find((i) => i.faction === attacker)?.reason !== 'invade') t.restrainedAmbition++;
        if (margin.find((i) => i.faction === attacker)?.reason !== 'invade') t.restrainedMargin++;
        const p = snapshot.persons[invasionDecisionMaker(snapshot, attacker)!];
        if (ability(p) >= 100 && margin.find((i) => i.faction === attacker)?.reason === 'invade') t.capableLaunches++;
        if (attacker === 'saito' && event.region_id === 'owari' && month >= monthIndex(1561, 1)) {
          if (snapshot.factions.saito.head === 'saito-tatsuoki') postSuccessionOwari++;
          else preSuccessionOwari++;
        }
      }
      if (event.kind === 'control_changed') {
        const causes = event.causal_links.flatMap((id) => {
          const pressure = occupationCauses.get(id);
          return pressure?.attacker === attacker && pressure?.defender === defender
            && pressure?.region === event.region_id ? pressure.causes : [];
        });
        const region = event.region_id ? engine.state.regions[event.region_id] : null;
        if (causes.length && defender && totals[defender] && region?.controller === attacker) {
          totals[defender].consolidatedAfterLoss++;
          emit({ kind: 'observed_consolidation_with_provisional_loss', month, event, causes });
        }
        if (event.region_id === 'mino') {
          if (month < monthIndex(1567, 1)) pre1567Mino++;
          if (month >= monthIndex(1567, 1) && month <= monthIndex(1567, 12)
            && attacker === 'oda' && defender === 'saito') target1567++;
        }
      }
      if (['invasion_launched', 'battle', 'control_changed', 'defection_succeeded', 'person_died',
        'succession', 'loyalty_wavered'].includes(event.kind)) emit({ kind: 'observed', month, event });
    }
    hashes.push(stateHash(engine.state));
  }

  const plain = new IncidentEngine(state, { amplitude, worldSeed });
  for (let month = first; month <= last; month++) {
    plain.stepMonth(month);
    if (stateHash(plain.state) !== hashes[month - first]) throw new Error('instrumentation changed baseline');
  }
  emit({ kind: 'run', amplitude, worldSeed, ruleVersion: RULE_VERSION, hashFormat: 'sha256-json', hashes, totals,
    preSuccessionOwari, postSuccessionOwari, pre1567Mino, target1567,
    minoController: engine.state.regions.mino.controller, tatsuokiAlive: engine.state.persons['saito-tatsuoki'].alive });
}

export function main(args: string[]): void {
  if (args[0] === '--check-controls') {
    checkControls(world as unknown as State);
    console.log('recipient, duplicate loss and defense power controls passed');
    return;
  }
  const summary = args.includes('--summary');
  const [ampArg, seedArg] = args.filter((arg) => arg !== '--summary');
  const amplitudes = ampArg === undefined ? [0, 10, 20, 40] : [Number(ampArg)];
  const seeds = seedArg === undefined ? Array.from({ length: 20 }, (_, seed) => seed) : [Number(seedArg)];
  for (const amplitude of amplitudes) {
    for (const seed of seeds) {
      measure(world as unknown as State, amplitude, seed, (row) => {
        if (!summary || ('kind' in row && row.kind === 'run')) console.log(JSON.stringify({ amplitude, seed, ...row }));
      });
    }
  }
}
