/**
 * Issue #221: 辺の通行可能性（層A）単独試行の比較計測。
 *
 * 使い方（ui/ から）:
 *   node scripts/run-ts.mjs scripts/measure-route.ts
 */
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import nationalWorldData from '@data/national/world_1560.json';
import owariWorldData from '@data/owari/world_1552.json';
import {
  IncidentConfig,
  IncidentEngine,
  RULE_VERSION,
  validateInvariants,
  type DecisionLogEntry,
  type Incident,
  type State,
} from '../src/engine/incident/index.ts';
import { routeOf } from '../src/engine/incident/terrain.ts';
import { evaluate, exchangeResources } from '../src/engine/integration/projection.ts';
import {
  anonymizedWorld,
  restoreIds,
  restoreMonths,
  stripDisplay,
  timeShiftedWorld,
} from '../src/engine/integration/transforms.ts';
import { runNationalDetailed } from '../src/spine/observe.ts';
import { score, type Row, type Score } from '../src/spine/score.ts';
import { inputHashes } from './cli-common.ts';

const UI_ROOT = fileURLToPath(new URL('..', import.meta.url));
const REPO_ROOT = resolve(UI_ROOT, '..');

/** §11-50 の新規付与基準に照らし、史料確認済みの軍用路と扱わない3辺（感度分析で欠測へ戻す）。 */
export const WEAK_PASSAGE_EDGES: readonly (readonly [string, string])[] = [
  ['kai', 'shinano_south'],
  ['hida', 'mino'],
  ['etchu', 'kaga'],
];

const DISTRIBUTION_AMPLITUDES = [10, 20, 40] as const;
const DISTRIBUTION_SEEDS = Array.from({ length: 20 }, (_, i) => i);

export interface StaticUnknownStats {
  unknown: number;
  total: number;
  rate: number | null;
}

export interface DynamicUnknownStats {
  invade_count: number;
  unknown_count: number | null;
  rate: number | null;
}

/** 層A 比較用の固定設定（層C=1、層Bの重みは全て0）。 */
export function buildLayerAConfig(layerA: boolean, lordKillEnabled?: 0 | 1): IncidentConfig {
  return new IncidentConfig({
    PROVISIONAL_VACANCY_CLOSED: 1,
    ROUTE_PASSAGE_ENABLED: layerA ? 1 : 0,
    TARGET_RESOURCE_WEIGHT: 0,
    TARGET_POSITION_WEIGHT: 0,
    TARGET_COST_WEIGHT: 0,
    ...(lordKillEnabled === undefined ? {} : { LORD_KILL_ENABLED: lordKillEnabled }),
  });
}

function configSnapshot(cfg: IncidentConfig) {
  return {
    PROVISIONAL_VACANCY_CLOSED: cfg.PROVISIONAL_VACANCY_CLOSED,
    ROUTE_PASSAGE_ENABLED: cfg.ROUTE_PASSAGE_ENABLED,
    TARGET_RESOURCE_WEIGHT: cfg.TARGET_RESOURCE_WEIGHT,
    TARGET_POSITION_WEIGHT: cfg.TARGET_POSITION_WEIGHT,
    TARGET_COST_WEIGHT: cfg.TARGET_COST_WEIGHT,
  };
}

/** 複製入力で指定3辺の両方向を障害のみ（none はキー削除）に戻す。元入力は変更しない。 */
export function stripWeakPassageEdges(
  world: State,
  edges: readonly (readonly [string, string])[] = WEAK_PASSAGE_EDGES,
): State {
  const copy = structuredClone(world);
  for (const [a, b] of edges) {
    for (const [x, y] of [[a, b], [b, a]] as const) {
      const crossings = copy.regions[x]?.crossings;
      if (!crossings || !Object.hasOwn(crossings, y)) continue;
      const cur = crossings[y];
      const obstacle = typeof cur === 'object' && cur !== null ? cur.obstacle : cur;
      if (obstacle === 'none') delete crossings[y];
      else crossings[y] = obstacle;
    }
  }
  validateInvariants(copy);
  return copy;
}

/** 無向隣接辺（地域 ID 辞書順で片方向のみ）のうち routeOf が unknown の件数と比率。 */
export function countStaticUnknown(world: State): StaticUnknownStats {
  let unknown = 0;
  let total = 0;
  const ids = Object.keys(world.regions).sort();
  for (const a of ids) {
    const neighbors = world.regions[a].neighbors;
    for (const b of neighbors) {
      if (!(a < b)) continue;
      total += 1;
      if (routeOf(world.regions, a, b) === 'unknown') unknown += 1;
    }
  }
  return { unknown, total, rate: total === 0 ? null : unknown / total };
}

