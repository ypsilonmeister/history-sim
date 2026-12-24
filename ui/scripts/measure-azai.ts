// #105（DESIGN_11 §11-83）: 北近江の診断と、撃退された攻撃の荒廃軽減の測定。ui/ で実行する。
// node scripts/run-ts.mjs scripts/measure-azai.ts diagnosis <base|no_infiltration|no_rokkaku|no_asakura|no_battle_devastation>
// node scripts/run-ts.mjs scripts/measure-azai.ts national <軽減%> [侵攻の閾値]
// node scripts/run-ts.mjs scripts/measure-azai.ts owari <軽減%>
// node scripts/run-ts.mjs scripts/measure-azai.ts spread <軽減%> <start:end>
// node scripts/run-ts.mjs scripts/measure-azai.ts combine <軽減%>          （探索: 両側の見積もり #71 との併用）
// node scripts/run-ts.mjs scripts/measure-azai.ts digest
// node scripts/run-ts.mjs scripts/measure-azai.ts golden-parity <基準コミット>
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import owariWorld from '@data/owari/world_1552.json';
import { GROUPS } from '../src/engine/golden/producers.ts';
import {
  canonicalStateHash, IncidentConfig, IncidentEngine, RULE_VERSION, type ConfigValues, type Incident, type State,
} from '../src/engine/incident/index.ts';
import { evaluate } from '../src/engine/integration/projection.ts';
import { monthLabel } from '../src/engine/integration/text.ts';
import { intList } from './cli-common.ts';
import { national } from './measure-front-continuity.ts';
import { measureControls } from './measure-owari.ts';
import { checkGoldenParity } from './measure-passability.ts';

const NORTH = 'omi_north';
const SPREAD_AMPLITUDE = 20;
const KEY = 'REPULSED_DEVASTATION_RELIEF_PERCENT';
const DIAGNOSIS_MONTHS = 36;
const relief = (percent: number, extra: Partial<ConfigValues> = {}) =>
  ({ ...(percent ? { [KEY]: percent } : {}), ...extra }) as Partial<ConfigValues>;

/** 診断の条件（§2-2）。block は、その勢力の北近江への出兵の点だけを下げる（このスクリプト内の操作）。 */
const DIAGNOSIS: Record<string, { overrides?: Partial<ConfigValues>; block?: string }> = {
  base: {},
  no_infiltration: { overrides: { INFILTRATION_THRESHOLD: 9999 } },
  no_rokkaku: { block: 'rokkaku' },
  no_asakura: { block: 'asakura' },
  no_battle_devastation: { overrides: { BATTLE_DEVASTATION: 0 } },
};

const tally = (keys: string[]) => Object.fromEntries(Object.entries(
  keys.reduce<Record<string, number>>((acc, k) => ({ ...acc, [k]: (acc[k] ?? 0) + 1 }), {}),
).sort(([a, x], [b, y]) => y - x || a.localeCompare(b)));

type Measured = ReturnType<typeof national>;

/** 北近江の支配の推移。経路は支配移転の直接の原因となった出来事の種類。 */
function north({ run, observation }: Measured) {
  let held = 0;
  const changes: string[] = [];
  let firstLoss: string | null = null;
  for (let m = run.first; m <= run.last; m++) {
    const now = observation.controller(NORTH, m);
    if (now === 'azai') held++;
    if (now === observation.controller(NORTH, m - 1)) continue;
    const moved = run.chronicle.filter((i) => i.kind === 'control_changed' && i.region_id === NORTH && i.month_index === m).at(-1);
    const cause = run.chronicle.find((i) => moved?.causal_links.includes(i.incident_id))?.kind ?? '-';
    const line = `${monthLabel(m)} ${now} (${cause})`;
    changes.push(line);
    if (now !== 'azai') firstLoss ??= line;
  }
  return { held, months: run.last - run.first + 1, firstLoss, end: observation.controller(NORTH, run.last), changes };
}

const battlesOf = (chronicle: Incident[]) => chronicle.filter((i) => i.kind === 'battle');
const pairOf = (i: Incident) => `${i.roles.attacker}>${i.roles.defender}@${i.region_id}`;

