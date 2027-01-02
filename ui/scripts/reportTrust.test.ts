/** #226 手動比較。docs/decisions/2026-12-30_issue-226_reports-and-experience.md */
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { it, vi } from 'vitest';
import { PurposeRNG, type AnyIntent, type Incident, type InvasionIntent } from '../src/engine/incident/index.ts';
import { invasionDecisionMaker } from '../src/engine/incident/state.ts';
import * as processes from '../src/engine/incident/processes.ts';
import { controlReversalDiagnostics } from '../src/spine/controlReversals.ts';
import { national } from './measure-front-continuity.ts';

const modes = ['personal', 'local', 'equal', 'intellect', 'reverse', 'learned'] as const;
type Mode = typeof modes[number];
type RunMode = Mode | 'default' | 'relativeIntellect' | 'relativeReverse' | 'relativeLearned';
type Report = {
  month: number; actor: string; region: string; defender: string; commander: string; band: number;
};
type Belief = { personal: number; local: number; intellect: number; trust: number; firstHere: boolean };
type Trial = { month: number; actor: string; region: string; maker: string; commander: string;
  belief: Belief | null; actual: number; outcome: string; localKnown: boolean; personalKnown: boolean };
type Change = { mode: Mode; month: number; actor: string; from: string; to: string | null; unseen: boolean };

const weights = (b: Belief) => ({
  personal: 0, local: 100, equal: 50, intellect: b.intellect, reverse: 100 - b.intellect, learned: 100 * b.trust,
});

function estimate(b: Belief, mode: Mode) {
  const weight = weights(b)[mode];
  return (b.personal * (100 - weight) + b.local * weight) / 100;
}

function attacks(orders: AnyIntent[]) {
  return orders.filter((x): x is InvasionIntent => !x.kind || x.kind === 'invasion');
}

// 実兵数による採点とは別に、指揮官から届く3段階の報告だけで信頼度を更新する。
const bandOf = (ratio: number) => ratio === 0 ? 0 : ratio < 1 ? 0.5 : 1;
function trust(trials: Trial[], actor: string, maker: string) {
  let local = 1, personal = 1;
  for (const t of trials) {
    if (!t.belief || t.actor !== actor || t.maker !== maker) continue;
    const result = bandOf(t.actual);
    const delta = Math.abs(t.belief.local - result) - Math.abs(t.belief.personal - result);
    if (delta < 0) local++;
    if (delta > 0) personal++;
  }
  return local / (local + personal);
}

