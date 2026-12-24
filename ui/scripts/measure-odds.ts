// #71（DESIGN_11 §11-81）: 両側の見積もりの測定。背骨と尾張 S-1 の比較は measure-strategy.ts を使う。
// node scripts/run-ts.mjs scripts/measure-odds.ts shift <national|owari>
// node scripts/run-ts.mjs scripts/measure-odds.ts launches <condition>
// node scripts/run-ts.mjs scripts/measure-odds.ts spread <condition> <start:end>
import { IncidentConfig, IncidentEngine, PurposeRNG, RULE_VERSION, type ConfigValues } from '../src/engine/incident/index.ts';
import type { InvasionEvaluation } from '../src/engine/incident/probes.ts';
import { evaluateDecisions } from '../src/engine/incident/processes.ts';
import { nonScheduled } from '../src/engine/integration/invasions.ts';
import { initial } from '../src/integration/owariRun.ts';
import { intList } from './cli-common.ts';
import { national } from './measure-front-continuity.ts';
import { CONDITIONS } from './measure-strategy.ts';

const SPREAD_AMPLITUDE = 20;
const NEAR_THRESHOLD = 20;

function median(values: number[]) {
  const sorted = [...values].sort((a, b) => a - b);
  const half = sorted.length / 2;
  return sorted.length % 2 ? sorted[Math.floor(half)] : (sorted[half - 1] + sorted[half]) / 2;
}

/** 現行設定で走らせ、同じ月・同じ盤面の全候補を両方の式で採点した勝算の差。 */
function strengthGaps(engine: IncidentEngine) {
  const odds = new IncidentConfig({ INVASION_ODDS_ENABLED: 1 });
  const rows: { score: number; gap: number }[] = [];
  let month: number | null = null;
  let strengths = new Map<string, number>();
  const key = (e: InvasionEvaluation) => `${e.attacker}:${e.origin}:${e.target}`;
  engine.ctx.invasionDecisionProbe = (e) => {
    if (e.month !== month) {
      month = e.month;
      strengths = new Map();
      // 判断の評価は盤面を書き換えない（§11-77）ので、同じ盤面をもう一方の式で評価できる
      evaluateDecisions(engine.state, odds, new PurposeRNG(0), 0, e.month, undefined,
        (o) => { strengths.set(key(o), o.terms.strength); });
    }
    const other = strengths.get(key(e));
    if (other === undefined) throw new Error(`no counterpart: ${e.month} ${key(e)}`);
    rows.push({ score: e.score, gap: other - e.terms.strength });
  };
  return rows;
}

function shift(world: string) {
  let rows: ReturnType<typeof strengthGaps> = [];
  if (world === 'national') national({}, (engine) => { rows = strengthGaps(engine); });
  else if (world === 'owari') {
    const engine = new IncidentEngine(initial, { config: new IncidentConfig() });
    rows = strengthGaps(engine);
    engine.run();
  } else throw new Error(`unknown world: ${world}`);
  const threshold = new IncidentConfig().INVASION_THRESHOLD;
  const near = rows.filter((r) => r.score >= threshold - NEAR_THRESHOLD);
  return {
    all: { candidates: rows.length, medianGap: median(rows.map((r) => r.gap)) },
    nearThreshold: { candidates: near.length, medianGap: median(near.map((r) => r.gap)) },
  };
}

/** 出兵ごとに、採択時の見積もりと、最初の合戦の（揺らぎ前の）戦力を突き合わせる。 */
function classify(overrides: Partial<ConfigValues>, amplitude: number, seed: number) {
  const selected = new Map<string, InvasionEvaluation>();
  const launches = new Map<string, InvasionEvaluation | null>();
  const powers = new Map<string, { atk: number; def: number }>();
  let scheduled = 0;
  const measured = national(overrides, (engine) => {
    engine.ctx.invasionDecisionProbe = (e) => {
      if (e.reason === 'selected') selected.set(`${e.month}:${e.attacker}:${e.target}`, e);
    };
    engine.ctx.invasionProbe = (event) => {
      const { record } = event;
      if (event.kind === 'launch') {
        if (nonScheduled(record)) {
          launches.set(record.campaign_id!,
            selected.get(`${record.month_index}:${record.roles.attacker}:${record.region_id}`) ?? null);
        } else scheduled++;
      } else if (event.kind === 'battle_power' && !powers.has(record.campaign_id!)) {
        powers.set(record.campaign_id!, { atk: event.atkPower, def: event.defEff });
      }
    };
  }, amplitude, seed);
  const count = { launches: launches.size, scheduled, unestimated: 0, noBattle: 0, outmatched: 0,
    misjudged: 0, knowing: 0, nearThreshold: 0 };
  for (const [campaign, evaluation] of launches) {
    if (!evaluation) count.unestimated++;
    else if (evaluation.score - evaluation.threshold >= 0 && evaluation.score - evaluation.threshold < 5) count.nearThreshold++;
    const power = powers.get(campaign);
    if (!power) count.noBattle++;
    if (!power || power.atk >= power.def) continue;
    count.outmatched++;
    if (!evaluation) continue;
    if (evaluation.estimate.attack > evaluation.estimate.effVisible) count.misjudged++;
    else count.knowing++;
  }
  return { ...measured, count };
}

function spread(overrides: Partial<ConfigValues>, seeds: number[]) {
  return seeds.map((seed) => {
    const { report, facts, count } = classify(overrides, SPREAD_AMPLITUDE, seed);
    return { seed, summary: report.summary, statuses: report.statuses, targets: report.targets,
      facts: Object.values(facts).filter(Boolean).length, battles: report.battles, count };
  });
}

export function main([face, name, range]: string[]) {
  const overrides = CONDITIONS[name];
  if (face !== 'shift' && !overrides) throw new Error(`unknown condition: ${name}`);
  const faces: Record<string, () => unknown> = {
    shift: () => shift(name),
    launches: () => classify(overrides, 0, 0).count,
    spread: () => spread(overrides, intList(range)),
  };
  if (!faces[face]) throw new Error('usage: measure-odds.ts <shift|launches|spread> <world|condition> [start:end]');
  console.log(JSON.stringify({ version: RULE_VERSION, face, name, result: faces[face]() }));
}
