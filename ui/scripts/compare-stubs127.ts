/**
 * Issue #127 P3 / Issue #90 V6: 全国の仮置きや仮勢力の当主追加が、既存世界の結果を変えないことを確かめる。
 * 基準ルートと候補ルートの全国版入力を、振幅 × シードごとに走らせ、
 * (a) 全地域（基準の地域集合）の月末 controller/occupier と全勢力（基準の勢力集合）の月末 status/head、
 * (b) 年代記の全文、(c) 命名の結果、(d) 不変条件違反による中断有無、を突き合わせる。
 * --expect-head <fid>=<head>[,...] を指定すると、その勢力の head だけは「基準が null、候補が指定当主」として照合する
 * （status を含む他の項目は全勢力で一致を要求。引数なしの比較内容は不変）。
 * 使い方: node scripts/run-ts.mjs scripts/compare-stubs127.ts <baseline_root> <candidate_root> [--amplitudes 0] [--seeds 0:20] [--expect-head mori=mori-takamoto,amago=amago-haruhisa]
 * 出力は JSON Lines。末尾の summary 行の mismatches === 0 かつ aborted_runs === 0 で合格。
 */
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { type State } from '../src/engine/incident/index';
import { runWithNaming, type IntegrationResult } from '../src/engine/integration/runner';
import { buildRegistry, mergePatternData } from '../src/engine/naming/index';
import { intList, readJson } from './cli-common';

export interface MonthProjection {
  regions: [string, string | null, string | null][];
  factions: [string, string, string | null][];
  persons?: [string, boolean, string | null, string][];
}

export interface CompareOptions {
  expectedHeads?: Record<string, string>;
  excludeFactions?: string[];
  excludePersons?: string[];
  includePersons?: boolean;
  persons?: string[];
}

export interface RunComparison {
  projection_hash: string;
  projectionSame: boolean;
  chronicleSame: boolean;
  namingSame: boolean;
  aborted: [boolean, boolean];
  abortedAny: boolean;
  ok: boolean;
  first_diff_month: number | null;
  first_diff: { baseline: MonthProjection; candidate: MonthProjection } | null;
  chronicle_len: [number, number];
  excluded_count: number;
  excluded_by_kind: Record<string, number>;
  excluded_cross_refs: number;
}

function load(root: string) {
  const read = (name: string) => readJson(resolve(root, 'data', name + '.json'));
  return {
    world: read('national/world_1560') as State,
    registry: buildRegistry(mergePatternData(read('patterns/s0_patterns'), read('national/patterns'))),
  };
}

const sha = (v: unknown) => createHash('sha256').update(JSON.stringify(v)).digest('hex').slice(0, 16);

/** --expect-head のパース（例: "mori=mori-takamoto,amago=amago-haruhisa"） */
export function parseExpectedHeads(raw: string | null): Record<string, string> {
  if (!raw) return {};
  const result: Record<string, string> = {};
  for (const token of raw.split(',').map((s) => s.trim()).filter(Boolean)) {
    const eq = token.indexOf('=');
    if (eq <= 0 || eq === token.length - 1) throw new Error(`invalid --expect-head entry: ${token}`);
    result[token.slice(0, eq).trim()] = token.slice(eq + 1).trim();
  }
  return result;
}

/** 既存の地域・勢力（任意で既存人物）だけを射影した月ごとの状態 */
export function projection(
  run: IntegrationResult,
  regions: string[],
  factions: string[],
  persons?: string[],
): Record<number, MonthProjection> {
  const months: Record<number, MonthProjection> = {};
  for (let m = run.first; m <= run.last; m++) {
    const s = run.timeline.getStateAtMonth(m);
    const entry: MonthProjection = {
      regions: regions.map((id) => [id, s.regions[id].controller, s.regions[id].occupier]),
      factions: factions.map((id) => [id, s.factions[id].status, s.factions[id].head]),
    };
    if (persons && persons.length > 0) {
      entry.persons = persons.map((id) => {
        const p = s.persons[id];
        return [id, Boolean(p.alive), p.faction ?? null, p.role];
      });
    }
    months[m] = entry;
  }
  return months;
}

/** 1か月分の射影比較。expectedHeads 指定勢力だけは「基準 null・候補 指定当主」で照合し、status や他勢力・地域・人物は完全一致を要求する */
export function monthProjectionMatches(
  baseMonth: MonthProjection,
  candMonth: MonthProjection,
  expectedHeads: Record<string, string> = {},
): boolean {
  if (sha(baseMonth.regions) !== sha(candMonth.regions)) return false;
  if (baseMonth.persons !== undefined || candMonth.persons !== undefined) {
    if (sha(baseMonth.persons ?? []) !== sha(candMonth.persons ?? [])) return false;
  }
  if (baseMonth.factions.length !== candMonth.factions.length) return false;
  for (let i = 0; i < baseMonth.factions.length; i++) {
    const [bfid, bStatus, bHead] = baseMonth.factions[i];
    const [cfid, cStatus, cHead] = candMonth.factions[i];
    if (bfid !== cfid || bStatus !== cStatus) return false;
    if (Object.prototype.hasOwnProperty.call(expectedHeads, bfid)) {
      if (bHead !== null || cHead !== expectedHeads[bfid]) return false;
    } else if (bHead !== cHead) {
      return false;
    }
  }
  return true;
}

