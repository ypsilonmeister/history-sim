/** Issue #71 の出兵・資源計測。北条フィクスチャは --world で指定する。 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { isDeepStrictEqual, parseArgs } from 'node:util';
import { IncidentConfig, IncidentEngine, RULE_VERSION, monthIndex, type Incident, type State } from '../src/engine/incident/index.ts';
import type { Context } from '../src/engine/incident/context.ts';
import type { InvasionEvaluation, ResourceProbeEvent } from '../src/engine/incident/probes.ts';
import { effectiveAuthority, heldByStubFront } from '../src/engine/incident/state.ts';
import { invasionHistory, nonScheduled } from '../src/engine/integration/invasions.ts';
import { observeStubFront } from '../src/engine/integration/stubFrontControl.ts';
import { toIndex } from '../src/engine/integration/runner.ts';

import { intList } from './cli-common.ts';

function resources(state: State, rid: string) {
  const r = state.regions[rid];
  const field = Object.values(state.campaigns).filter(c => c.origin === rid
    && ['marching', 'occupying', 'retreating'].includes(c.phase)).reduce((sum, c) => sum + c.troops_active, 0);
  const { controller, occupier, mobilizable_troops, garrison, population, supply_stock, devastation } = r;
  return { controller, occupier, mobilizable_troops, garrison, field, population, supply_stock, devastation,
    totalTroops: mobilizable_troops + garrison + field,
    maintainable: controller === null ? null : state.factions[controller].maintainable_troops };
}
const west = ['mikawa', 'owari', 'mino'];
const away = [...west, 'suruga'];
const acceptedEnd = monthIndex(1562, 12);
const fullEnd = monthIndex(1567, 12);
const comparisonMemory = 24;
const amplitudes = [0, 10, 20, 40];

function collect(engine: IncidentEngine) {
  const candidates: InvasionEvaluation[] = [];
  const selected = new Map<string, InvasionEvaluation>();
  engine.ctx.invasionDecisionProbe = (candidate) => {
    candidates.push(candidate);
    if (candidate.reason === 'selected') {
      selected.set(`${candidate.month}:${candidate.attacker}:${candidate.target}`, candidate);
    }
  };
  const launches = new Map<string, {
    record: Incident; head: string | null; authority: string | null; estimate: InvasionEvaluation | null;
  }>();
  const battles = new Map<string, {
    record: Incident; atkPower: number; defEff: number; atkEff: number;
    unvariedOutcome: string; deployed: number; levyAvailable: number;
    attacker: ReturnType<typeof roles>; defender: ReturnType<typeof roles>;
  }>();
  const launchedAgainst: { record: Incident; defender: string | null }[] = [];
  const deaths: { record: Incident; head: string | null; authority: string | null }[] = [];
  const roles = (state: State, faction: string | null | undefined) => ({
    head: faction ? state.factions[faction].head : null,
    authority: faction ? effectiveAuthority(state, faction) : null,
  });
  const probe: NonNullable<Context['invasionProbe']> = (event, state) => {
    const record = structuredClone(event.record);
    if (event.kind === 'launch') {
      const target = state.regions[record.region_id!];
      launchedAgainst.push({ record, defender: target.occupier ?? target.controller });
      launches.set(record.campaign_id!, {
        record, ...roles(state, record.roles.attacker as string),
        estimate: nonScheduled(record)
          ? selected.get(`${record.month_index}:${record.roles.attacker}:${record.region_id}`) ?? null
          : null,
      });
    } else if (event.kind === 'battle_power') {
      if (!battles.has(record.campaign_id!)) battles.set(record.campaign_id!, {
        record, atkPower: event.atkPower, defEff: event.defEff, atkEff: event.atkEff,
        unvariedOutcome: event.unvariedOutcome, deployed: event.deployed, levyAvailable: event.levyAvailable,
        attacker: roles(state, record.roles.attacker as string), defender: roles(state, record.roles.defender as string | null),
      });
    } else if (record.causal_links.some((id) => engine.chronicle.some((i) => i.incident_id === id && i.kind === 'battle'))) {
      deaths.push({ record, ...roles(state, record.roles.faction as string | null) });
    }
  };
  engine.ctx.invasionProbe = probe;
  return () => {
    const resolved = new Map(engine.chronicle.filter((i) => i.kind === 'battle').map((i) => [i.incident_id, i]));
    const rows = [...launches].map(([campaign, launch]) => {
      const battle = battles.get(campaign);
      return { campaign, launch, battle: battle ? { ...battle, record: resolved.get(battle.record.incident_id)! } : null };
    });
    const headDisadvantage = rows.filter(({ launch, battle }) => nonScheduled(launch.record) && battle
      && launch.head === launch.record.roles.attacker_commander
      && battle.record.roles.attacker_commander === launch.head && battle.atkPower < battle.defEff);
    return {
      outmatched: rows.filter(({ launch, battle }) => nonScheduled(launch.record) && battle
        && battle.atkPower < battle.defEff).length,
      outmatchedDespiteEstimate: rows.filter(({ launch, battle }) => nonScheduled(launch.record) && battle
        && battle.atkPower < battle.defEff && launch.estimate
        && launch.estimate.estimate.attack > launch.estimate.estimate.effVisible).length,
      headLaunches: rows.filter(({ launch }) => launch.head === launch.record.roles.attacker_commander).length,
      firstBattleHeadDeaths: rows.filter(({ launch, battle }) => launch.head === launch.record.roles.attacker_commander
        && battle && deaths.some(({ record }) => record.roles.person === launch.head
          && record.causal_links.includes(battle.record.incident_id))).length,
      headDisadvantage: headDisadvantage.length,
      headDisadvantageDeaths: headDisadvantage.filter(({ launch, battle }) => deaths.some(({ record }) =>
        record.roles.person === launch.head && record.causal_links.includes(battle!.record.incident_id))).length,
      headDeaths: deaths.filter(({ record, head }) => record.roles.person === head).length,
      authorityDeaths: deaths.filter(({ record, authority }) => authority !== null && record.roles.person === authority).length,
      rows, deaths, candidates, launchedAgainst,
    };
  };
}

function outcome(engine: IncidentEngine) {
  return { state: engine.state, chronicle: engine.chronicle, rng: engine.rngCounters, decisions: engine.decisionLog };
}

function run(world: State, seed: number, amplitude: number, config: IncidentConfig, control: boolean,
  measure: boolean, region?: string) {
  const engine = new IncidentEngine(world, { worldSeed: seed, amplitude, config });
  const finishStubFront = observeStubFront(engine);
  const regionIds = region === '*' ? Object.keys(world.regions) : region ? [region] : [];
  const observe = new Set(regionIds);
  const snapshots = regionIds.map(rid => ({ rid, initial: resources(engine.state, rid),
    months: [] as { month: number; resources: ReturnType<typeof resources> }[] }));
  const kawanakajimaMonth = world.factions.uesugi.stub?.schedule
    .find(entry => entry.id === 'uesugi-1561-kawanakajima')?.month_index;
  let kenshinAliveAtKawanakajima: boolean | null = null;
  const boundaries: { month: number; event: ResourceProbeEvent; resources: ReturnType<typeof resources> }[] = [];
  if (region) engine.ctx.resourceProbe = (event, state) => {
    if (observe.has(event.rid)) {
      boundaries.push({ month: engine.ctx.month_index, event, resources: resources(state, event.rid) });
    }
  };
  const finishProbe = measure ? collect(engine) : undefined;
  let suruga: { month: number; controller: string | null } | null = null;
  let held: string[] = [];
  const stubFront: { month: number; targets: string[] }[] = [];
  const unprobed = measure || region || amplitude === 0
    ? new IncidentEngine(world, { worldSeed: seed, amplitude, config }) : undefined;
  for (let month = toIndex(world.period.start); month <= (control ? acceptedEnd : fullEnd); month++) {
    if (month === kawanakajimaMonth) kenshinAliveAtKawanakajima = engine.state.persons['uesugi-kenshin']?.alive ?? null;
    engine.stepMonth(month);
    for (const { rid, months } of snapshots) months.push({ month, resources: resources(engine.state, rid) });
    if (unprobed) {
      unprobed.stepMonth(month);
      if (!isDeepStrictEqual(engine.state, unprobed.state)) throw new Error(`probe changed month ${month}`);
    }
    if (month <= acceptedEnd) {
      const targets = away.filter((id) => {
        const target = engine.state.regions[id];
        return heldByStubFront(engine.state, 'takeda', target.occupier ?? target.controller);
      });
      if (targets.length) stubFront.push({ month, targets });
    }
    if (month === acceptedEnd) held = west.filter((r) => engine.state.regions[r].controller === 'takeda');
    const controller = engine.state.regions.suruga.controller;
    if (controller !== 'imagawa') suruga ??= { month, controller };
  }
  const moves = engine.chronicle.filter((i) => i.month_index <= acceptedEnd && away.includes(i.region_id!)
    && ((i.kind === 'invasion_launched' && i.roles.attacker === 'takeda')
      || (i.kind === 'infiltration_started' && i.roles.actor === 'takeda')));
  const battles = engine.chronicle.filter((i) => i.kind === 'battle');
  const history = invasionHistory(engine.chronicle, comparisonMemory);
  const withoutPower = history.launches.filter((launch) => !battles.some(
    (battle) => battle.campaign_id === launch.campaign_id && Number(battle.pre_state_ref.defender_troops) > 0,
  ));
  const zeroDefender = withoutPower.filter((launch) => battles.some((battle) => battle.campaign_id === launch.campaign_id));
  const notEngaged = withoutPower.filter((launch) =>
    !zeroDefender.includes(launch) && engine.state.campaigns[launch.campaign_id!].phase !== 'marching');
  const probe = finishProbe?.();
  if (unprobed && !isDeepStrictEqual(outcome(engine), outcome(unprobed))) throw new Error('probe changed the run');
  const directedGaps: { previous: string; next: string; attacker: string; defender: string; gap: number }[] = [];
  const previous = new Map<string, { month: number; campaign: string }>();
  // Target holder at launch can differ from the first battle's defender.
  for (const { record, defender } of probe?.launchedAgainst ?? []) {
    if (!nonScheduled(record) || !defender) continue;
    const attacker = String(record.roles.attacker);
    const key = JSON.stringify([attacker, defender]);
    const prior = previous.get(key);
    if (prior) directedGaps.push({ previous: prior.campaign, next: record.campaign_id!,
      attacker, defender, gap: record.month_index - prior.month });
    previous.set(key, { month: record.month_index, campaign: record.campaign_id! });
  }
  return {
    seed, held, suruga, directedGaps, ...finishStubFront(),
    schedule: engine.chronicle.filter(i => i.roles.attacker === 'uesugi' && i.outcome.scheduled
      && (i.kind === 'invasion_launched' || i.kind === 'intent_rejected')),
    kenshinAliveAtKawanakajima,
    kenshinAlive: engine.state.persons['uesugi-kenshin']?.alive ?? null,
    resourceTrace: region ? { snapshots, boundaries, incidents: engine.chronicle.filter(i => observe.has(i.region_id ?? '')
      || i.state_diffs.some(d => d.path.startsWith('regions.') && observe.has(d.path.split('.')[1]))) } : undefined,
    moves: moves.map((i) => [i.kind, i.month_index, i.region_id]),
    invaded: moves.some((i) => i.kind === 'invasion_launched'),
    stubFrontMonths: stubFront.length, stubFront, probe,
    repeats: history.repeats,
    unobserved: history.neverObserved.length,
    withoutPower: { zeroDefender: zeroDefender.length, notEngaged: notEngaged.length,
      unresolved: withoutPower.length - zeroDefender.length - notEngaged.length },
    launches: history.launches.length,
    scheduled: engine.chronicle.filter(i => i.kind === 'invasion_launched' && !nonScheduled(i)).length,
    defendedBattles: battles.filter(i => Number(i.pre_state_ref.defender_troops) > 0).length,
    infiltration: engine.chronicle.filter(i => i.kind === 'infiltration_started').length,
    intrigue: engine.chronicle.filter(i => i.kind.startsWith('intrigue_')).length,
    peace: engine.chronicle.filter(i => i.kind === 'relation_changed' && i.outcome.relation === 'truce').length,
    battles: battles.length,
    repulsed: battles.filter((i) => i.outcome.objective_outcome === 'repulsed').length,
    occupied: battles.filter((i) => i.outcome.objective_outcome === 'occupied').length,
    routes: history.launches.reduce<Record<string, number>>((counts, i) => {
      const key = `${i.roles.attacker}→${i.region_id}`;
      counts[key] = (counts[key] ?? 0) + 1;
      return counts;
    }, {}),
  };
}

export function main(argv: string[]) {
  const { values } = parseArgs({
    args: argv,
    options: {
      world: { type: 'string' },
      region: { type: 'string' },
      amplitudes: { type: 'string', default: amplitudes.join(',') },
      compact: { type: 'boolean' },
      control: { type: 'boolean' },
      summary: { type: 'boolean' },
      seeds: { type: 'string', default: '0:20' },
      config: { type: 'string', default: '{}' },
    },
  });
  const [start, end] = values.seeds.split(':').map(Number);
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end <= start) {
    throw new Error('--seeds must be a nonempty start:end range');
  }
  const seeds = Array.from({ length: end - start }, (_, index) => index + start);
  const worldInput = readFileSync(values.world ?? new URL('../../data/national/world_1560.json', import.meta.url));
  const world = JSON.parse(worldInput.toString('utf8')) as State;
  if (values.region && values.region !== '*' && !Object.hasOwn(world.regions, values.region)) throw new Error(`unknown region: ${values.region}`);
  if (values.control) world.factions.uesugi.status = 'collapsed';
  const settings = JSON.parse(values.config);
  const config = new IncidentConfig(settings);
  console.log(JSON.stringify({ version: RULE_VERSION, config: settings, control: !!values.control,
    inputSha256: createHash('sha256').update(worldInput).digest('hex'),
    endMonth: values.control ? acceptedEnd : fullEnd, amplitudes: intList(values.amplitudes).map((amplitude) => {
    const runs = seeds.map(seed => run(world, seed, amplitude, config, !!values.control, !values.summary, values.region));
    const counts = ['scheduled', 'launches', 'battles', 'defendedBattles', 'repulsed', 'occupied',
      'infiltration', 'intrigue', 'peace', 'unobserved'] as const;
    const totals = Object.fromEntries(counts.map(key => [key, {
      events: runs.reduce((sum, run) => sum + run[key], 0),
      runs: runs.filter(run => run[key] > 0).length,
    }]));
    const repeats = { events: runs.reduce((sum, run) => sum + run.repeats.length, 0),
      runs: runs.filter(run => run.repeats.length > 0).length };
    const probeCounts = ['outmatched', 'outmatchedDespiteEstimate', 'headLaunches',
      'firstBattleHeadDeaths', 'headDisadvantage', 'headDisadvantageDeaths', 'headDeaths', 'authorityDeaths'] as const;
    const probeTotals = values.summary ? undefined : Object.fromEntries(probeCounts.map(key => [key, {
      events: runs.reduce((sum, run) => sum + run.probe![key], 0),
      runs: runs.filter(run => run.probe![key] > 0).length,
    }]));
    const directedRepeats = Object.fromEntries([1, 3, 6, 24].map(limit => {
      const counts = runs.map(run => run.directedGaps.filter(row => row.gap <= limit).length);
      return [limit, { events: counts.reduce((sum, count) => sum + count, 0), runs: counts.filter(Boolean).length }];
    }));
    return { amplitude, totals: { ...totals, repeats, directedRepeats: values.summary ? undefined : directedRepeats, ...probeTotals },
      runs: values.compact ? runs.map(({ probe, ...row }) => ({ ...row,
        scheduledBattles: probe?.rows.filter(({ launch }) => !nonScheduled(launch.record)), deaths: probe?.deaths })) : runs };

  }) }));
}
