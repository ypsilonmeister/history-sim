import { readFileSync, writeFileSync } from 'node:fs';
import { expect, it, vi } from 'vitest';
import { IncidentEngine, PurposeRNG } from '../src/engine/incident/index.ts';
import { seatForecast } from './seatForecast.ts';
import * as processes from '../src/engine/incident/processes.ts';
import type { DecisionProbeEvent, InvasionEvaluation } from '../src/engine/incident/probes.ts';
import { monthLabel } from '../src/engine/integration/text.ts';
import { national } from './measure-front-continuity.ts';

type Mode = 'damage' | 'both';
type Forecast = { m: number; actor: string; region: string; origin: string; score: number; threshold: number;
  canRecover: boolean; damage: number; both: number; attackScore: number; needed: number };
type Change = { month: string; actor: string; points: number; after: string[] };
const key = (...parts: (number | string)[]) => JSON.stringify(parts);

function forecast(e: IncidentEngine, m: number, defeat: boolean, decide = processes.evaluateDecisions) {
  const state = e.state, cfg = e.config;
  const covert = new Map<string, DecisionProbeEvent>();
  const army: InvasionEvaluation[] = [];
  const [orders] = decide(state, cfg, new PurposeRNG(0), 0, m, undefined, i => army.push(i),
    undefined, e.ctx.appraisedRef, i => { if (i.kind === 'infiltration') covert.set(i.actor, i); });
  const attacking = new Set(orders.flatMap(i => !i.kind || i.kind === 'invasion' ? [i.attacker_id] : []));
  return army.flatMap(i => {
    const actor = i.attacker, region = i.target, r = state.regions[region], c = covert.get(actor);
    if (i.reason !== 'below_threshold' || attacking.has(actor) || r.controller === actor || r.occupier !== null
      || !c || c.target !== region || c.score === undefined || c.score >= c.threshold || c.gate) return [];
    const { attack, effVisible } = i.estimate;
    const rate = Math.min(cfg.MAX_LOSS_PERMILLE, Math.max(cfg.MIN_LOSS_PERMILLE,
      Math.floor(cfg.BASE_LOSS_PERMILLE * attack / Math.max(1, effVisible))));
    const loss = Math.min(r.garrison, Math.max(1, Math.floor(r.garrison * rate / 1000)));
    const dev = Math.max(0, Math.min(100, r.devastation + cfg.BATTLE_DEVASTATION) - cfg.DEVASTATION_RECOVERY);
    const damage = Math.floor(dev / 2) - Math.floor(r.devastation / 2);
    const both = damage + Math.floor(r.garrison / 10) - Math.floor((r.garrison - loss) / 10);
    const after = Math.min(100, state.factions[actor].exhaustion + cfg.CAMPAIGN_END_EXHAUSTION
      + (defeat ? cfg.DEFEAT_EXHAUSTION_GAIN : 0));
    const canRecover = Math.max(0, after - cfg.EXHAUSTION_DECAY) < cfg.MAX_EXHAUSTION_FOR_COVERT;
    return [{ canRecover, m, actor, region, origin: i.origin, score: c.score, threshold: c.threshold,
      damage, both, attackScore: i.score, needed: i.threshold - i.score }];
  });
}

function bonus(p: Forecast, mode: Mode) {
  return p.score + p[mode] >= p.threshold ? p[mode] : 0;
}

function play(mode?: Mode, amplitude = 0, seed = 0, guard = false, defeat = false) {
  const forecasts: Forecast[] = [];
  const result = national({}, e => {
    let month = -1;
    const current = new Map<string, Forecast>();
    e.ctx.invasionScore = i => {
      if (month !== i.month) {
        month = i.month;
        current.clear();
        for (const p of forecast(e, month, defeat)) {
          forecasts.push(p);
          current.set(key(p.actor, p.region, p.origin), p);
        }
      }
      const p = current.get(key(i.attacker, i.target, i.origin));
      return p && mode && (!guard || p.canRecover) ? bonus(p, mode) : 0;
    };
  }, amplitude, seed);
  const { run, report, facts, assignments } = result;
  expect(run.invariantViolations).toEqual([]);
  const launches = run.chronicle.filter(i => i.kind === 'invasion_launched');
  const changed = forecasts.filter(p => mode && (!guard || p.canRecover) && bonus(p, mode) >= p.needed && launches.some(i =>
    i.month_index === p.m && i.roles.attacker === p.actor && i.region_id === p.region && i.pre_state_ref.origin === p.origin));
  const summary = { mode: mode ?? 'none', changed, summary: report.summary, launches: launches.length,
    passed: Object.keys(report.statuses).filter(k => report.statuses[k] === '合格（発生）'),
    trace: Object.keys(assignments).filter(k => assignments[k].passed), facts: Object.keys(facts).filter(k => facts[k]) };
  return { run, forecasts, summary };
}