const INCIDENT_ID_RE = /inc-\d+-\d{4}/g;

function remapIncidentIds(value: unknown, idMap: Map<string, string>): unknown {
  if (typeof value === 'string') {
    return value.replace(INCIDENT_ID_RE, (m) => idMap.get(m) ?? m);
  }
  if (Array.isArray(value)) return value.map((v) => remapIncidentIds(v, idMap));
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) out[k] = remapIncidentIds(v, idMap);
    return out;
  }
  return value;
}

function roleValues(roles: Record<string, unknown> | undefined): string[] {
  if (!roles) return [];
  const vals: string[] = [];
  for (const v of Object.values(roles)) {
    if (typeof v === 'string') vals.push(v);
    else if (Array.isArray(v)) for (const x of v) if (typeof x === 'string') vals.push(x);
  }
  return vals;
}

/** 追加勢力の出来事を除外し、残りの出来事の通し番号を月ごとに振り直す。 */
export function filterAndRenumberChronicle(
  chronicle: any[],
  matches: any[],
  excludeFactions: Set<string>,
  excludePersons: Set<string>,
) {
  if (excludeFactions.size === 0 && excludePersons.size === 0) {
    return {
      chronicle,
      matches,
      excludedCount: 0,
      excludedByKind: {} as Record<string, number>,
      excludedCrossRefs: 0,
    };
  }
  const excludedIds = new Set<string>();
  const excludedByKind: Record<string, number> = {};
  let excludedCrossRefs = 0;
  const kept: any[] = [];

  for (const inc of chronicle) {
    const vals = roleValues(inc.roles);
    const touchesExcluded = vals.some((v) => excludeFactions.has(v) || excludePersons.has(v));
    if (touchesExcluded) {
      excludedIds.add(inc.incident_id);
      const reason = inc.outcome?.reason ? `:${inc.outcome.reason}` : '';
      const key = `${inc.kind}${reason}`;
      excludedByKind[key] = (excludedByKind[key] ?? 0) + 1;
      const hasOtherVal = vals.some((v) => !excludeFactions.has(v) && !excludePersons.has(v));
      const hasRegion = inc.region_id !== null && inc.region_id !== undefined;
      if (hasOtherVal || hasRegion) excludedCrossRefs++;
    } else {
      kept.push(inc);
    }
  }

  let seq = 0;
  const idMap = new Map<string, string>();
  for (const inc of kept) {
    seq++;
    idMap.set(inc.incident_id, `inc-${inc.month_index}-${String(seq).padStart(4, '0')}`);
  }
  const renumberedChronicle = kept.map((inc) => remapIncidentIds(inc, idMap));
  const filteredMatches = matches
    .filter((m) => !excludedIds.has(m.primary_incident_id)
      && !(m.candidate_incident_ids ?? []).some((id: string) => excludedIds.has(id)))
    .map((m) => remapIncidentIds(m, idMap));
  return {
    chronicle: renumberedChronicle,
    matches: filteredMatches,
    excludedCount: excludedIds.size,
    excludedByKind,
    excludedCrossRefs,
  };
}