function summarize(m: Measured) {
  const { report, run, facts, assignments } = m;
  const battles = battlesOf(run.chronicle);
  const occupied = battles.filter((i) => i.outcome.objective_outcome === 'occupied');
  return {
    spine: `${report.summary.passed}/${Object.keys(report.statuses).length}`, required: report.summary.required,
    targets: `${report.targets}/${report.totalTargets}`,
    failedTargets: Object.keys(assignments).filter((id) => !assignments[id].passed),
    facts: `${Object.values(facts).filter(Boolean).length}/${Object.keys(facts).length}`,
    statuses: report.statuses,
    north: north(m),
    battles: battles.length,
    outcomes: tally(battles.map((i) => String(i.outcome.battle_outcome))),
    repulsed: battles.filter((i) => i.outcome.objective_outcome === 'repulsed').length,
    battleRegions: tally(battles.map((i) => i.region_id!)),
    occupations: occupied.length,
    occupationRegions: tally(occupied.map((i) => i.region_id!)),
    topPairs: Object.fromEntries(Object.entries(tally(battles.map(pairOf))).slice(0, 8)),
    controlChanges: run.chronicle.filter((i) => i.kind === 'control_changed' && i.region_id !== NORTH)
      .map((i) => `${monthLabel(i.month_index)} ${i.region_id} ${i.roles.defender}>${i.roles.attacker}`),
  };
}

/** 観測だけのプローブを差した走行が、差さない走行と一致すること。 */
function probeNeutral(overrides: Partial<ConfigValues>, plain: Measured) {
  const probed = national(overrides, (engine) => {
    engine.ctx.invasionDecisionProbe = () => {};
    engine.ctx.invasionProbe = () => {};
  });
  return isDeepStrictEqual(probed.run.chronicle, plain.run.chronicle)
    && canonicalStateHash(probed.run.state) === canonicalStateHash(plain.run.state);
}

function diagnosis(name: string) {
  const condition = DIAGNOSIS[name];
  if (!condition) throw new Error(`unknown condition: ${name}`);
  const { overrides = {}, block } = condition;
  const measured = national(overrides, block ? (engine) => {
    engine.ctx.invasionScore = (c) => (c.attacker === block && c.target === NORTH ? -9999 : 0);
  } : undefined);
  const { run } = measured;
  const loss = north(measured);
  const monthly = [];
  for (let m = run.first; m < run.first + DIAGNOSIS_MONTHS; m++) {
    const state = run.timeline.getStateAtMonth(m);
    const r = state.regions[NORTH];
    const azai = state.factions.azai;
    monthly.push({
      month: monthLabel(m), controller: r.controller, devastation: r.devastation,
      troops: r.garrison + r.mobilizable_troops, garrison: r.garrison, supply: r.supply_stock,
      maintainable: azai.maintainable_troops, exhaustion: azai.exhaustion,
    });
  }
  const northBattles = battlesOf(run.chronicle)
    .filter((i) => i.region_id === NORTH && i.month_index < run.first + DIAGNOSIS_MONTHS - 1);
  return {
    north: loss,
    until196303: {
      battles: northBattles.length,
      attackers: tally(northBattles.map((i) => String(i.roles.attacker))),
      defenderWins: northBattles.filter((i) => i.outcome.battle_outcome === 'defender_victory').length,
    },
    monthly,
    events: run.chronicle.filter((i) => i.month_index < run.first + DIAGNOSIS_MONTHS && i.region_id === NORTH
      && /^(battle|control_changed|infiltration_|intrigue_)/.test(i.kind))
      .map((i) => ({ month: monthLabel(i.month_index), kind: i.kind, roles: i.roles, pre: i.pre_state_ref, outcome: i.outcome })),
  };
}

function nationalFace(percent: number, threshold?: number) {
  const overrides = relief(percent, threshold === undefined ? {} : { INVASION_THRESHOLD: threshold });
  const measured = national(overrides);
  return { probeNeutral: probeNeutral(overrides, measured), ...summarize(measured) };
}

