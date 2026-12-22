/**
 * 感度（勾配）の計測（Issue #133、DESIGN_11 §11-73）。入力を一段ずつ動かした走行を組で比べ、
 * margin の差・閾値越え・大変化と、その間の因果の連鎖を調べる。観測だけに使い、合否には使わない。
 */
import {
  IncidentConfig, isCollapsed, monthIndex, type ConfigValues, type Incident, type State,
} from '../incident/index.ts';
import { indexMargins, marginCollector, type MarginRecord } from './margins.ts';
import { runWithNaming } from './runner.ts';

export type CaseInput =
  | { type: 'stat'; person: string; stat: string }
  | { type: 'config'; key: string };

/** 注目する判定。指定した欄が一致する記録を見る（kind "*" はその月の全記録）。 */
export interface Watch {
  kind: string;
  month: [number, number];
  faction?: string;
  person?: string;
  target?: string;
}

export interface SensitivityCase {
  id: string;
  label: string;
  input: CaseInput;
  step: number;
  watch: Watch;
  /** 入力を上げたとき、注目する margin が動くと予想する向き。"0" は不変。 */
  expected: '+' | '-' | '0';
  prior_observation: 'national' | 'vertical_only' | 'none';
}

export interface CaseFile {
  schema: 'history-sim.sensitivity-cases/1';
  world: string;
  start: [number, number];
  end: [number, number];
  seed: number;
  amplitude: number;
  steps: number[];
  cases: SensitivityCase[];
}

const CONFIG_DEFAULTS = new IncidentConfig() as unknown as Record<string, unknown>;

/** 重複ID・存在しない人物や能力や設定キー・整数でない幅を拒否する。 */
export function validateCaseFile(file: CaseFile, world: State): void {
  const fail = (message: string) => { throw new Error(`sensitivity cases: ${message}`); };
  if (file.schema !== 'history-sim.sensitivity-cases/1') fail(`unknown schema ${file.schema}`);
  if (file.amplitude !== 0) fail('amplitude must be 0');
  if (!file.steps.every(Number.isInteger) || !file.steps.includes(0)) fail('steps must be integers including 0');
  const ids = new Set<string>();
  for (const c of file.cases) {
    if (ids.has(c.id)) fail(`duplicate case id ${c.id}`);
    ids.add(c.id);
    if (!Number.isInteger(c.step) || c.step <= 0) fail(`${c.id}: step must be a positive integer`);
    if (c.input.type === 'stat') {
      if (!Object.hasOwn(world.persons, c.input.person)) fail(`${c.id}: unknown person ${c.input.person}`);
      if (!Object.hasOwn(world.persons[c.input.person].stats ?? {}, c.input.stat)) fail(`${c.id}: unknown stat ${c.input.stat}`);
    } else if (typeof CONFIG_DEFAULTS[c.input.key] !== 'number' || !Object.hasOwn(CONFIG_DEFAULTS, c.input.key)) {
      fail(`${c.id}: unknown numeric config key ${c.input.key}`);
    }
  }
}

export interface PointSetup {
  value: number;
  world: State;
  config: Partial<ConfigValues>;
}

/** 基準値に k 段を足した入力を作る。元の世界と設定は書き換えない。範囲外は丸めず null。 */
export function pointSetup(world: State, baseConfig: Partial<ConfigValues>, input: CaseInput, step: number, k: number):
  PointSetup | { value: number; world: null } {
  if (input.type === 'stat') {
    const value = world.persons[input.person].stats[input.stat] + k * step;
    if (value < 0 || value > 100) return { value, world: null };
    const changed = structuredClone(world);
    changed.persons[input.person].stats[input.stat] = value;
    return { value, world: changed, config: { ...baseConfig } };
  }
  const base = (new IncidentConfig(baseConfig) as unknown as Record<string, number>)[input.key];
  const value = base + k * step;
  if (value < 0) return { value, world: null };
  return { value, world, config: { ...baseConfig, [input.key]: value } };
}

