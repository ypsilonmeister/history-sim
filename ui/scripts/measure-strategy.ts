// #238: node scripts/run-ts.mjs scripts/measure-strategy.ts <current|goal|observe|both> <scenes|national|owari>
import { isDeepStrictEqual } from 'node:util';
import {
  canonicalStateHash, IncidentConfig, IncidentEngine, RULE_VERSION, type ConfigValues,
} from '../src/engine/incident/index.ts';
import type { InvasionEvaluation } from '../src/engine/incident/processes.ts';
import type { StrategyProbeEvent } from '../src/engine/incident/strategicGoal.ts';
import { monthLabel } from '../src/engine/integration/text.ts';
import { goalEndScene, repulseScene, successionScene, waitScene } from '../src/test-fixtures/strategyScenes.ts';
import { START } from '../src/test-fixtures/twoSides.ts';
import { national } from './measure-front-continuity.ts';
import { measureControls } from './measure-owari.ts';

const CONDITIONS: Record<string, Partial<ConfigValues>> = {
  current: { STRATEGIC_GOAL_ENABLED: 0, INVASION_MEMORY_MONTHS: 0 },
  goal: { STRATEGIC_GOAL_ENABLED: 1, INVASION_MEMORY_MONTHS: 0 },
  observe: { STRATEGIC_GOAL_ENABLED: 0, INVASION_MEMORY_MONTHS: 12 },
  both: { STRATEGIC_GOAL_ENABLED: 1, INVASION_MEMORY_MONTHS: 12 },
};

// ---------------------------------------------------------------- 段階2の場面

type Check = (e: StrategyProbeEvent) => boolean;
const goal = (target: string | null): Check => (e) => (e.goal?.target ?? null) === target;
const all = (...checks: Check[]): Check => (e) => checks.every((c) => c(e));
const invades: Check = (e) => e.chosen.includes('invasion');
const only = (...kinds: string[]): Check => (e) => e.chosen.every((k) => kinds.includes(k));
const ended = (reason: string): Check => (e) => e.ended?.reason === reason;
const repulse = (other: string): (Check | null)[] => [
  all(goal('r2'), invades, only('invasion')), all(goal('r2'), (e) => !invades(e), only(other)),
];
/** 文書 STRATEGY_SCENES_235.md §2 の「段階3の期待」。null は期待を置かない月。 */
const EXPECTED: Record<string, (Check | null)[]> = {
  repulseIntrigue: repulse('intrigue'),
  repulseAlliance: repulse('alliance'),
  conquered: [
    goal('r2'), goal('r2'), all(ended('achieved'), goal('r3'), (e) => !invades(e)), all(goal('r3'), (e) => !invades(e)),
  ],
  friendly: [goal('r2'), goal('r2'), all(ended('friendly'), goal(null)), goal(null)],
  cutOff: [
    goal('r2'), goal('r2'), all(ended('adjacency_lost'), (e) => [null, 'r1'].includes(e.goal?.target ?? null)),
    goal('r1'),
  ],
  succession: [
    ...repulse('intrigue'), all(goal('r2'), (e) => e.maker === 'head_a'),
    all(goal('r2'), (e) => e.recalculated && e.maker === 'heir_a' && e.goal?.since_month === START + 3),
  ],
  wait: Array(6).fill(all(goal('r2'), (e) => e.chosen.length === 0)),
};

const SCENES = {
  repulseIntrigue: () => repulseScene('intrigue'),
  repulseAlliance: () => repulseScene('alliance'),
  conquered: () => goalEndScene('conquered'),
  friendly: () => goalEndScene('friendly'),
  cutOff: () => goalEndScene('cut_off'),
  succession: successionScene,
  wait: waitScene,
};

function scenes(overrides: Partial<ConfigValues>) {
  return Object.entries(SCENES).map(([name, scene]) => {
    const { state, interventions } = scene();
    const engine = new IncidentEngine(state, { interventions, config: new IncidentConfig(overrides) });
    const events: StrategyProbeEvent[] = [];
    engine.ctx.strategyProbe = (e) => { if (e.faction === 'a') events.push(e); };
    engine.run();
    const months = events.map((e, i) => {
      const check = EXPECTED[name][i];
      const { invasion } = e.means;
      return {
        month: i, goal: e.goal?.target ?? null, status: e.status, ended: e.ended?.reason,
        recalculated: e.recalculated || undefined,
        invasion: invasion.state === 'gated' ? invasion.gate : `${invasion.state}:${invasion.target ?? '-'}:${invasion.score ?? '-'}`,
        chosen: e.chosen, idle: e.idle ?? undefined, blocked: e.blocked.length ? e.blocked : undefined,
        // 目標維持が無効の条件は目標を持たないので、判定しない
        verdict: !check || !overrides.STRATEGIC_GOAL_ENABLED ? '対象外' : check(e) ? '沿う' : '沿わない',
      };
    });
    return { name, months };
  });
}

// ---------------------------------------------------------------- 全国

const tally = (keys: string[]) => keys.reduce<Record<string, number>>(
  (acc, k) => ({ ...acc, [k]: (acc[k] ?? 0) + 1 }), {});

function observedNational(overrides: Partial<ConfigValues>) {
  const events: StrategyProbeEvent[] = [];
  const evaluations: InvasionEvaluation[] = [];
  const measured = national(overrides, (engine) => {
    engine.ctx.strategyProbe = (e) => { events.push(e); };
    engine.ctx.invasionDecisionProbe = (e) => { evaluations.push(e); };
  });
  return { ...measured, events, evaluations };
}