/**
 * 全月の factions から reason === 'invade' を分母、route_unknown === true を分子として合算する。
 * OFF（layerA=false）では印が付かないため unknown_count と rate は null、分母のみ返す。
 * 分母 0 のときは rate を null とする。
 */
export function summarizeDynamicUnknown(
  logs: readonly DecisionLogEntry[],
  layerA: boolean,
): DynamicUnknownStats {
  let invadeCount = 0;
  let unknownCount = 0;
  for (const monthEntry of logs) {
    for (const f of monthEntry.factions) {
      if (f.reason !== 'invade') continue;
      invadeCount += 1;
      if (f.route_unknown === true) unknownCount += 1;
    }
  }
  if (!layerA) return { invade_count: invadeCount, unknown_count: null, rate: null };
  return {
    invade_count: invadeCount,
    unknown_count: unknownCount,
    rate: invadeCount === 0 ? null : unknownCount / invadeCount,
  };
}

function rowComparable(r: Row) {
  return {
    id: r.id,
    status: r.status,
    month: r.month,
    succession: r.succession,
    offset: r.offset,
    inWindow: r.inWindow,
    fdm: r.fdm,
    reasons: r.reasons,
    notes: r.notes,
    inputs: r.inputs,
    signals: r.signals,
  };
}

function measureNationalSide(world: State, layerA: boolean) {
  const cfg = buildLayerAConfig(layerA);
  const { observation, decisionLog } = runNationalDetailed(true, layerA, world);
  const result: Score = score(observation);
  return {
    layerA: layerA ? 1 : 0,
    config: configSnapshot(cfg),
    first: result.first,
    last: result.last,
    summary: result.summary,
    rows: result.rows.map((r) => ({
      id: r.id,
      label: r.label,
      required: r.required,
      kind: r.kind,
      anchor: r.anchor,
      window: r.window,
      observation: r.observation,
      month: r.month,
      succession: r.succession,
      offset: r.offset,
      inWindow: r.inWindow,
      status: r.status,
      fdm: r.fdm,
      reasons: r.reasons,
      notes: r.notes,
      inputs: r.inputs,
      signals: r.signals,
    })),
    invasions: result.invasions,
    dynamic_unknown: summarizeDynamicUnknown(decisionLog, layerA),
  };
}

function diffNational(off: ReturnType<typeof measureNationalSide>, on: ReturnType<typeof measureNationalSide>) {
  const changedRows = off.rows
    .map((r, i) => ({ offRow: r, onRow: on.rows[i] }))
    .filter(({ offRow, onRow }) => !isDeepStrictEqual(rowComparable(offRow), rowComparable(onRow)))
    .map(({ offRow, onRow }) => ({
      id: offRow.id,
      off: rowComparable(offRow),
      on: rowComparable(onRow),
    }));
  const regions = new Set([...Object.keys(off.invasions), ...Object.keys(on.invasions)]);
  const invasionsDiff: Record<string, { off: number; on: number; delta: number }> = {};
  for (const rid of [...regions].sort()) {
    const o = off.invasions[rid] ?? 0;
    const n = on.invasions[rid] ?? 0;
    if (o !== n) invasionsDiff[rid] = { off: o, on: n, delta: n - o };
  }
  return {
    summary_changed: !isDeepStrictEqual(off.summary, on.summary),
    changed_rows: changedRows,
    invasions_diff: invasionsDiff,
  };
}

function measureNationalPair(world: State) {
  const off = measureNationalSide(world, false);
  const on = measureNationalSide(world, true);
  return {
    static_unknown: countStaticUnknown(world),
    off,
    on,
    diff: diffNational(off, on),
  };
}

type C1Outcome =
  | 'delayed'
  | 'control_missing'
  | 'same_month'
  | 'reversed'
  | 'baseline_missing_control_present'
  | 'both_missing';

function classifyC1(baselineKiyosu: number | undefined, controlKiyosu: number | undefined): C1Outcome {
  if (baselineKiyosu == null) {
    return controlKiyosu == null ? 'both_missing' : 'baseline_missing_control_present';
  }
  if (controlKiyosu == null) return 'control_missing';
  if (controlKiyosu > baselineKiyosu) return 'delayed';
  if (controlKiyosu === baselineKiyosu) return 'same_month';
  return 'reversed';
}

function runOwari(
  world: State,
  worldSeed: number,
  amplitude: number,
  layerA: boolean,
  lordKillEnabled: 0 | 1,
): { state: State; events: Incident[]; decisionLog: DecisionLogEntry[] } {
  const engine = new IncidentEngine(world, {
    worldSeed,
    amplitude,
    config: buildLayerAConfig(layerA, lordKillEnabled),
  });
  return { state: engine.run(), events: engine.chronicle, decisionLog: engine.decisionLog };
}

