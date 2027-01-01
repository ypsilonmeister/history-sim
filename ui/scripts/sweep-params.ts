/**
 * 世界パラメーターのスイープ（Issue #264 工程1）。national_1560 を振幅0・シード0で走らせ、物差しの順に並べる。
 * 計測だけに使い、エンジンの既定値は変えない。
 * 使い方: node scripts/run-ts.mjs scripts/sweep-params.ts --input <path> [--shard i/n] [--out-json <path>] [--out-md <path>]
 *         node scripts/run-ts.mjs scripts/sweep-params.ts --merge a.json,b.json [--out-json <path>] [--out-md <path>]
 * 入力は次のどちらか。キーは IncidentConfig の任意のキー。先頭には必ず現行既定（{}）を加える。
 *   [{ "COMMANDER_DEATH_RISK": 730 }, { "CROSSING_DEFENSE": { "pass": 10 } }]   組み合わせの列挙
 *   { "grid": { "COMMANDER_DEATH_RISK": [700, 730], "CROSSING_DEFENSE": [{ "pass": 20 }, { "pass": 10 }] } }   直積
 * 表の値（CROSSING_DEFENSE など）は書いた欄だけを既定に重ねる。配列は全体を置き換える。
 */
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual, parseArgs } from 'node:util';
import { worlds } from '../src/data/worlds.ts';
import { IncidentConfig, RULE_VERSION, type ConfigValues, type IncidentEngine } from '../src/engine/incident/index.ts';
import { historyDeviations } from '../src/engine/integration/digest.ts';
import { checkReferenceFacts } from '../src/engine/integration/referenceFacts.ts';
import { runWithNaming } from '../src/engine/integration/runner.ts';
import { runPoint } from '../src/engine/integration/sensitivity.ts';
import { assignTargets } from '../src/engine/integration/trace.ts';
import { observe } from '../src/spine/observe.ts';
import { score } from '../src/spine/score.ts';
import { emit, inputHashes, readJson, table, userPath } from './cli-common.ts';

const WORLD_ID = 'national_1560';
const SEED = 0;
const AMPLITUDE = 0;
const PASSED = '合格（発生）';
/** historyDeviations の層3 = 命名も割り当てもされなかった大事件（「史実にない大事件」）。 */
const UNHISTORICAL_LAYER = 3;
const INPUTS = ['national/world_1560.json', 'national/spine.json', 'national/reference.json',
  'national/trace_targets.json', 'national/patterns.json', 'patterns/s0_patterns.json'];

type Json = Record<string, unknown>;
export type Overrides = Json;

export interface Metrics {
  passed: number; total: number; required: number; requiredTotal: number;
  spine13: boolean; spine01: boolean;
  facts: number; factsTotal: number;
  unhistorical: number;
  /** 戦死・謀反死した形式上の当主（runPoint の headDeaths）。順位には使わない。 */
  headDeaths: string[];
}
export interface SweepRow { index: number; overrides: Overrides; metrics: Metrics | null; error?: string }
interface Report {
  conditions: { world: string; rule_version: string; seed: number; amplitude: number;
    fingerprints: Record<string, string>; points: Overrides[] };
  rows: SweepRow[];
}

const isTable = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);
const kind = (v: unknown) => (v === null ? 'null' : Array.isArray(v) ? 'array' : typeof v);

/** 既定に重ねる。綴り違いと型違いは、走らせる前に止める。 */
function overlay(base: Json, over: Json, path: string): Json {
  const out: Json = { ...base };
  for (const [key, value] of Object.entries(over)) {
    const at = path ? `${path}.${key}` : key;
    if (!Object.hasOwn(base, key)) throw new Error(`unknown config key: ${at}`);
    const before = base[key];
    if (isTable(before) && isTable(value)) out[key] = overlay(before, value, at);
    // 表の欄には null（上限なし）を取るものがある
    else if (kind(before) === kind(value) || (path && [before, value].every((v) => v === null || typeof v === 'number'))) out[key] = value;
    else throw new Error(`${at}: expected ${kind(before)}, got ${kind(value)}`);
  }
  return out;
}

export function resolveConfig(overrides: Overrides): Partial<ConfigValues> {
  const full = overlay({ ...new IncidentConfig() } as unknown as Json, overrides, '');
  const config = Object.fromEntries(Object.keys(overrides).map((key) => [key, full[key]])) as Partial<ConfigValues>;
  new IncidentConfig(config); // 値の範囲はエンジンの検査に任せる
  return config;
}