/** 尾張 S-1 の判定と、岩倉への織田の浸透の点（陥落の僅差を見る）。 */
function owari(percent: number) {
  const controls = measureControls(relief(percent));
  const engine = new IncidentEngine(owariWorld as unknown as State, { config: new IncidentConfig(relief(percent)) });
  let best: { month: string; score: number; threshold: number } | null = null;
  engine.ctx.decisionProbe = (e) => {
    if (e.kind !== 'infiltration' || e.actor !== 'oda' || e.target !== 'iwakura' || e.score === undefined) return;
    if (!best || e.score > best.score) best = { month: monthLabel(engine.ctx.month_index), score: e.score, threshold: e.threshold };
  };
  const result = evaluate(engine.run(), engine.chronicle);
  return {
    failed: Object.entries(controls.checks).filter(([, ok]) => !ok).map(([id]) => id),
    ...controls,
    kiyosu: result.kiyosu === undefined ? null : monthLabel(result.kiyosu),
    iwakura: result.iwakura === undefined ? null : monthLabel(result.iwakura),
    iwakuraBestInfiltration: best as { month: string; score: number; threshold: number } | null,
  };
}

function spread(percent: number, seeds: number[]) {
  return seeds.map((seed) => {
    const measured = national(relief(percent), undefined, SPREAD_AMPLITUDE, seed);
    const s = summarize(measured);
    return {
      seed, spine: measured.report.summary.passed, required: measured.report.summary.required,
      targets: measured.report.targets, facts: Object.values(measured.facts).filter(Boolean).length,
      held: s.north.held, end: s.north.end, battles: s.battles, occupations: s.occupations,
    };
  });
}

/** 両側の見積もり（#71、§11-81。補正14）と併用した振幅0。 */
function combine(percent: number) {
  const overrides = relief(percent, { INVASION_ODDS_ENABLED: 1, INVASION_ODDS_LEVEL: 14 });
  const s = summarize(national(overrides));
  const controls = measureControls(overrides);
  return { national: s, owariFailed: Object.entries(controls.checks).filter(([, ok]) => !ok).map(([id]) => id) };
}

/** 全国版と尾張版の年代記と最終状態のハッシュ（振幅0・シード0）。基準コミットの写しでも動くよう、新しい記号を使わない。 */
function digestFace() {
  const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
  const { run } = national({});
  const engine = new IncidentEngine(owariWorld as unknown as State, { config: new IncidentConfig() });
  const state = engine.run();
  return {
    national: { chronicle: hash(run.chronicle), state: canonicalStateHash(run.state) },
    owari: { chronicle: hash(engine.chronicle), state: canonicalStateHash(state) },
  };
}

/** 新しいキーを外した出力を、基準コミットの golden.json と比べる（設定を含む2群）。 */
function goldenParity(rev: string) {
  const expected = JSON.parse(execFileSync('git', ['show', `${rev}:ui/src/engine/golden/golden.json`], {
    encoding: 'utf-8', maxBuffer: 20 * 1024 * 1024,
  })) as { groups: Record<string, Record<string, string>> };
  const result = checkGoldenParity(
    { incident_runs: GROUPS.incident_runs, incident_sweep: GROUPS.incident_sweep },
    expected.groups,
    { [KEY]: 0 },
  );
  if (!result.ok) process.exitCode = 1;
  return {
    base: rev, ok: result.ok,
    groups: Object.fromEntries(Object.entries(result.groups).map(([name, g]) => [name, {
      expected: g.expectedCount, actual: g.actualCount, missing: g.missingKeys.length, extra: g.extraKeys.length,
      mismatches: g.mismatches.length, samples: g.mismatches.slice(0, 3),
    }])),
  };
}

export function main([face, name, extra]: string[]) {
  const faces: Record<string, () => unknown> = {
    diagnosis: () => diagnosis(name),
    national: () => nationalFace(Number(name), extra === undefined ? undefined : Number(extra)),
    owari: () => owari(Number(name)),
    spread: () => spread(Number(name), intList(extra)),
    combine: () => combine(Number(name)),
    digest: digestFace,
    'golden-parity': () => goldenParity(name),
  };
  if (!faces[face]) {
    throw new Error('usage: measure-azai.ts <diagnosis|national|owari|spread|combine|digest|golden-parity> [...]');
  }
  console.log(JSON.stringify({ version: RULE_VERSION, face, args: [name, extra].filter((a) => a !== undefined), result: faces[face]() }));
}