it.runIf(process.env.RECOVERY_OUTPUT)('疲弊を見込んだ追加出兵', () => {
  const defeat = process.env.DEFEAT === '1';
  const base = play(undefined, 0, 0, false, defeat);
  const rows = [];
  for (const mode of ['damage', 'both'] as const) {
    const guarded = play(mode, 0, 0, true, defeat);
    const eligible = base.forecasts.filter(p => p.canRecover && bonus(p, mode) > 0 && bonus(p, mode) >= p.needed);
    const preserved = (['passed', 'facts', 'trace'] as const).every(k =>
      base.summary[k].every(i => guarded.summary[k].includes(i)));
    const row = { mode, eligible, preserved, summary: guarded.summary, spread: [] as typeof base.summary[] };
    rows.push(row);
    writeFileSync(process.env.RECOVERY_OUTPUT!, JSON.stringify(rows));
  }
  for (const r of rows) if (r.preserved) for (let seed = 0; seed < 5; seed++) {
    r.spread.push(play(r.mode, 20, seed, true, defeat).summary);
    writeFileSync(process.env.RECOVERY_OUTPUT!, JSON.stringify(rows));
  }
}, 600000);

it.runIf(process.env.SPREAD_OUTPUT)('振幅20で既定の合格項目も照合', () => {
  const rows = [];
  for (let seed = 0; seed < 5; seed++) {
    rows.push({ seed, base: play(undefined, 20, seed).summary, damage: play('damage', 20, seed).summary });
    writeFileSync(process.env.SPREAD_OUTPUT!, JSON.stringify(rows));
  }
}, 600000);

it('出兵前の見込みを同月の単独試行と全国走行で検査', () => {
  const { run, forecasts, summary } = play();
  const out = process.env.FORECAST_OUTPUT!;
  const months = new Map([...run.timeline.keyframes.keys()].map(m => [monthLabel(m), m]));
  const [prior] = JSON.parse(readFileSync(process.env.CONFIDENCE_OUTPUT!, 'utf8'));
  const rows = [];
  function trial(m: number, actor: string, region: string, source: Mode | 'prior', points = 0) {
    const options = forecasts.filter(p => p.m === m && p.actor === actor && p.region === region);
    const frame = run.timeline.keyframes.get(m - 1)!;
    const engine = IncidentEngine.fromSnapshot(frame);
    engine.ctx.invasionScore = i => {
      if (i.attacker !== actor || engine.state.regions[i.target].controller === actor) return 0;
      if (source === 'prior') return points;
      const p = options.find(x => x.origin === i.origin && x.region === i.target);
      return p ? bonus(p, source) : 0;
    };
    let held = 0, baseline = 0;
    const probes: object[] = [];
    engine.ctx.decisionProbe = i => {
      if (i.month === m + 1 && i.kind === 'infiltration' && i.actor === actor) {
        const { garrison, devastation, controller, occupier } = engine.state.regions[region];
        probes.push({ ...i, garrison, devastation, controller, occupier, exhaustion: engine.state.factions[actor].exhaustion });
      }
    };
    const end = Math.min(m + 11, run.last);
    for (let j = m; j <= end; j++) {
      engine.stepMonth(j);
      engine.ctx.invasionScore = undefined;
      held += Number(engine.state.regions[region].controller === actor);
      baseline += Number(run.seriesStates[j].regions[region].controller === actor);
    }
    const start = engine.chronicle.find(i => i.month_index === m && i.kind === 'invasion_launched'
      && i.region_id === region && i.roles.attacker === actor);
    const p = options.find(x => x.origin === start?.pre_state_ref.origin);
    const starts = (log: typeof run.chronicle) => log.filter(i => i.kind === 'infiltration_started' &&
      i.region_id === region && i.roles.actor === actor && i.month_index >= m && i.month_index <= end).map(i => i.month_index - m);
    const transfers = (log: typeof run.chronicle) => log.filter(i => i.kind === 'control_changed' &&
      i.region_id === region && i.month_index >= m && i.month_index <= end).map(i =>
        [monthLabel(i.month_index), i.roles.attacker, i.causal_links.map(id => log.find(e => e.incident_id === id)?.kind)]);
    const battle = start && engine.chronicle.find(i => i.kind === 'battle' && i.campaign_id === start.campaign_id);
    return { probes, battle: battle?.outcome, control: transfers(run.chronicle), extra: transfers(engine.chronicle), source, actor, region, month: monthLabel(m), launched: !!start, p, observed: end - m + 1,
      starts: starts(engine.chronicle), usual: starts(run.chronicle), held, baseline };
  }
  for (const x of prior.changes as Change[]) {
    if (x.points <= 0) continue;
    const target = x.after.find(i => i.startsWith('attack/'))!.slice(7);
    rows.push(trial(months.get(x.month)!, x.actor, target, 'prior', x.points));
  }
  const summaries = [summary];
  for (const mode of ['damage', 'both'] as const) {
    const seen = new Set<string>();
    for (const p of forecasts) {
      const k = key(p.m, p.actor, p.region);
      if (bonus(p, mode) <= 0 || bonus(p, mode) < p.needed || seen.has(k)) continue;
      seen.add(k);
      rows.push(trial(p.m, p.actor, p.region, mode));
    }
    writeFileSync(out, JSON.stringify({ forecasts, rows, summaries }));
    summaries.push(play(mode).summary);
  }
  writeFileSync(out, JSON.stringify({ forecasts, rows, summaries }));
}, 600000);