/** 入力を組み合わせの列にする。先頭は現行既定。 */
export function expandInput(input: unknown): Overrides[] {
  let points: unknown[];
  if (Array.isArray(input)) points = input;
  else if (isTable(input) && isTable(input.grid) && Object.keys(input).length === 1) {
    points = Object.entries(input.grid).reduce<Json[]>((acc, [key, values]) => {
      if (!Array.isArray(values) || !values.length) throw new Error(`grid.${key}: expected a non-empty array`);
      return acc.flatMap((point) => values.map((value) => ({ ...point, [key]: value })));
    }, [{}]);
  } else throw new Error('--input expects an array of overrides or { "grid": { KEY: [values] } }');
  if (!points.length) throw new Error('--input has no points');
  return [{}, ...points.map((point, i) => {
    if (!isTable(point)) throw new Error(`point ${i + 1}: expected an object`);
    return point;
  })];
}

export function scoreNationalPoint(
  overrides: Overrides, configureEngine?: (engine: IncidentEngine) => void, end?: [number, number],
) {
  const def = worlds()[WORLD_ID];
  const config = resolveConfig(overrides);
  // runNational は層A・層Cの設定を固定するので使わない。上書きをそのまま効かせる
  const run = runWithNaming(def.world, {
    registry: def.registry, worldSeed: SEED, amplitude: AMPLITUDE, captureEveryMonth: true,
    captureStateHashes: false, config: new IncidentConfig(config), configureEngine, end,
  });
  if (run.abortedOnInvariantViolation || run.invariantViolations.length) {
    throw new Error(`invariant violation: ${JSON.stringify(run.invariantViolations)}`);
  }
  const facts = checkReferenceFacts(run.chronicle, def.reference, (m) => run.timeline.getStateAtMonth(m));
  const assignments = assignTargets(run, def.traceTargets);
  const { rows, summary } = score(observe(run, assignments, facts, def.traceTargets));
  return { def, run, config, facts, assignments, rows, summary };
}

export function measurePoint(overrides: Overrides): Metrics {
  const { def, run, config, facts, rows, summary } = scoreNationalPoint(overrides);
  const { start, end } = def.world.period as { start: [number, number]; end: [number, number] };
  const point = runPoint(def.world, config, start, end, SEED, AMPLITUDE);
  if (!isDeepStrictEqual(point.chronicle, run.chronicle)) throw new Error('runPoint と採点用の走行の年代記が一致しません');
  const passes = (id: string): boolean => {
    const row = rows.find((r) => r.id === id);
    if (!row) throw new Error(`${id} が背骨にありません`);
    return row.status === PASSED;
  };
  return {
    passed: summary.passed, total: rows.length,
    required: summary.required, requiredTotal: rows.filter((r) => r.required).length,
    spine13: passes('spine-13'), spine01: passes('spine-01'),
    facts: Object.values(facts).filter(Boolean).length, factsTotal: Object.keys(facts).length,
    unhistorical: historyDeviations(run, def.reference, def.registry, def.traceTargets)
      .filter((d) => d.rank[0] === UNHISTORICAL_LAYER).length,
    headDeaths: point.headDeaths,
  };
}

/** 小さいほど上位: spine-13 → spine-01 → 必須の合格数 → 背骨の合格数 → 史実にない大事件の少なさ。 */
const rankKey = (m: Metrics): number[] => [-Number(m.spine13), -Number(m.spine01), -m.required, -m.passed, m.unhistorical];

function compareMetrics(a: Metrics | null, b: Metrics | null): number {
  if (!a || !b) return Number(!a) - Number(!b); // 測れなかった行は最後
  const [x, y] = [rankKey(a), rankKey(b)];
  const i = x.findIndex((v, n) => v !== y[n]);
  return i < 0 ? 0 : x[i] - y[i];
}

/** 並べ替えて順位を付ける。物差しがすべて同じ行は同順位で、入力順に置く。 */
export function rankRows(rows: SweepRow[]): { rank: number; row: SweepRow }[] {
  const sorted = [...rows].sort((a, b) => compareMetrics(a.metrics, b.metrics) || a.index - b.index);
  return sorted.map((row) => ({ rank: 1 + sorted.findIndex((r) => compareMetrics(r.metrics, row.metrics) === 0), row }));
}

