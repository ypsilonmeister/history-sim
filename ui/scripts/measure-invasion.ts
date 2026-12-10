/** Issue #71 の全国版の集計と制約付き探索。 */
import worldData from '@data/national/world_1560.json';
import evalBase from '@data/integration/naming_eval_cases.json';
import evalExtra from '@data/national/naming_eval_cases.json';
import targetData from '@data/national/trace_targets.json';
import patternBase from '@data/patterns/s0_patterns.json';
import patternExtra from '@data/national/patterns.json';
import { IncidentConfig, IncidentEngine, InvariantViolationError, RULE_VERSION, monthIndex, type Incident, type State } from '../src/engine/incident/index.ts';
import type { Context } from '../src/engine/incident/processes.ts';
import * as processes from '../src/engine/incident/processes.ts';
import { effectiveAuthority, heldByStubFront } from '../src/engine/incident/state.ts';
import { isDeepStrictEqual } from 'node:util';
import { buildRegistry, mergePatternData } from '../src/engine/naming/index.ts';
import { evaluateNamingClassification, mergeEvalCases, parseNamingEvalCases } from '../src/engine/integration/gates.ts';
import { invasionHistory, nonScheduled } from '../src/engine/integration/invasions.ts';
import { runWithNaming, toIndex } from '../src/engine/integration/runner.ts';
import { parseTraceTargets, traceReport } from '../src/engine/integration/trace.ts';

const world = worldData as unknown as State;
const unscheduled = structuredClone(world);
unscheduled.factions.uesugi.stub!.schedule = [];
const west = ['mikawa', 'owari', 'mino'];
const away = [...west, 'suruga'];
const acceptedEnd = monthIndex(1562, 12);
const fullEnd = monthIndex(1567, 12);
const comparisonMemory = 24;
const firstMarch = Math.min(...world.factions.uesugi.stub!.schedule.filter((e) => e.action === 'invade').map((e) => e.month_index));
const amplitudes = [0, 10, 20, 40];
const caps = [0, 4, 6, 7];
const registry = buildRegistry(mergePatternData(patternBase, patternExtra));
const traceTargets = parseTraceTargets(targetData);

type LegacyCandidateProbe = (month: number, faction: string, origin: string, target: string, strength: number, score: number) => void;
const legacy = (processes as typeof processes & {
  setLegacyCandidateProbe?: (probe: LegacyCandidateProbe | undefined) => void;
}).setLegacyCandidateProbe;

