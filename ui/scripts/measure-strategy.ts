// #238・#248・#249・#71: node scripts/run-ts.mjs scripts/measure-strategy.ts <condition> <scenes|national|owari>
import { isDeepStrictEqual } from 'node:util';
import {
  canonicalStateHash, IncidentConfig, IncidentEngine, RULE_VERSION, type ConfigValues,
  type Incident,
} from '../src/engine/incident/index.ts';
import { isRelated } from '../src/engine/incident/meansChoice.ts';
import type { AllianceProbeEvent, InvasionEvaluation, MeansRecord, StrategyProbeEvent } from '../src/engine/incident/probes.ts';
import { monthLabel } from '../src/engine/integration/text.ts';
import { goalEndScene, repulseScene, successionScene, waitScene } from '../src/test-fixtures/strategyScenes.ts';
import { START } from '../src/test-fixtures/twoSides.ts';
import { national } from './measure-front-continuity.ts';
import { measureControls } from './measure-owari.ts';

export const CONDITIONS: Record<string, Partial<ConfigValues>> = {
  current: { STRATEGIC_GOAL_ENABLED: 0, INVASION_MEMORY_MONTHS: 0 },
  goal: { STRATEGIC_GOAL_ENABLED: 1, INVASION_MEMORY_MONTHS: 0 },
  observe: { STRATEGIC_GOAL_ENABLED: 0, INVASION_MEMORY_MONTHS: 12 },
  both: { STRATEGIC_GOAL_ENABLED: 1, INVASION_MEMORY_MONTHS: 12 },
  // #248（§11-76）。守備の観測は全条件で切る
  ...Object.fromEntries(([
    ['means', 0, 50], ['goal_means', 1, 50], ['means_nofail', 0, 0], ['goal_means_nofail', 1, 0],
    ['goal_means_p25', 1, 25], ['goal_means_p100', 1, 100],
  ] as const).map(([name, goals, points]) => [name, {
    STRATEGIC_GOAL_ENABLED: goals, INVASION_MEMORY_MONTHS: 0,
    MEANS_COMPARISON_ENABLED: 1, MEANS_FAILURE_POINTS: points,
  }])),
  // #249（§11-86）。目標維持と手段の比較は切る
  ...Object.fromEntries(([['alliance_mutual', 1, 0], ['alliance_memory', 0, 1], ['alliance_both', 1, 1]] as const)
    .map(([name, mutual, memory]) => [name, {
      STRATEGIC_GOAL_ENABLED: 0, INVASION_MEMORY_MONTHS: 0,
      ALLIANCE_MUTUAL_MOTIVE: mutual, ALLIANCE_REFUSAL_MEMORY: memory,
    }])),
  // #71（§11-81）。band_* は情報を足さずに閾値だけを動かし、振幅0の揺れの幅を見る
  ...Object.fromEntries(([
    ['odds_level', 1, 14, 120], ['odds', 1, 0, 120], ['level_down', 0, 0, 134], ['level_up', 0, 0, 106],
    ['band_118', 0, 0, 118], ['band_119', 0, 0, 119], ['band_121', 0, 0, 121], ['band_122', 0, 0, 122],
    // 探索: 世界データの変更（#254）の後に導出し直した補正
    ['odds_level_12', 1, 12, 120],
  ] as const).map(([name, enabled, level, threshold]) => [name, {
    INVASION_ODDS_ENABLED: enabled, INVASION_ODDS_LEVEL: level, INVASION_THRESHOLD: threshold,
  }])),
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
        ...(e.selected !== undefined ? {
          selected: e.selected ? `${e.selected.means}:${e.selected.target}` : e.waitReason,
          values: Object.fromEntries(Object.entries(e.means).flatMap(([k, m]) =>
            (m.comparison ? [[k, `${m.comparison.value}${m.comparison.failure ? ` (失敗-${m.comparison.failure})` : ''}`]] : []))),
        } : {}),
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
  const answers: AllianceProbeEvent[] = [];
  const excluded = { no_motive: 0, refused: 0 };
  let issued = 0;
  const evaluations: InvasionEvaluation[] = [];
  /** 目標に関係する命令を2つ以上出した勢力・月と、進行中の浸透先への侵攻。解決前の状態で数える。 */
  const orders = { doubled: [] as string[], infiltrationOverlap: 0 };
  const measured = national(overrides, (engine) => {
    engine.ctx.allianceProbe = (e) => { answers.push(e); };
    engine.ctx.decisionProbe = (e) => {
      if (e.kind === 'alliance' && e.selected) issued++;
      excluded.no_motive += e.excluded?.no_motive ?? 0;
      excluded.refused += e.excluded?.refused ?? 0;
    };
    engine.ctx.strategyProbe = (e) => {
      events.push(e);
      const { state } = engine;
      const invaded = e.chosen.includes('invasion') ? e.means.invasion.target! : null;
      if (invaded && Object.values(state.infiltrations ?? {}).some((i) =>
        i.phase === 'active' && i.actor === e.faction && i.target_region === invaded)) orders.infiltrationOverlap++;
      const goal = e.comparisonGoal;
      if (!goal) return;
      const related = e.chosen.filter((means) => {
        const target = e.means[means].target!;
        const kind = means === 'alliance' ? 'faction' : Object.hasOwn(state.persons, target) ? 'person' : 'region';
        const r = state.regions[target];
        if (means === 'invasion' && r.controller === e.faction && r.occupier !== null) return false;
        return isRelated(state, e.faction, goal, { means, kind, target });
      });
      if (related.length > 1) orders.doubled.push(`${monthLabel(e.month)} ${e.faction} ${related.join('+')}`);
    };
    engine.ctx.invasionDecisionProbe = (e) => { evaluations.push(e); };
  });
  return { ...measured, events, evaluations, orders, answers, excluded, issued };
}