function hasOdaYamatoAbsorbed(events: readonly Incident[]): boolean {
  return events.some(
    (i) => i.kind === 'house_absorbed' && i.roles.attacker === 'oda' && i.roles.defender === 'oda_yamato',
  );
}

function measureOwariSide(initial: State, layerA: boolean) {
  const base = runOwari(initial, 0, 0, layerA, 1);
  const baseEval = evaluate(base.state, base.events);
  const ctrl0 = runOwari(initial, 0, 0, layerA, 0);
  const ctrl0Eval = evaluate(ctrl0.state, ctrl0.events);
  const c1Outcome = classifyC1(baseEval.kiyosu, ctrl0Eval.kiyosu);

  // C2（変換実行の decisionLog は通常側に混ぜない）
  const swapped = runOwari(exchangeResources(initial), 0, 0, layerA, 1);
  const swappedEval = evaluate(swapped.state, swapped.events);
  const baseAbsorbed = hasOdaYamatoAbsorbed(base.events);
  const swappedAbsorbed = hasOdaYamatoAbsorbed(swapped.events);
  const c2Passed = baseAbsorbed === true
    && swappedAbsorbed === false
    && baseEval.projected.controller === 'oda'
    && swappedEval.projected.controller === 'oda_yamato';

  // C3（変換実行の decisionLog は通常側に混ぜない）
  const basePair = { state: base.state, events: base.events };
  const anon = anonymizedWorld(initial);
  const anonRun = runOwari(anon.world, 0, 0, layerA, 1);
  const restored = restoreIds({ state: anonRun.state, events: anonRun.events }, anon.maps);
  const anonEventsExact = isDeepStrictEqual(stripDisplay(restored.events), stripDisplay(basePair.events));
  const { meta: _a, ...actualState } = stripDisplay(restored.state);
  const { meta: _b, ...expectedState } = stripDisplay(basePair.state);
  const anonStateExact = isDeepStrictEqual(actualState, expectedState);

  const shifted = timeShiftedWorld(initial);
  const shiftedRun = runOwari(shifted.world, 0, 0, layerA, 1);
  const timeShiftedExact = isDeepStrictEqual(
    restoreMonths({ state: shiftedRun.state, events: shiftedRun.events }),
    basePair,
  );

  // 振幅 10・20・40 の分布（各 seed 0..19）
  const distributions = DISTRIBUTION_AMPLITUDES.map((amplitude) => {
    const baseLogs: DecisionLogEntry[] = [];
    const ctrlLogs: DecisionLogEntry[] = [];
    const counts = {
      comparable: 0,
      control_delayed: 0,
      control_missing: 0,
      reversed: 0,
      same_month: 0,
      baseline_missing_control_present: 0,
      both_missing: 0,
    };
    for (const seed of DISTRIBUTION_SEEDS) {
      const bRun = runOwari(initial, seed, amplitude, layerA, 1);
      const cRun = runOwari(initial, seed, amplitude, layerA, 0);
      baseLogs.push(...bRun.decisionLog);
      ctrlLogs.push(...cRun.decisionLog);
      const first = evaluate(bRun.state, bRun.events).kiyosu;
      const later = evaluate(cRun.state, cRun.events).kiyosu;
      const outcome = classifyC1(first, later);
      if (first != null) counts.comparable += 1;
      if (outcome === 'delayed') counts.control_delayed += 1;
      else if (outcome === 'control_missing') counts.control_missing += 1;
      else if (outcome === 'reversed') counts.reversed += 1;
      else if (outcome === 'same_month') counts.same_month += 1;
      else if (outcome === 'baseline_missing_control_present') counts.baseline_missing_control_present += 1;
      else counts.both_missing += 1;
    }
    return {
      amplitude,
      seeds: DISTRIBUTION_SEEDS.length,
      comparable: counts.comparable,
      control_delayed_or_missing: counts.control_delayed + counts.control_missing,
      control_delayed: counts.control_delayed,
      control_missing: counts.control_missing,
      reversed: counts.reversed,
      same_month: counts.same_month,
      baseline_missing_control_present: counts.baseline_missing_control_present,
      both_missing: counts.both_missing,
      baseline_dynamic_unknown: summarizeDynamicUnknown(baseLogs, layerA),
      control_dynamic_unknown: summarizeDynamicUnknown(ctrlLogs, layerA),
    };
  });

  return {
    layerA: layerA ? 1 : 0,
    config: configSnapshot(buildLayerAConfig(layerA, 1)),
    amp0: {
      seed: 0,
      baseline: {
        checks: baseEval.checks,
        kiyosu: baseEval.kiyosu ?? null,
        iwakura: baseEval.iwakura ?? null,
        rebellion: baseEval.rebellion ?? null,
        kill: baseEval.kill ?? null,
        projected: baseEval.projected,
        dynamic_unknown: summarizeDynamicUnknown(base.decisionLog, layerA),
      },
      control: {
        kiyosu: ctrl0Eval.kiyosu ?? null,
        dynamic_unknown: summarizeDynamicUnknown(ctrl0.decisionLog, layerA),
      },
      c1: {
        baseline_kiyosu: baseEval.kiyosu ?? null,
        control_kiyosu: ctrl0Eval.kiyosu ?? null,
        outcome: c1Outcome,
        delay_months:
          baseEval.kiyosu != null && ctrl0Eval.kiyosu != null
            ? ctrl0Eval.kiyosu - baseEval.kiyosu
            : null,
      },
      c2: {
        baseline_house_absorbed: baseAbsorbed,
        swapped_house_absorbed: swappedAbsorbed,
        baseline_projected_controller: baseEval.projected.controller,
        swapped_projected_controller: swappedEval.projected.controller,
        passed: c2Passed,
      },
      c3: {
        anonymized_events_exact: anonEventsExact,
        anonymized_state_without_meta_exact: anonStateExact,
        time_shifted_exact: timeShiftedExact,
        passed: anonEventsExact && anonStateExact && timeShiftedExact,
      },
    },
    distributions,
  };
}