function collect(engine: IncidentEngine) {
  const key = (...values: unknown[]) => JSON.stringify(values);
  const candidates = new Map<string, { strength: number; score: number }>();
  const launches = new Map<string, { record: Incident; head: string | null; authority: string | null; estimate: unknown }>();
  const battles = new Map<string, {
    record: Incident; atkPower: number; defEff: number;
    attacker: ReturnType<typeof roles>; defender: ReturnType<typeof roles>;
  }>();
  const deaths: { record: Incident; head: string | null; authority: string | null }[] = [];
  const roles = (state: State, faction: string | null | undefined) => ({
    head: faction ? state.factions[faction].head : null,
    authority: faction ? effectiveAuthority(state, faction) : null,
  });
  legacy?.((month, faction, origin, target, strength, score) => {
    candidates.set(key(month, faction, origin, target), { strength, score });
  });
  const probe: NonNullable<Context['invasionProbe']> = (event, state) => {
    const record = structuredClone(event.record);
    if (event.kind === 'launch') {
      launches.set(record.campaign_id!, {
        record, ...roles(state, record.roles.attacker as string),
        estimate: record.outcome.motives ? {
          motives: record.outcome.motives,
          score: engine.decisionLog.at(-1)?.factions.find((entry) => entry.faction === record.roles.attacker)?.score,
        } : candidates.get(key(record.month_index, record.roles.attacker, record.pre_state_ref.origin, record.region_id)),
      });
    } else if (event.kind === 'battle_power') {
      if (!battles.has(record.campaign_id!)) battles.set(record.campaign_id!, {
        record, atkPower: event.atkPower, defEff: event.defEff,
        attacker: roles(state, record.roles.attacker as string), defender: roles(state, record.roles.defender as string | null),
      });
    } else if (record.causal_links.some((id) => engine.chronicle.some((i) => i.incident_id === id && i.kind === 'battle'))) {
      deaths.push({ record, ...roles(state, record.roles.faction as string | null) });
    }
  };
  engine.ctx.invasionProbe = probe;
  return () => {
    legacy?.(undefined);
    const rows = [...launches].map(([campaign, launch]) => ({ campaign, launch, battle: battles.get(campaign) ?? null }));
    const headDisadvantage = rows.filter(({ launch, battle }) => nonScheduled(launch.record) && battle
      && launch.head === launch.record.roles.attacker_commander
      && battle.record.roles.attacker_commander === launch.head && battle.atkPower < battle.defEff);
    return {
      headDisadvantage: headDisadvantage.length,
      headDisadvantageDeaths: headDisadvantage.filter(({ launch, battle }) => deaths.some(({ record }) =>
        record.roles.person === launch.head && record.causal_links.includes(battle!.record.incident_id))).length,
      headDeaths: deaths.filter(({ record, head }) => record.roles.person === head).length,
      authorityDeaths: deaths.filter(({ record, authority }) => authority !== null && record.roles.person === authority).length,
      rows, deaths,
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
  let stubFrontMonths = 0;
  for (let month = toIndex(world.period.start); month <= (control ? acceptedEnd : fullEnd); month++) {
    engine.stepMonth(month);
    if (month <= acceptedEnd && away.some((id) => {
      const target = engine.state.regions[id];
      return heldByStubFront(engine.state, 'takeda', target.occupier ?? target.controller);
    })) stubFrontMonths++;
    if (month === acceptedEnd) held = west.filter((r) => engine.state.regions[r].controller === 'takeda');
    const controller = engine.state.regions.suruga.controller;
    if (controller !== 'imagawa') suruga ??= { month, controller };
  }
  const moves = engine.chronicle.filter((i) => i.month_index <= acceptedEnd && away.includes(i.region_id!)
    && ((i.kind === 'invasion_launched' && i.roles.attacker === 'takeda')
      || (i.kind === 'infiltration_started' && i.roles.actor === 'takeda')));
  const battles = engine.chronicle.filter((i) => i.kind === 'battle');
  const history = invasionHistory(engine.chronicle, measure ? comparisonMemory : config.INTEL_MEMORY_MONTHS);
  const withoutPower = history.launches.filter((launch) => !battles.some(
    (battle) => battle.campaign_id === launch.campaign_id && Number(battle.pre_state_ref.defender_troops) > 0,
  ));
  const zeroDefender = withoutPower.filter((launch) => battles.some((battle) => battle.campaign_id === launch.campaign_id));
  const notEngaged = withoutPower.filter((launch) =>
    !zeroDefender.includes(launch) && engine.state.campaigns[launch.campaign_id!].phase !== 'marching');
  const probe = finishProbe?.();
  if (measure) {
    const unprobed = new IncidentEngine(world, { worldSeed: seed, amplitude, config });
    unprobed.run(null, fullEnd);
    if (!isDeepStrictEqual(outcome(engine), outcome(unprobed))) throw new Error('invasion probe changed the run');
  }
  return {
    seed, held, suruga, moves: moves.map((i) => [i.kind, i.month_index, i.region_id]),
    invaded: moves.some((i) => i.kind === 'invasion_launched'),
    stubFrontMonths, probe,
    repeats: history.repeats,
    unobserved: history.neverObserved.length,
    withoutPower: { zeroDefender: zeroDefender.length, notEngaged: notEngaged.length,
      unresolved: withoutPower.length - zeroDefender.length - notEngaged.length },
    launches: history.launches.length,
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

const keys = ['INVASION_THRESHOLD', 'ODDS_WEIGHT_PERCENT', 'NO_CAUSE_PENALTY',
  'INTEL_MEMORY_MONTHS', 'PRIOR_DEFENSE_PERCENT'] as const;
const grid = [90, 105, 120].flatMap((t) => [75, 100, 125].flatMap((w) => [10, 20, 40].flatMap((c) =>
  [12, 24, 36].flatMap((m) => [10, 25, 50].map((p) => [t, w, c, m, p])))));

function check(config: IncidentConfig, seeds: number[]) {
  const reasons: string[] = [];
  let frequency = 0;
  const stats = [];
  // 安い反復・西進の集計から始め、落選が決まれば残りのシード・ゲートを省略する。
  try {
    for (const [index, amplitude] of amplitudes.entries()) {
      const actual = [run(seeds[0], amplitude, config)];
      const control = [run(seeds[0], amplitude, config, true)];
      const invalidZero = amplitude === 0 && (actual[0].repeats.length > 0 || control[0].held.join(',') !== 'owari,mino');
      if (!invalidZero) {
        for (const seed of seeds.slice(1)) {
          actual.push(run(seed, amplitude, config));
          control.push(run(seed, amplitude, config, true));
        }
      }
      stats.push({ amplitude, actual, control });
      if (amplitude === 0) {
        frequency = actual.reduce((sum, r) => sum + r.launches, 0);
        if (actual.some((r) => r.repeats.length)) reasons.push('repeat');
      }
      if (actual.some((r) => r.held.length || (amplitude === 0 && r.moves.length)
        || r.moves.some((move) => Number(move[1]) > firstMarch))
        || actual.filter((r) => r.invaded).length > caps[index]) reasons.push(`scheduled_west:${amplitude}`);
      if (amplitude === 0 ? control.some((r) => r.held.join(',') !== 'owari,mino')
        : control.filter((r) => r.held.length).length <= seeds.length / 2 || !control.some((r) => r.invaded)) {
        reasons.push(`unscheduled_west:${amplitude}`);
      }
      if (reasons.some((r) => r === 'repeat' || r.startsWith('unscheduled_west'))) return { reasons, frequency, stats };
    }
    const trace = seeds.map((worldSeed) => traceReport(new Map(),
      runWithNaming(world, { worldSeed, config, registry }), traceTargets));
    if (trace.some((r) => !r.amplitude_zero.passed || r.denominator !== 10
      || !r.amplitude_zero.targets['evt-1561-kawanakajima4'].scheduled_dependency)) reasons.push('trace');
    return { reasons, frequency, stats, trace };
  } catch (error) {
    if (!(error instanceof InvariantViolationError)) throw error;
    return { reasons: [...reasons, 'invariant'], frequency, stats, error: error.message };
  }
}

export function main(argv: string[]) {
  const full = [...Array(20).keys()];
  if (argv.includes('--search')) {
    const shard = Number(argv.find((a) => a.startsWith('--shard='))?.split('=')[1] ?? 0);
    const shards = Number(argv.find((a) => a.startsWith('--shards='))?.split('=')[1] ?? 1);
    const classification = evaluateNamingClassification(parseNamingEvalCases(mergeEvalCases(evalBase, evalExtra)), registry);
    if (classification.misclassified || classification.resolution_mismatches.length) {
      throw new Error(`classification gate failed: ${JSON.stringify(classification)}`);
    }
    const eligible: { index: number; frequency: number }[] = [];
    for (const [index, tuple] of grid.entries()) {
      if (index % shards !== shard) continue;
      const settings = Object.fromEntries(keys.map((name, i) => [name, tuple[i]]));
      const result = check(new IncidentConfig(settings), full.slice(0, 10));
      const { stats, ...summary } = result;
      console.log(JSON.stringify({ index, settings, ...summary, stats: stats.map(({ amplitude, actual, control }) => ({
        amplitude, actual: actual.map(({ routes, ...r }) => r), control: control.map(({ routes, ...r }) => r),
      })) }));
      if (!result.reasons.length) eligible.push({ index, frequency: result.frequency });
    }
    eligible.sort((a, b) => a.frequency - b.frequency || a.index - b.index);
    console.log(JSON.stringify({ selected: eligible[0] ?? null }));
  } else if (argv.includes('--control')) {
    console.log(JSON.stringify({ version: RULE_VERSION, amplitudes: amplitudes.map((amplitude) => ({
      amplitude, runs: full.map((seed) => run(seed, amplitude, new IncidentConfig(), true)),
    })) }));
  } else if (argv.includes('--held-out')) {
    console.log(JSON.stringify(check(new IncidentConfig(), full.slice(10))));
  } else {
    console.log(JSON.stringify({ version: RULE_VERSION, amplitudes: amplitudes.map((amplitude) => ({
      amplitude, runs: full.map((seed) => run(seed, amplitude, new IncidentConfig(), false, true)),
    })) }));
  }
}