export interface PointRun {
  margins: MarginRecord[];
  chronicle: Incident[];
  /** 月番号 → 地域 → 支配者。 */
  control: Record<number, Record<string, string | null>>;
  /** 断絶・崩壊した勢力。 */
  gone: string[];
  /** 当主の戦死・謀反死。 */
  headDeaths: string[];
}

const VIOLENT = ['battle', 'wipeout', 'lord_killed', 'rebellion'];

export function runPoint(world: State, config: Partial<ConfigValues>, start: [number, number], end: [number, number],
  seed = 0, amplitude = 0): PointRun {
  const collector = marginCollector();
  const result = runWithNaming(world, {
    worldSeed: seed, amplitude, config: new IncidentConfig(config), enableNaming: false, captureStateHashes: false,
    start, end, configureEngine: collector.attach,
  });
  const state = result.state;
  return {
    margins: collector.records(),
    chronicle: result.chronicle,
    control: Object.fromEntries(Object.entries(result.seriesStates).map(([month, s]) =>
      [month, Object.fromEntries(Object.entries(s.regions).map(([rid, r]) => [rid, r.controller]))])),
    gone: Object.keys(state.factions).filter((f) => !state.factions[f].exists || isCollapsed(state, f)).sort(),
    headDeaths: result.chronicle.filter((e) => e.kind === 'person_died' && VIOLENT.includes(e.outcome.reason as string)
      && e.state_diffs.some((d) => d.path === `persons.${e.roles.person}.role` && d.after === 'former_head'))
      .map((e) => e.roles.person as string).sort(),
  };
}

// ---------------------------------------------------------------- 比較

/** 出来事の列の照合に使う形: 月・種別・地域・役割・結果の区分（数値は含めない）。 */
const eventSignature = (e: Incident): string => JSON.stringify([
  e.month_index, e.kind, e.region_id, e.roles,
  Object.entries(e.outcome).filter(([, v]) => typeof v === 'string' || typeof v === 'boolean').sort(),
]);

/** 出来事の列が最初に食い違う月。一致していれば null。 */
export function divergenceMonth(a: Incident[], b: Incident[]): number | null {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const x = a[i];
    const y = b[i];
    if (!x || !y) return (x ?? y).month_index;
    if (eventSignature(x) !== eventSignature(y)) return Math.min(x.month_index, y.month_index);
  }
  return null;
}

export interface Crossing {
  type: 'sign' | 'choice';
  a: MarginRecord;
  b: MarginRecord;
}

export function thresholdCrossings(a: MarginRecord[], b: MarginRecord[], until: number | null): Crossing[] {
  const right = indexMargins(b);
  const out: Crossing[] = [];
  for (const [key, x] of indexMargins(a)) {
    const y = right.get(key);
    if (!y || (until !== null && x.month > until)) continue;
    if (x.kind === 'invade_rank') {
      if (x.choice !== y.choice) out.push({ type: 'choice', a: x, b: y });
    } else if (x.value !== null && y.value !== null && (x.value >= 0) !== (y.value >= 0)) {
      out.push({ type: 'sign', a: x, b: y });
    }
  }
  return out;
}

const roleValues = (e: Incident): string[] => Object.values(e.roles).flat().filter((v): v is string => typeof v === 'string');

/** 閾値越えの判定が、この出来事に現れたか。 */
function emergesAs(r: MarginRecord, e: Incident): boolean {
  if (e.month_index !== r.month) return false;
  if (r.campaign) return e.campaign_id === r.campaign;
  const roles = roleValues(e);
  const factions = r.faction?.split('+') ?? [];
  const about = factions.every((f) => roles.includes(f));
  switch (r.kind) {
    case 'invade':
    case 'invade_rank':
    case 'launch_gate':
      return ['invasion_launched', 'intent_rejected', 'battle'].includes(e.kind) && e.roles.attacker === r.faction
        && (!r.target || e.region_id === r.target);
    case 'alliance':
    case 'alliance_accept':
      return e.kind.startsWith('alliance_') && about;
    case 'intrigue':
    case 'intrigue_result':
      return e.kind.startsWith('intrigue_') && e.roles.actor === r.faction;
    case 'infiltration':
    case 'infiltration_expose':
      return e.kind.startsWith('infiltration_') && e.roles.actor === r.faction;
    case 'defection':
    case 'rebellion':
      return e.kind.startsWith(`${r.kind}_`) && roles.includes(r.person!);
    case 'lord_kill':
      return (e.kind === 'lord_killed' || e.kind === 'nominal_restrained') && roles.includes(r.person!);
    default:
      return false;
  }
}