function play(mode: RunMode) {
  const history: Report[] = [];
  const reset = new Map<string, number>();
  const trials: Trial[] = [];
  const changes: Change[] = [];

  function recall(actor: string, region: string, defender: string, maker: string, intellect: number) {
    const local = history.filter(x => x.actor === actor && x.region === region && x.defender === defender
      && x.month > (reset.get(region) ?? -1)).at(-1);
    const own = history.filter(x => x.actor === actor && x.commander === maker);
    const belief = local && own.length ? {
      personal: own.reduce((n, x) => n + x.band, 0) / own.length, local: local.band, intellect,
      trust: trust(trials, actor, maker),
      firstHere: !own.some(x => x.region === region),
    } : null;
    return { belief, localKnown: !!local, personalKnown: own.length > 0 };
  }

  // 月内の命令と初戦を結び、記録するのは次の判断の直前。月末の支配交代は現地情報だけを消す。
  type Pending = Omit<Trial, 'actual' | 'outcome'> & { defender: string };
  const pending = new Map<string, Pending>();
  let cursor = 0;
  function observe(log: Incident[], before: number) {
    const launched = new Map<string, Pending>();
    while (cursor < log.length && log[cursor].month_index < before) {
      const i = log[cursor++];
      for (const diff of i.state_diffs) {
        const change = /^regions\.(.+)\.(controller|occupier)$/.exec(diff.path);
        if (change) reset.set(change[1], i.month_index);
      }
      if (!i.campaign_id) continue;
      if (i.kind === 'invasion_launched' && i.outcome.scheduled === undefined) {
        const order = pending.get(String(i.roles.attacker));
        if (order && order.month === i.month_index && order.region === i.region_id) {
          assert.equal(order.commander, i.roles.attacker_commander);
          launched.set(i.campaign_id, order);
        }
      }
      if (i.kind !== 'battle') continue;
      const order = launched.get(i.campaign_id);
      launched.delete(i.campaign_id);
      if (!order || order.month !== i.month_index || order.defender !== i.roles.defender
        || i.pre_state_ref.occupier || i.pre_state_ref.controller !== order.defender) continue;
      const relief = (i.pre_state_ref.defense_relief ?? []) as [string, number][];
      const troops = Number(i.pre_state_ref.attacker_troops);
      assert(troops > 0);
      const total = relief.reduce((n, [, amount]) => n + amount, 0);
      trials.push({ ...order, outcome: String(i.outcome.objective_outcome), actual: Math.min(1, total / troops) });
      const { month, actor, region, defender, commander } = order;
      history.push({ month, actor, region, defender, commander, band: bandOf(total / troops) });
    }
    pending.clear();
  }

  const decide = processes.evaluateDecisions;
  const spy = vi.spyOn(processes, 'evaluateDecisions');
  try {
    const { report, run, observation, facts, assignments } = national({}, e => {
      spy.mockImplementation((...args) => {
        const [state, cfg, rng, amp, month] = args;
        assert.equal(amp, 0);
        assert.equal(args[5], undefined);
        observe(e.chronicle, month);
        const read = (actor: string, region: string, defender: string) => {
          const maker = invasionDecisionMaker(state, actor)!;
          return recall(actor, region, defender, maker, state.persons[maker].stats.intellect);
        };
        const adjust = (how: Exclude<RunMode, 'default'>): NonNullable<typeof args[5]> => c => {
          const { attacker, target, origin, troops, supply, defender } = c;
          const r = state.regions[target];
          if (!defender || defender === attacker || r.occupier !== null) return 0;
          const { belief } = read(attacker, target, defender);
          if (!belief) return 0;
          const power = (weight?: Mode) => {
            const extra = weight ? Math.floor(troops * estimate(belief, weight)) : 0;
            const s = extra ? {
              ...state, regions: { ...state.regions, [target]: { ...r, garrison: r.garrison + extra } },
            } : state;
            return processes.estimateInvasion(s, cfg, month, attacker, origin, target, troops, supply).strength;
          };
          if (how === 'relativeIntellect') return power('intellect') - power('equal');
          if (how === 'relativeReverse') return power('reverse') - power('equal');
          if (how === 'relativeLearned') return power('learned') - power('equal');
          return power(how) - power();
        };
        if (mode !== 'default') args[5] = adjust(mode);
        const result = decide(...args);
        const original = attacks(result[0]);
        for (const i of original) {
          const { attacker_id: actor, target_region: region, deciding_head_id: maker, commander_id: commander } = i;
          const { controller: defender, occupier } = state.regions[region];
          if (!defender || defender === actor || occupier !== null) continue;
          assert.equal(invasionDecisionMaker(state, actor), maker);
          assert(maker!==null);
          assert(!pending.has(actor));
          pending.set(actor, { month, actor, region, defender, commander, maker, ...read(actor, region, defender) });
        }
        if (mode === 'default') for (const how of modes) {
          const [orders] = decide(state, cfg, new PurposeRNG(0, rng.counters), 0, month,
            adjust(how), undefined, undefined, args[8]);
          const alt = attacks(orders);
          for (const { attacker_id: actor, target_region: from } of original) {
            const to = alt.find(i => i.attacker_id === actor)?.target_region ?? null;
            if (to === from) continue;
            const holder = to && state.regions[to].controller;
            changes.push({ mode: how, actor, month, from, to,
              unseen: !!to && (!holder || !read(actor, to, holder).localKnown) });
          }
          assert(alt.every(i => original.some(o => o.attacker_id === i.attacker_id)));
        }
        return result;
      });
    }, 0, 0);
    assert.deepEqual(run.invariantViolations, []);
    observe(run.chronicle, run.last + 1);
    const { returns, shortReturns } = controlReversalDiagnostics(observation, Object.keys(run.state.regions));
    const trace = Object.keys(assignments).filter(k => assignments[k].passed);
    return { mode, report, facts, trace, returns, shortReturns, changes, trials };
  } finally {
    spy.mockRestore();
  }
}

type Paired = Trial & { belief: Belief };

function errors(rows: Paired[]) {
  const mae = (mode: Mode, group: Paired[]) =>
    group.reduce((n, t) => n + Math.abs(estimate(t.belief, mode) - t.actual), 0) / group.length;
  const actors = [...new Set(rows.map(t => t.actor))];
  return {
    count: rows.length, makers: new Set(rows.map(t => t.maker)).size,
    average: Object.fromEntries(modes.map(mode => [mode, rows.length ? mae(mode, rows) : null])),
    byHouse: Object.fromEntries(modes.map(mode => [mode, !actors.length ? null :
      actors.reduce((n, a) => n + mae(mode, rows.filter(t => t.actor === a)), 0) / actors.length])),
  };
}