/** 同盟の提案・成立・拒否と、承諾側の動機（§11-86）。proposals と拒否の組は年代記から、動機は承諾点を判定した提案から数える。 */
function allianceStats(answers: AllianceProbeEvent[], chronicle: Incident[], issued: number) {
  const motive = ({ targetTerms: t }: AllianceProbeEvent) =>
    [t.common_enemy && 'common_enemy', t.adjacent_threat && 'adjacent_threat'].filter(Boolean).join('+') || 'none';
  const records = chronicle.filter((i) => i.kind === 'alliance_formed' || i.kind === 'alliance_rejected');
  const rejected = records.filter((i) => i.kind === 'alliance_rejected');
  // 不成立の組ごとに、提案した側から相手への向きで数える
  const pairs = Object.entries(tally(rejected.flatMap((i) => {
    const factions = i.roles.factions as string[];
    return (i.roles.proposers as string[]).map((p) => `${p}>${factions.find((f) => f !== p)}`);
  }))).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  return {
    issued,
    judged: answers.length,
    acceptedProposals: answers.filter((e) => e.formed).length,
    formedRecords: records.length - rejected.length,
    rejectedRecords: rejected.length,
    reasons: tally(rejected.map((i) => String(i.outcome.reason))),
    targetMotive: {
      all: tally(answers.map(motive)),
      accepted: tally(answers.filter((e) => e.formed).map(motive)),
      rejected: tally(answers.filter((e) => !e.formed).map(motive)),
    },
    maxRejectionsPerPair: pairs[0]?.[1] ?? 0,
    topPairs: pairs.slice(0, 5),
    formed: records.filter((i) => i.kind === 'alliance_formed')
      .map((i) => `${monthLabel(i.month_index)} ${(i.roles.factions as string[]).join('+')}`),
  };
}

const KINDS = ['invasion', 'alliance', 'intrigue', 'infiltration'] as const;

function meansStats(events: StrategyProbeEvent[], chronicle: Incident[]) {
  const count = (pick: (e: StrategyProbeEvent) => boolean) => events.filter(pick).length;
  const byKind = (state: MeansRecord['state']) =>
    Object.fromEntries(KINDS.map((k) => [k, count((e) => e.means[k].state === state)]));
  const results = (result: string) =>
    Object.fromEntries(KINDS.map((k) => [k, count((e) => e.means[k].comparison?.result === result)]));
  const factions = [...new Set(events.map((e) => e.faction))];
  const waitOnly = factions.filter((f) => events.every((e) => e.faction !== f || e.chosen.length === 0));
  const at = new Map(events.map((e) => [`${e.month}:${e.faction}`, e]));
  const afterRepulse: string[] = [];
  for (const i of chronicle) {
    if (i.kind !== 'retreat' || i.outcome.objective_outcome !== 'repulsed') continue;
    for (let d = 1; d <= 3; d++) {
      const e = at.get(`${i.month_index + d}:${i.roles.attacker}`);
      if (!e) continue;
      afterRepulse.push(e.chosen.includes('invasion')
        ? (e.means.invasion.target === i.region_id ? 'same_invasion' : 'other_region_invasion')
        : e.chosen.length ? 'other_means' : 'wait');
    }
  }
  return {
    chosen: byKind('chosen'),
    outbid: results('outbid'),
    notWorth: results('not_worth'),
    selected: tally(events.flatMap((e) => (e.selected ? [e.selected.means] : []))),
    goalWait: tally(events.flatMap((e) => (e.comparisonGoal && e.waitReason ? [e.waitReason] : []))),
    goalSource: tally(events.flatMap((e) => (e.goalSource ? [e.goalSource] : []))),
    gatedWithHeldGoal: count((e) => e.goalSource === 'held' && e.means.invasion.state === 'gated'),
    displaced: tally(events.flatMap((e) => (e.displaced ?? []).map((d) => d.means))),
    waitOnlyFactions: { count: waitOnly.length, of: factions.length },
    failureApplied: events.reduce((n, e) =>
      n + Object.values(e.means).filter((m) => (m.comparison?.failure ?? 0) > 0).length, 0),
    failureChanged: count((e) => e.failureChanged === true),
    afterRepulse: tally(afterRepulse),
  };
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
    alliances: allianceStats(it.answers, chronicle, it.issued),
    excluded: it.excluded,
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
    means: meansStats(it.events, chronicle),
    orders: { doubled: it.orders.doubled.length, samples: it.orders.doubled.slice(0, 5),
      infiltrationOverlap: it.orders.infiltrationOverlap },
    occupations: chronicle.filter((i) => i.outcome.objective_outcome === 'occupied' && i.kind === 'battle').length,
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
    throw new Error(`usage: measure-strategy.ts <${Object.keys(CONDITIONS).join('|')}> <scenes|national|owari>`);
  }
  console.log(JSON.stringify({ version: RULE_VERSION, condition, face, config: overrides, result: faces[face]() }));
}