const choiceOf = (e: StrategyProbeEvent) => e.chosen.map((k) => `${k}:${e.means[k].target}`).join(',');

function goalStats(events: StrategyProbeEvent[], evaluations: InvasionEvaluation[], last: number) {
  const spells: number[] = [];
  const open = new Map<string, { target: string; from: number; to: number }>();
  const close = (faction: string) => {
    const spell = open.get(faction);
    if (spell) spells.push(spell.to - spell.from + 1);
    open.delete(faction);
  };
  for (const e of events) {
    const spell = open.get(e.faction);
    if (spell && (spell.target !== e.goal?.target || spell.to !== e.month - 1 || e.ended)) close(e.faction);
    if (e.goal) {
      const current = open.get(e.faction);
      open.set(e.faction, current ? { ...current, to: e.month } : { target: e.goal.target, from: e.month, to: e.month });
    }
  }
  // 断絶した勢力にはイベントが出ないので、期末より前に途切れた目標を別に数える
  const extinct = [...open.values()].filter((s) => s.to < last).length;
  for (const faction of [...open.keys()]) close(faction);
  spells.sort((a, b) => a - b);
  const at = (p: number) => spells[Math.floor((spells.length - 1) * p)] ?? null;
  const selected = events.filter((e) => e.status === 'selected');
  return {
    selected: selected.length,
    selectedShort: selected.filter((e) => e.priority?.short).length,
    ended: { ...tally(events.flatMap((e) => (e.ended ? [e.ended.reason] : []))), extinct },
    months: { spells: spells.length, median: at(0.5), p90: at(0.9), max: at(1) },
    notGoalPassing: evaluations.filter((e) => e.reason === 'not_goal' && e.score >= e.threshold).length,
    blocked: tally(events.flatMap((e) => e.blocked)),
    idle: tally(events.flatMap((e) => (e.idle ? [e.idle] : []))),
    invasionGates: tally(events.flatMap((e) => (e.means.invasion.gate ? [e.means.invasion.gate] : []))),
    deferredRecalculation: events.filter((e) => e.goal && e.maker !== e.goal.decided_by).length,
  };
}

function nationalReport(overrides: Partial<ConfigValues>) {
  const base = observedNational(CONDITIONS.current);
  const it = observedNational(overrides);
  // プローブを差さない走行と一致すること
  const plain = national(overrides);
  const probeNeutral = isDeepStrictEqual(plain.run.chronicle, it.run.chronicle)
    && canonicalStateHash(plain.run.state) === canonicalStateHash(it.run.state);
  const before = new Map(base.events.map((e) => [`${e.month}:${e.faction}`, e]));
  const diverged = it.events.find((e) => {
    const other = before.get(`${e.month}:${e.faction}`);
    return !other || choiceOf(other) !== choiceOf(e);
  });
  const { chronicle, first, last } = it.run;
  const north: string[] = [];
  for (let m = first; m <= last; m++) {
    const now = it.observation.controller('omi_north', m);
    if (now !== it.observation.controller('omi_north', m - 1)) north.push(`${monthLabel(m)} ${now}`);
  }
  const repeats = tally(chronicle.filter((i) => i.kind === 'invasion_launched')
    .map((i) => `${i.roles.attacker}>${i.region_id}`));
  const changed = Object.fromEntries(Object.entries(it.report.statuses)
    .filter(([id, v]) => base.report.statuses[id] !== v)
    .map(([id, v]) => [id, `${base.report.statuses[id]} -> ${v}`]));
  const factsOf = (facts: Record<string, boolean>) => `${Object.values(facts).filter(Boolean).length}/${Object.keys(facts).length}`;
  return {
    probeNeutral,
    ...it.report,
    referenceFacts: factsOf(it.facts),
    changedFromCurrent: changed,
    changedTargets: Object.keys(it.assignments).filter((id) => it.assignments[id].passed !== base.assignments[id].passed)
      .map((id) => `${id}: ${base.assignments[id].passed} -> ${it.assignments[id].passed}`),
    changedFacts: Object.keys(it.facts).filter((id) => it.facts[id] !== base.facts[id])
      .map((id) => `${id}: ${base.facts[id]} -> ${it.facts[id]}`),
    divergence: diverged ? {
      month: monthLabel(diverged.month), faction: diverged.faction, choice: choiceOf(diverged),
      current: before.has(`${diverged.month}:${diverged.faction}`)
        ? choiceOf(before.get(`${diverged.month}:${diverged.faction}`)!) : null,
    } : null,
    repulsed: chronicle.filter((i) => i.kind === 'retreat' && i.outcome.objective_outcome === 'repulsed').length,
    repeats: Object.entries(repeats).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 5),
    omiNorth: north,
    goals: goalStats(it.events, it.evaluations, last),
  };
}

export function main([condition, face]: string[]) {
  const overrides = CONDITIONS[condition];
  const faces: Record<string, () => unknown> = {
    scenes: () => scenes(overrides),
    national: () => nationalReport(overrides),
    owari: () => measureControls(overrides),
  };
  if (!overrides || !faces[face]) {
    throw new Error('usage: measure-strategy.ts <current|goal|observe|both> <scenes|national|owari>');
  }
  console.log(JSON.stringify({ version: RULE_VERSION, condition, face, config: overrides, result: faces[face]() }));
}