const inputPath = (name: string) => fileURLToPath(new URL(`../../data/${name}`, import.meta.url));

export function nationalFingerprints() {
  return inputHashes(Object.fromEntries(INPUTS.map((name) => [name, inputPath(name)])));
}

function measure(points: Overrides[], shard: string): Report {
  const [index, count] = shard.split('/').map(Number);
  if (!Number.isInteger(index) || !Number.isInteger(count) || index < 1 || index > count) throw new Error(`bad --shard: ${shard}`);
  points.forEach(resolveConfig);
  return {
    conditions: { world: WORLD_ID, rule_version: RULE_VERSION, seed: SEED, amplitude: AMPLITUDE,
      fingerprints: nationalFingerprints(), points },
    rows: points.map((overrides, i) => ({ index: i, overrides })).filter(({ index: i }) => i % count === index - 1)
      .map((row): SweepRow => {
        try {
          return { ...row, metrics: measurePoint(row.overrides) };
        } catch (error) {
          // 1点の破綻で残りの計測を捨てない。行に残し、終了コードで知らせる
          return { ...row, metrics: null, error: error instanceof Error ? error.message : String(error) };
        }
      }),
  };
}

export function merge(reports: Report[]): Report {
  const [first, ...rest] = reports;
  if (rest.some((r) => !isDeepStrictEqual(r.conditions, first.conditions))) throw new Error('shards differ in conditions');
  const rows = reports.flatMap((r) => r.rows).sort((a, b) => a.index - b.index);
  if (!isDeepStrictEqual(rows.map((r) => r.index), first.conditions.points.map((_, i) => i))) {
    throw new Error(`shards do not cover the points exactly once: ${rows.map((r) => r.index).join(',')}`);
  }
  return { ...first, rows };
}

const mark = (ok: boolean) => (ok ? '合格' : '不合格');
const label = (row: SweepRow) => (row.index === 0 ? '現行既定'
  : Object.entries(row.overrides).map(([key, value]) => `${key}=${JSON.stringify(value)}`).join(' ') || '（上書きなし）');

export function render({ conditions: c, rows }: Report): string {
  return `${[
    `世界 \`${c.world}\`、\`RULE_VERSION\` \`${c.rule_version}\`、シード ${c.seed}、振幅 ${c.amplitude}、介入なし。${rows.length} / ${c.points.length} 点。`,
    '順位は spine-13 → spine-01 → 必須の合格数 → 背骨の合格数 → 史実にない大事件の少なさ。当主の戦死は順位に使わない（形式上の当主だけを数える。1560年の今川の当主は氏真なので、義元の戦死は載らない）。', '',
    ...table(['順位', '上書き', 'spine-13（信長の期末生存）', 'spine-01（桶狭間）', '必須', '背骨', '参照事実', '史実にない大事件', '当主の戦死'],
      rankRows(rows).map(({ rank, row }) => {
        const m = row.metrics;
        const cells = m ? [mark(m.spine13), mark(m.spine01), `${m.required}/${m.requiredTotal}`, `${m.passed}/${m.total}`,
          `${m.facts}/${m.factsTotal}`, m.unhistorical, m.headDeaths.join(', ') || '-']
          : [`測定失敗: ${row.error}`, '-', '-', '-', '-', '-', '-'];
        return [m ? rank : '-', label(row), ...cells].map((v) => String(v).replace(/\|/g, '\\|').replace(/\s*\n\s*/g, ' '));
      })),
  ].join('\n')}\n`;
}

export function main(argv: string[]): void {
  const { values } = parseArgs({
    args: argv,
    options: {
      input: { type: 'string' }, shard: { type: 'string' }, merge: { type: 'string' },
      'out-json': { type: 'string' }, 'out-md': { type: 'string' },
    },
  });
  if ((values.input === undefined) === (values.merge === undefined)) throw new Error('--input か --merge のどちらかを指定してください');
  if (values.merge !== undefined && values.shard !== undefined) throw new Error('--merge と --shard は同時に使えません');
  const report = values.merge !== undefined
    ? merge(values.merge.split(',').map((path) => readJson(userPath(path)) as Report))
    : measure(expandInput(readJson(userPath(values.input!))), values.shard ?? '1/1');
  emit(report, render(report), values['out-json'], values['out-md']);
  if (report.rows.some((row) => !row.metrics)) process.exitCode = 1;
}