const DIFF_SECTIONS = ['factions', 'persons', 'regions'];

/** 出来事の state_diffs が書いた勢力・地域・人物。 */
const writes = (e: Incident): string[] => e.state_diffs.map((d) => d.path.split('.'))
  .filter(([section]) => DIFF_SECTIONS.includes(section)).map(([, id]) => id);

/** 出来事の判定が使う勢力・地域・人物（役割・地域・出撃元）。 */
const uses = (e: Incident): string[] => [
  ...roleValues(e), ...(e.region_id ? [e.region_id] : []),
  ...(typeof e.pre_state_ref.origin === 'string' ? [e.pre_state_ref.origin] : []),
];

/** 通し番号を除いた全内容。相手の走行に同じものがある出来事は、差を伝えられない。 */
const fullSignature = (e: Incident): string => JSON.stringify([
  e.month_index, e.kind, e.region_id, e.campaign_id, e.roles, e.outcome, e.state_diffs,
]).replace(/inc-\d+-\d+/g, 'inc');

function differing(run: Incident[], other: Incident[]): Set<number> {
  const count = new Map<string, number>();
  for (const e of other) count.set(fullSignature(e), (count.get(fullSignature(e)) ?? 0) + 1);
  const out = new Set<number>();
  run.forEach((e, i) => {
    const key = fullSignature(e);
    const n = count.get(key) ?? 0;
    if (n > 0) count.set(key, n - 1);
    else out.add(i);
  });
  return out;
}

export type ReachedBy = 'causal' | 'state' | 'none';

export interface MajorChange {
  type: 'controller' | 'gone' | 'head_death';
  id: string;
  a: string | null;
  b: string | null;
}

/** seeds から過去へ、差のある出来事だけを辿って閾値越えの出来事に届くか。 */
function walks(run: Incident[], nodes: Set<number>, seeds: number[], crossings: MarginRecord[], viaState: boolean): boolean {
  const byId = new Map(run.map((e, i) => [e.incident_id, i]));
  const written = run.map((e) => new Set(writes(e)));
  const queue = seeds.filter((i) => nodes.has(i));
  const seen = new Set(queue);
  while (queue.length) {
    const i = queue.shift()!;
    const e = run[i];
    if (crossings.some((r) => emergesAs(r, e))) return true;
    const previous = e.causal_links.map((id) => byId.get(id)).filter((j): j is number => j !== undefined);
    const used = viaState ? uses(e) : [];
    for (let j = 0; j < i; j++) {
      if ((e.campaign_id && run[j].campaign_id === e.campaign_id) || used.some((id) => written[j].has(id))) previous.push(j);
    }
    for (const j of previous) {
      if (j < i && nodes.has(j) && !seen.has(j)) {
        seen.add(j);
        queue.push(j);
      }
    }
  }
  return false;
}

/**
 * 大変化の出来事（走行内で最後にそれを書いたもの）。勢力の崩壊は領地を失うことで起き、
 * factions の欄に書かれないので、その勢力が支配を得失した出来事も含める。
 */
function seedsOf(run: Incident[], change: MajorChange): number[] {
  const found = run.flatMap((e, i) => {
    if (change.type === 'head_death') return e.kind === 'person_died' && e.roles.person === change.id ? [i] : [];
    const hit = (d: Incident['state_diffs'][number]) => (change.type === 'controller'
      ? d.path === `regions.${change.id}.controller`
      : d.path === `factions.${change.id}.exists` || d.path === `factions.${change.id}.status`
        || (d.path.endsWith('.controller') && (d.before === change.id || d.after === change.id)));
    return e.state_diffs.some(hit) ? [i] : [];
  });
  return found.slice(-1);
}