it.runIf(process.env.DIRECT_RUN_OUTPUT)('本領抵抗を見込まない場合の直接浸透を全国で試す', () => {
  const decide = processes.evaluateDecisions;
  const spy = vi.spyOn(processes, 'evaluateDecisions');
  const changes: object[] = [];
  try {
    const { run, report, facts, assignments } = national({}, engine => {
      spy.mockImplementation((...args) => {
        const [state, cfg, , amplitude, m] = args;
        const [orders, trace, goals] = decide(...args);
        const seen = new Set<string>();
        for (const p of forecast(engine, m, false, decide)) {
          if (bonus(p, 'both') < p.needed || seen.has(p.actor) || seatForecast(state, cfg, p.actor, p.region, m).resists) continue;
          seen.add(p.actor);
          const [alt] = decide(state, { ...cfg, INFILTRATION_THRESHOLD: p.score }, new PurposeRNG(0),
            amplitude, m, undefined, undefined, undefined, args[8]);
          const add = alt.filter(i => i.kind === 'infiltration' && i.actor_id === p.actor && i.target_region === p.region);
          expect(add).toHaveLength(1);
          orders.push(...add);
          changes.push({ month: monthLabel(m), actor: p.actor, target: p.region });
        }
        return [orders, trace, goals];
      });
    });
    expect(run.invariantViolations).toEqual([]);
    const transfers = run.chronicle.filter(i => i.kind === 'control_changed').map(i =>
      [monthLabel(i.month_index), i.region_id, i.roles.attacker]);
    writeFileSync(process.env.DIRECT_RUN_OUTPUT!, JSON.stringify({ report, facts, changes, transfers,
      trace: Object.keys(assignments).filter(k => assignments[k].passed) }));
  } finally { spy.mockRestore(); }
}, 180000);

it.runIf(process.env.EXTENDED_OUTPUT)('追加シードで疲弊を含む荒廃案を比較', () => {
  const rows = [];
  const first = Number(process.env.FIRST_SEED ?? 5);
  const end = Number(process.env.END_SEED ?? 20);
  for (let seed = first; seed < end; seed++) {
    const base = play(undefined, 20, seed).summary;
    const damage = play('damage', 20, seed, true).summary;
    rows.push({ seed, base, damage });
    writeFileSync(process.env.EXTENDED_OUTPUT!, JSON.stringify(rows));
  }
}, 1200000);