export function compareRuns(
  baseline: IntegrationResult,
  candidate: IntegrationResult,
  regions: string[],
  factions: string[],
  expectedHeadsOrOpts: Record<string, string> | CompareOptions = {},
): RunComparison {
  const isOpts = (v: unknown): v is CompareOptions =>
    Boolean(v && typeof v === 'object' && (
      'expectedHeads' in v || 'excludeFactions' in v || 'excludePersons' in v || 'includePersons' in v || 'persons' in v
    ));
  const opts: CompareOptions = isOpts(expectedHeadsOrOpts)
    ? expectedHeadsOrOpts
    : { expectedHeads: expectedHeadsOrOpts as Record<string, string> };
  const expectedHeads = opts.expectedHeads ?? {};
  const personList = opts.includePersons ? (opts.persons ?? []) : undefined;

  const pl = projection(baseline, regions, factions, personList);
  const pr = projection(candidate, regions, factions, personList);
  const baseMonths = Object.keys(pl);
  const candMonths = Object.keys(pr);
  const monthsEqualLen = baseMonths.length === candMonths.length;
  const firstDiff = baseMonths.find((m) => {
    const bm = pl[Number(m)];
    const cm = pr[Number(m)];
    return cm === undefined || !monthProjectionMatches(bm, cm, expectedHeads);
  }) ?? (monthsEqualLen ? undefined : candMonths.find((m) => pl[Number(m)] === undefined));

  const filtered = filterAndRenumberChronicle(
    candidate.chronicle,
    candidate.namingReport?.matches ?? [],
    new Set(opts.excludeFactions ?? []),
    new Set(opts.excludePersons ?? []),
  );
  const chronicleSame = JSON.stringify(baseline.chronicle) === JSON.stringify(filtered.chronicle);
  const namingSame = JSON.stringify(baseline.namingReport?.matches ?? []) === JSON.stringify(filtered.matches);
  const projectionSame = firstDiff === undefined && monthsEqualLen;
  const aborted: [boolean, boolean] = [
    Boolean(baseline.abortedOnInvariantViolation),
    Boolean(candidate.abortedOnInvariantViolation),
  ];
  const abortedAny = aborted[0] || aborted[1];
  const ok = chronicleSame && namingSame && projectionSame && !abortedAny;
  return {
    projection_hash: sha(pl),
    projectionSame,
    chronicleSame,
    namingSame,
    aborted,
    abortedAny,
    ok,
    first_diff_month: firstDiff === undefined ? null : Number(firstDiff),
    first_diff: firstDiff === undefined ? null : { baseline: pl[Number(firstDiff)], candidate: pr[Number(firstDiff)] },
    chronicle_len: [baseline.chronicle.length, candidate.chronicle.length],
    excluded_count: filtered.excludedCount,
    excluded_by_kind: filtered.excludedByKind,
    excluded_cross_refs: filtered.excludedCrossRefs,
  };
}

const opt = (rest: string[], name: string, dflt: string | null) => {
  const i = rest.indexOf(name);
  return i >= 0 ? rest[i + 1] : dflt;
};

export function main(argv: string[]): void {
  const [baseRoot, candRoot, ...rest] = argv;
  const amplitudes = intList(opt(rest, '--amplitudes', '0')!);
  const seeds = intList(opt(rest, '--seeds', '0:20')!);
  const expectedHeads = parseExpectedHeads(opt(rest, '--expect-head', null));
  const excludeFactions = (opt(rest, '--exclude-factions', '') ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  const includePersons = rest.includes('--include-persons');
  const base = load(baseRoot);
  const cand = load(candRoot);
  const regions = Object.keys(base.world.regions);
  const factions = Object.keys(base.world.factions);
  const persons = Object.keys(base.world.persons);
  const excludeFactionSet = new Set(excludeFactions);
  const excludePersons = Object.entries(cand.world.persons)
    .filter(([, p]) => p.faction !== null && excludeFactionSet.has(p.faction))
    .map(([id]) => id);
  const go = (input: ReturnType<typeof load>, worldSeed: number, amplitude: number) =>
    runWithNaming(structuredClone(input.world) as State, {
      worldSeed, amplitude, registry: input.registry, captureEveryMonth: true, catchInvariantErrors: true,
    });

  let runs = 0;
  let mismatches = 0;
  let abortedRuns = 0;
  let excludedTotal = 0;
  let excludedCrossRefsTotal = 0;
  const excludedByKindTotal: Record<string, number> = {};
  for (const amplitude of amplitudes) {
    for (const seed of seeds) {
      const l = go(base, seed, amplitude);
      const r = go(cand, seed, amplitude);
      const cmp = compareRuns(l, r, regions, factions, {
        expectedHeads, excludeFactions, excludePersons, includePersons, persons,
      });
      runs++;
      if (cmp.abortedAny) abortedRuns++;
      if (!cmp.ok) mismatches++;
      excludedTotal += cmp.excluded_count;
      excludedCrossRefsTotal += cmp.excluded_cross_refs;
      for (const [k, v] of Object.entries(cmp.excluded_by_kind)) {
        excludedByKindTotal[k] = (excludedByKindTotal[k] ?? 0) + v;
      }
      console.log(JSON.stringify({
        kind: 'run', amplitude, seed,
        projection_hash: cmp.projection_hash,
        projectionSame: cmp.projectionSame,
        chronicleSame: cmp.chronicleSame,
        namingSame: cmp.namingSame,
        first_diff_month: cmp.first_diff_month,
        first_diff: cmp.first_diff,
        chronicle_len: cmp.chronicle_len,
        aborted: cmp.aborted,
        excluded_count: cmp.excluded_count,
        excluded_by_kind: cmp.excluded_by_kind,
        excluded_cross_refs: cmp.excluded_cross_refs,
      }));
    }
  }
  console.log(JSON.stringify({
    kind: 'summary',
    runs,
    expected_runs: amplitudes.length * seeds.length,
    mismatches,
    aborted_runs: abortedRuns,
    excluded_total: excludedTotal,
    excluded_by_kind: excludedByKindTotal,
    excluded_cross_refs: excludedCrossRefsTotal,
  }));
}