export function majorChanges(a: PointRun, b: PointRun): MajorChange[] {
  const last = (run: PointRun) => run.control[Math.max(...Object.keys(run.control).map(Number))] ?? {};
  const [x, y] = [last(a), last(b)];
  const out: MajorChange[] = Object.keys(x).sort().filter((r) => x[r] !== y[r])
    .map((r) => ({ type: 'controller', id: r, a: x[r], b: y[r] }));
  for (const [type, left, right] of [['gone', a.gone, b.gone], ['head_death', a.headDeaths, b.headDeaths]] as const) {
    for (const id of [...new Set([...left, ...right])].sort()) {
      if (left.includes(id) !== right.includes(id)) {
        out.push({ type, id, a: left.includes(id) ? 'yes' : null, b: right.includes(id) ? 'yes' : null });
      }
    }
  }
  return out;
}

export type Verdict = 'no_major_change' | 'explained' | 'explained_via_state' | 'cliff_candidate';

export interface PairComparison {
  divergence: number | null;
  /** 幹と分岐月の判定で、両方に値があるもの・そのうち値が変わったもの・片方にしか無いもの。 */
  margins: { compared: number; changed: number; one_sided: number; confounded: number };
  crossings: { type: Crossing['type']; kind: string; item: string; month: number; faction: string | null;
    person?: string; target?: string; origin?: string; a: number | string | null; b: number | string | null }[];
  major: (MajorChange & { reached: ReachedBy })[];
  control_region_months: number;
  verdict: Verdict;
}

export function comparePoints(a: PointRun, b: PointRun): PairComparison {
  const divergence = divergenceMonth(a.chronicle, b.chronicle);
  const margins = { compared: 0, changed: 0, one_sided: 0, confounded: 0 };
  const left = indexMargins(a.margins);
  const right = indexMargins(b.margins);
  for (const key of new Set([...left.keys(), ...right.keys()])) {
    const x = left.get(key);
    const y = right.get(key);
    if (divergence !== null && (x ?? y)!.month > divergence) margins.confounded += 1;
    else if (!x || !y) margins.one_sided += 1;
    else if (x.value !== null && y.value !== null) {
      margins.compared += 1;
      if (x.value !== y.value) margins.changed += 1;
    }
  }

  const crossings = thresholdCrossings(a.margins, b.margins, divergence);
  const records = crossings.flatMap((c) => [c.a, c.b]);
  const nodesA = differing(a.chronicle, b.chronicle);
  const nodesB = differing(b.chronicle, a.chronicle);
  const reaches = (change: MajorChange, viaState: boolean) =>
    walks(a.chronicle, nodesA, seedsOf(a.chronicle, change), records, viaState)
    || walks(b.chronicle, nodesB, seedsOf(b.chronicle, change), records, viaState);
  const major = majorChanges(a, b).map((change) => ({
    ...change,
    reached: (reaches(change, false) ? 'causal' : reaches(change, true) ? 'state' : 'none') as ReachedBy,
  }));

  let months = 0;
  for (const [month, regions] of Object.entries(a.control)) {
    for (const [rid, holder] of Object.entries(regions)) if (b.control[Number(month)]?.[rid] !== holder) months += 1;
  }

  const verdict: Verdict = !major.length ? 'no_major_change'
    : major.some((m) => m.reached === 'none') ? 'cliff_candidate'
      : major.some((m) => m.reached === 'state') ? 'explained_via_state' : 'explained';
  return {
    divergence,
    margins,
    crossings: crossings.map(({ type, a: x, b: y }) => ({
      type, kind: x.kind, item: x.item, month: x.month, faction: x.faction,
      ...(x.person ? { person: x.person } : {}), ...(x.target ? { target: x.target } : {}),
      ...(x.origin ? { origin: x.origin } : {}),
      a: type === 'choice' ? x.choice! : x.value, b: type === 'choice' ? y.choice! : y.value,
    })),
    major,
    control_region_months: months,
    verdict,
  };
}

// ---------------------------------------------------------------- ケースの実行

