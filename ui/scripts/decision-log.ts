/** Issue #227（親 #226 の段階1）: 読み取り専用の判断ログ。
 * 全国版・振幅0・介入なしで1回走行し、侵攻評価（invasionDecisionProbe）と
 * 同盟・調略・浸透の判断（decisionProbe）を全件集め、年代記と結んで集計する。
 * プローブは状態・年代記・乱数に触れないため、走行結果は計測なしと同一になる。
 *
 * 使い方: node scripts/run-ts.mjs scripts/decision-log.ts [出力JSONLのパス]
 */
import { writeFileSync } from 'node:fs';
import { worlds } from '../src/data/worlds.ts';
import type { DecisionProbeEvent, InvasionEvaluation } from '../src/engine/incident/processes.ts';
import { runWithNaming } from '../src/engine/integration/runner.ts';

const DIST_BUCKETS: [string, (d: number) => boolean][] = [
  ['-1..-10', (d) => d >= -10],
  ['-11..-20', (d) => d >= -20],
  ['-21..-40', (d) => d >= -40],
  ['-41..-80', (d) => d >= -80],
  ['<-80', () => true],
];

function distanceHistogram(distances: number[]): Record<string, number> {
  const hist: Record<string, number> = Object.fromEntries(DIST_BUCKETS.map(([k]) => [k, 0]));
  for (const d of distances) {
    for (const [k, test] of DIST_BUCKETS) {
      if (test(d)) { hist[k] += 1; break; }
    }
  }
  return hist;
}

const countBy = <T,>(items: T[], key: (item: T) => string): Record<string, number> => {
  const out: Record<string, number> = {};
  for (const item of items) out[key(item)] = (out[key(item)] ?? 0) + 1;
  return out;
};

export function main(args: string[]): void {
  const outPath = args[0] ?? 'decision-log.jsonl';
  const def = worlds().national_1560;
  const invasions: InvasionEvaluation[] = [];
  const decisions: DecisionProbeEvent[] = [];

  const run = runWithNaming(structuredClone(def.world), {
    worldSeed: 0,
    amplitude: 0,
    configureEngine: (engine) => {
      engine.ctx.invasionDecisionProbe = (candidate) => { invasions.push(candidate); };
      engine.ctx.decisionProbe = (event) => { decisions.push(event); };
    },
  });

  const lines: string[] = [];
  for (const e of invasions) lines.push(JSON.stringify({ type: 'invasion', ...e }));
  for (const e of decisions) lines.push(JSON.stringify({ type: 'decision', ...e }));
  writeFileSync(outPath, `${lines.join('\n')}\n`);

  const summary: Record<string, unknown> = {};

  // ---- 侵攻評価 ----
  const selected = invasions.filter((e) => e.reason === 'selected');
  summary.invasion = {
    evaluations: invasions.length,
    reasons: countBy(invasions, (e) => e.reason),
    distanceBelowThreshold: distanceHistogram(
      invasions.filter((e) => e.reason === 'below_threshold').map((e) => e.score - e.threshold)),
    mainMotivesOfSelected: countBy(selected, (e) => e.mainMotive),
    motivesPositiveAmongAll: {
      request: invasions.filter((e) => e.terms.request > 0).length,
      justification: invasions.filter((e) => e.terms.justification > 0).length,
      consent: invasions.filter((e) => e.terms.consent !== 0).length,
      value: invasions.filter((e) => e.terms.value !== 0).length,
      cost: invasions.filter((e) => e.terms.cost !== 0).length,
    },
  };
  // 同じ (攻撃側, 対象) の反復評価
  const pairCounts = countBy(invasions, (e) => `${e.attacker} -> ${e.target}`);
  summary.invasionRepeatTop = Object.entries(pairCounts).sort((a, b) => b[1] - a[1]).slice(0, 10);

  // ---- 同盟・調略・浸透 ----
  const byKind: Record<string, unknown> = {};
  for (const kind of ['alliance', 'intrigue', 'infiltration'] as const) {
    const events = decisions.filter((e) => e.kind === kind);
    const gated = events.filter((e) => e.gate);
    const withCandidates = events.filter((e) => !e.gate);
    byKind[kind] = {
      evaluations: events.length,
      gates: countBy(gated, (e) => e.gate!),
      belowThreshold: withCandidates.filter((e) => !e.selected).length,
      selected: withCandidates.filter((e) => e.selected).length,
      distanceBelowThreshold: distanceHistogram(
        withCandidates.filter((e) => !e.selected && e.score !== undefined).map((e) => e.score! - e.threshold)),
      candidateCounts: countBy(withCandidates, (e) => (e.candidates === 0 ? '0' : e.candidates === 1 ? '1' : e.candidates <= 5 ? '2-5' : '6+')),
    };
  }
  summary.decisions = byKind;

  // ---- 年代記との連結: 同盟の成否と合戦の結果 ----
  const chronicle = run.chronicle;
  const alliances = chronicle.filter((i) => i.kind === 'alliance_formed' || i.kind === 'alliance_rejected');
  summary.allianceOutcomes = {
    formed: alliances.filter((i) => i.kind === 'alliance_formed').length,
    rejected: countBy(alliances.filter((i) => i.kind === 'alliance_rejected'),
      (i) => String(i.outcome.reason ?? 'unknown')),
    acceptScores: alliances.map((i) => i.outcome.accept_score).filter((v) => typeof v === 'number'),
  };
  const battles = chronicle.filter((i) => i.kind === 'battle');
  summary.battleOutcomes = countBy(battles, (i) => String(i.outcome.objective_outcome ?? 'unknown'));
  // 反復攻撃: 同じ (攻撃側, 対象地域) の合戦回数
  const battlePairs = countBy(battles, (i) => `${String(i.roles.attacker)} -> ${String(i.region_id)}`);
  summary.battleRepeatTop = Object.entries(battlePairs).sort((a, b) => b[1] - a[1]).slice(0, 10);

  console.log(JSON.stringify(summary, null, 2));
  console.log(`raw log: ${outPath} (${lines.length} events)`);
}