function diffOwari(off: ReturnType<typeof measureOwariSide>, on: ReturnType<typeof measureOwariSide>) {
  const checkIds = Object.keys(off.amp0.baseline.checks) as (keyof typeof off.amp0.baseline.checks)[];
  const checksChanged = checkIds.filter(
    (id) => off.amp0.baseline.checks[id] !== on.amp0.baseline.checks[id],
  );
  const distChanged = off.distributions
    .filter((d, i) => {
      const o = on.distributions[i];
      return d.comparable !== o.comparable
        || d.control_delayed !== o.control_delayed
        || d.control_missing !== o.control_missing
        || d.reversed !== o.reversed
        || d.same_month !== o.same_month
        || d.baseline_missing_control_present !== o.baseline_missing_control_present
        || d.both_missing !== o.both_missing;
    })
    .map((d) => d.amplitude);
  return {
    amp0_checks_changed: checksChanged,
    amp0_kiyosu_changed: off.amp0.baseline.kiyosu !== on.amp0.baseline.kiyosu,
    amp0_c1_changed: !isDeepStrictEqual(off.amp0.c1, on.amp0.c1),
    amp0_c2_changed: !isDeepStrictEqual(off.amp0.c2, on.amp0.c2),
    amp0_c3_changed: !isDeepStrictEqual(off.amp0.c3, on.amp0.c3),
    distributions_changed: distChanged,
  };
}

function gitHead(): string | null {
  try {
    return execFileSync('git', ['rev-parse', 'HEAD'], { cwd: REPO_ROOT, encoding: 'utf-8' }).trim();
  } catch {
    return null;
  }
}

export function measureRouteAll() {
  const nationalWorld = nationalWorldData as unknown as State;
  const national2Edges = stripWeakPassageEdges(nationalWorld);
  const owariWorld = owariWorldData as unknown as State;

  const hashes = inputHashes({
    'data/national/world_1560.json': resolve(REPO_ROOT, 'data/national/world_1560.json'),
    'data/national/spine.json': resolve(REPO_ROOT, 'data/national/spine.json'),
    'data/owari/world_1552.json': resolve(REPO_ROOT, 'data/owari/world_1552.json'),
    'data/owari/projection_1560.json': resolve(REPO_ROOT, 'data/owari/projection_1560.json'),
  });

  const owariOff = measureOwariSide(owariWorld, false);
  const owariOn = measureOwariSide(owariWorld, true);

  return {
    schema: 'measure-route/1',
    commit: gitHead(),
    rule_version: RULE_VERSION,
    inputs: hashes,
    settings: {
      layerC: 1,
      layerB: { TARGET_RESOURCE_WEIGHT: 0, TARGET_POSITION_WEIGHT: 0, TARGET_COST_WEIGHT: 0 },
      national: { period: '1560-05..1573-12', amplitude: 0, seeds: [0], interventions: 'none' },
      owari: {
        amp0_seeds: [0],
        distribution_amplitudes: [...DISTRIBUTION_AMPLITUDES],
        distribution_seeds: '0..19',
        lord_kill_control: [1, 0],
      },
      weak_edges_removed: WEAK_PASSAGE_EDGES.map(([a, b]) => [a, b].sort().join('~')),
    },
    national: {
      default_5edges: measureNationalPair(nationalWorld),
      sensitivity_2edges: measureNationalPair(national2Edges),
    },
    owari: {
      static_unknown: countStaticUnknown(owariWorld),
      off: owariOff,
      on: owariOn,
      diff: diffOwari(owariOff, owariOn),
    },
  };
}

export function main(_args: string[]): void {
  const result = measureRouteAll();
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
}