export function watched(run: PointRun, watch: Watch): MarginRecord[] {
  const month = monthIndex(...watch.month);
  return run.margins.filter((r) => r.month === month && (watch.kind === '*' || r.kind === watch.kind)
    && (['faction', 'person', 'target'] as const).every((k) => watch[k] === undefined || r[k] === watch[k]));
}

export interface PointResult {
  k: number;
  input: number;
  status: 'ok' | 'out_of_range';
  /** 注目する margin。複数の起点がある判定は最大値。記録が無ければ null。 */
  value: number | null;
  /** 注目する人物が、その月までに死んだか。 */
  died?: boolean;
  /** kind "*" の場合: 基準点と値が違う（片方にしか無い場合を含む）記録の数と、その月の記録の総数。 */
  changed_from_base?: number;
  records?: number;
}

export interface CaseResult {
  id: string;
  points: PointResult[];
  /** 隣り合う点の組。どちらかが範囲外なら持たない。 */
  pairs: ({ from: number; to: number } & PairComparison)[];
}

function pointResult(c: SensitivityCase, k: number, input: number, run: PointRun, base: PointRun): PointResult {
  const records = watched(run, c.watch);
  if (c.watch.kind === '*') {
    const x = indexMargins(watched(base, c.watch));
    const y = indexMargins(records);
    const changed = [...new Set([...x.keys(), ...y.keys()])]
      .filter((key) => x.get(key)?.value !== y.get(key)?.value || x.get(key)?.choice !== y.get(key)?.choice).length;
    return { k, input, status: 'ok', value: null, changed_from_base: changed, records: records.length };
  }
  const values = records.flatMap((r) => (r.value === null ? [] : [r.value]));
  const month = monthIndex(...c.watch.month);
  return {
    k, input, status: 'ok', value: values.length ? Math.max(...values) : null,
    ...(c.watch.person ? {
      died: run.chronicle.some((e) => e.kind === 'person_died' && e.roles.person === c.watch.person && e.month_index <= month),
    } : {}),
  };
}

export function runCase(file: CaseFile, c: SensitivityCase, world: State, baseConfig: Partial<ConfigValues>,
  base: PointRun): CaseResult {
  const steps = [...file.steps].sort((a, b) => a - b);
  const runs = steps.map((k) => {
    const setup = pointSetup(world, baseConfig, c.input, c.step, k);
    if (setup.world === null) return { k, input: setup.value, run: null };
    return {
      k, input: setup.value,
      run: k === 0 ? base : runPoint(setup.world, setup.config, file.start, file.end, file.seed, file.amplitude),
    };
  });
  return {
    id: c.id,
    points: runs.map(({ k, input, run }) =>
      run ? pointResult(c, k, input, run, base) : { k, input, status: 'out_of_range', value: null }),
    pairs: runs.slice(1).flatMap((next, i) => {
      const prev = runs[i];
      return prev.run && next.run ? [{ from: prev.k, to: next.k, ...comparePoints(prev.run, next.run) }] : [];
    }),
  };
}

/** 種類別の、margin の分布（0に近い判定がどれだけあるか）。単位は種類ごとに違う。 */
export function marginDistribution(records: MarginRecord[]) {
  const groups = new Map<string, MarginRecord[]>();
  for (const r of records) {
    const key = r.kind === 'launch_gate' || r.kind === 'occupation' || r.kind === 'intrigue_result' || r.kind === 'rebellion'
      ? `${r.kind}/${r.item}` : r.kind;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(r);
  }
  return [...groups.keys()].sort().map((kind) => {
    const all = groups.get(kind)!;
    const values = all.flatMap((r) => (r.value === null ? [] : [r.value])).sort((a, b) => a - b);
    const abs = values.map(Math.abs).sort((a, b) => a - b);
    return {
      kind, records: all.length, without_value: all.length - values.length,
      negative: values.filter((v) => v < 0).length, non_negative: values.filter((v) => v >= 0).length,
      within_5: abs.filter((v) => v <= 5).length, within_25: abs.filter((v) => v <= 25).length,
      median_abs: abs.length ? abs[Math.floor((abs.length - 1) / 2)] : null,
    };
  });
}
