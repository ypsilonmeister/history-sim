/** Issue #71 の全国版の基準ルールの計測。 */
import worldData from '@data/national/world_1560.json';
import { IncidentConfig, IncidentEngine, RULE_VERSION, monthIndex, type Incident, type State } from '../src/engine/incident/index.ts';
import type { Context, InvasionEvaluation } from '../src/engine/incident/processes.ts';
import { effectiveAuthority, heldByStubFront } from '../src/engine/incident/state.ts';
import { isDeepStrictEqual, parseArgs } from 'node:util';
import { invasionHistory, nonScheduled } from '../src/engine/integration/invasions.ts';
import { toIndex } from '../src/engine/integration/runner.ts';

const world = worldData as unknown as State;
const unscheduled = structuredClone(world);
unscheduled.factions.uesugi.stub!.schedule = [];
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
  const deaths: { record: Incident; head: string | null; authority: string | null }[] = [];
  const roles = (state: State, faction: string | null | undefined) => ({
    head: faction ? state.factions[faction].head : null,
    authority: faction ? effectiveAuthority(state, faction) : null,
  });
  const probe: NonNullable<Context['invasionProbe']> = (event, state) => {
    const record = structuredClone(event.record);
    if (event.kind === 'launch') {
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
      rows, deaths, candidates,
    };
  };
}

function outcome(engine: IncidentEngine) {
  return { state: engine.state, chronicle: engine.chronicle, rng: engine.rngCounters, decisions: engine.decisionLog };
}

function run(seed: number, amplitude: number, config: IncidentConfig, control = false, measure = false) {
  const engine = new IncidentEngine(control ? unscheduled : world, { worldSeed: seed, amplitude, config });
  const finishProbe = measure ? collect(engine) : undefined;
  let suruga: { month: number; controller: string | null } | null = null;
  let held: string[] = [];
  const stubFront: { month: number; targets: string[] }[] = [];
  for (let month = toIndex(world.period.start); month <= (control ? acceptedEnd : fullEnd); month++) {
    engine.stepMonth(month);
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
  if (measure) {
    const unprobed = new IncidentEngine(control ? unscheduled : world, { worldSeed: seed, amplitude, config });
    unprobed.run(null, control ? acceptedEnd : fullEnd);
    if (!isDeepStrictEqual(outcome(engine), outcome(unprobed))) throw new Error('invasion probe changed the run');
  }
  return {
    seed, held, suruga, moves: moves.map((i) => [i.kind, i.month_index, i.region_id]),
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
  const config = new IncidentConfig(JSON.parse(values.config));
  console.log(JSON.stringify({ version: RULE_VERSION, amplitudes: amplitudes.map((amplitude) => {
    const runs = seeds.map(seed => run(seed, amplitude, config, values.control, !values.summary));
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
    return { amplitude, totals: { ...totals, repeats, ...probeTotals }, runs };

  }) }));
}