// 人物ごとの重みだけを付け替える。背骨の採点や属性値の書き換えは行わない。
function permutation(rows: Paired[]) {
  const people = [...new Set(rows.map(t => t.maker))];
  assert(people.length <= 8, '人数が増えた場合は全列挙の費用を見直す');
  const values = people.map(p => rows.find(t => t.maker === p)!.belief.intellect);
  for (const t of rows) assert.equal(t.belief.intellect, values[people.indexOf(t.maker)]);
  const costs = people.map(maker => values.map(intellect => rows.filter(t => t.maker === maker)
    .reduce((sum, t) => sum + Math.abs(estimate({ ...t.belief, intellect }, 'intellect') - t.actual), 0)));
  const original = costs.reduce((sum, c, i) => sum + c[i], 0);
  let better = 0, same = 0, worse = 0;
  function visit(rest: number[], cost: number) {
    if (!rest.length) {
      if (Math.abs(cost - original) < 1e-10) same++;
      else if (cost < original) better++;
      else worse++;
      return;
    }
    const row = costs[people.length - rest.length];
    for (const i of rest) visit(rest.filter(j => j !== i), cost + row[i]);
  }
  visit(people.map((_, i) => i), 0);
  return { people, better, same, worse };
}

function summarize(runs: ReturnType<typeof play>[]) {
  const { trials, changes, report } = runs[0];
  const paired = trials.filter((t): t is Paired => t.belief !== null);
  const split = paired.filter(t => t.belief.personal !== t.belief.local);
  const orders = modes.map(mode => {
    const rows = changes.filter(c => c.mode === mode);
    return { mode, dropped: rows.filter(c => !c.to).length, redirected: rows.filter(c => c.to).length,
      unseen: rows.filter(c => c.unseen).length };
  });
  const different = trials.filter(t => {
    const target = (mode: Mode) => {
      const x = changes.find(c => c.mode === mode && c.month === t.month && c.actor === t.actor && c.from === t.region);
      return x ? x.to : t.region;
    };
    return target('personal') !== target('local');
  });
  const tag = (t: Trial) => JSON.stringify([t.month, t.actor, t.region]);
  const original = new Set(trials.map(tag));
  assert.equal(original.size, trials.length);
  const outcomes = runs.map(r => ({
    mode: r.mode, ...r.report.summary, battles: r.report.battles, targets: r.trace.length,
    facts: Object.values(r.facts).filter(Boolean).length, returns: r.returns, shortReturns: r.shortReturns,
    changed: Object.keys(report.statuses).filter(k => report.statuses[k] !== r.report.statuses[k]),
    added: r.trials.filter(t => !original.has(tag(t))).length,
    removed: trials.filter(t => !r.trials.some(x => tag(x) === tag(t))).length,
    newFront: r.trials.filter(t => !t.localKnown).length,
    kazusa: r.trials.filter(t => t.region === 'kazusa').length,
  }));
  return {
    total: trials.length, delegated: trials.filter(t => t.maker !== t.commander).length,
    paired: errors(paired), split: errors(split), permutation: permutation(split),
    firstHere: errors(paired.filter(t => t.belief.firstHere)),
    outsideKazusa: errors(paired.filter(t => t.region !== 'kazusa')),
    orders, different, outcomes,
  };
}

it('信頼度は実兵数の違いに反応せず、他家・別人へ移らない', () => {
  const first: Trial = {
    actor: 'a', maker: 'head', commander: 'vassal', month: 1, region: 'target', outcome: 'repulsed',
    localKnown: true, personalKnown: true,
    belief: { local: 0.5, personal: 1, intellect: 90, trust: 0.5, firstHere: true }, actual: 0.9,
  };
  assert.equal(trust([], 'a', 'head'), 1 / 2);
  assert.equal(trust([first], 'a', 'head'), 2 / 3);
  assert.equal(trust([{ ...first, actual: 0.1 }], 'a', 'head'), 2 / 3);
  assert.equal(trust([{ ...first, actual: 1 }], 'a', 'head'), 1 / 3);
  assert.equal(trust([first], 'a', 'vassal'), 1 / 2);
  assert.equal(trust([first], 'b', 'head'), 1 / 2);
});

it('家の報告と個人の経験の混合を振幅0で比較する', () => {
  const file = process.env.TRUST_OUTPUT;
  assert(file);
  const runs: ReturnType<typeof play>[] = [];
  for (const mode of ['default', ...modes, 'relativeIntellect', 'relativeReverse', 'relativeLearned'] as const) {
    const run = play(mode);
    runs.push(run);
    console.log(mode, run.trials.length, run.report.summary);
  }
  const summary = summarize(runs);
  console.table(summary.outcomes);
  writeFileSync(file, JSON.stringify({ summary, runs }, null, 2));
}, 900_000);
