/**
 * Issue #136 の検証（--parity / --golden-parity）と計測。
 *
 * 使い方:
 *   #222 では両方に --attrition を付ける（新しい重みだけを除外）。
 *   node scripts/run-ts.mjs scripts/measure-passability.ts --parity <base_root> <cand_root>
 *   node scripts/run-ts.mjs scripts/measure-passability.ts --golden-parity [--base <rev>]
 */
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual, parseArgs } from 'node:util';
import { createServer } from 'vite';
import { digest, GROUPS } from '../src/engine/golden/producers.ts';
import {
  IncidentConfig, IncidentEngine, monthIndex, validateInvariants,
  type ConfigValues, type Incident, type RouteGrade, type State,
} from '../src/engine/incident/index.ts';
import { invasionHistory } from '../src/engine/integration/invasions.ts';
import { runWithNaming } from '../src/engine/integration/runner.ts';
import { assignTargets, parseTraceTargets } from '../src/engine/integration/trace.ts';
import { buildRegistry, mergePatternData } from '../src/engine/naming/index.ts';
import { STUB_REGIONS } from '../src/data/stubs127.fixture.ts';
import { compareRuns } from './compare-stubs127.ts';
import { buildFixture } from './build-hojo-fixture.ts';

const UI_ROOT = fileURLToPath(new URL('..', import.meta.url));
const REPO_ROOT = resolve(UI_ROOT, '..');

export const BASE_REV_DEFAULT = 'f081d03f9e5812b950bfa74cfaa6c20a0371681e';

/**
 * この PR で追加する設定キーとその既定値。
 * 段ごとにここへ足し、照合時は「キーが存在し、値が既定と一致する」ことを確かめてから除く。
 */
export const ADDED_CONFIG_DEFAULTS: Record<string, unknown> = {
  PROVISIONAL_VACANCY_CLOSED: 0,
  ROUTE_PASSAGE_ENABLED: 0,
  ROUTE_TROOP_CAP: { highway: null, mountain_road: 600, trail: 250, no_route: 0, unknown: null },
  ROUTE_SUPPLY_PERCENT: { highway: 100, mountain_road: 140, trail: 200, unknown: 115 },
  ROUTE_HOLD_PERCENT: { highway: 100, mountain_road: 100, trail: 100, unknown: 100 },
  TARGET_RESOURCE_WEIGHT: 0,
  TARGET_POSITION_WEIGHT: 0,
  TARGET_COST_WEIGHT: 0,
  TARGET_VALUE_IN_THRESHOLD: 1,
};

const ATTRITION_DEFAULTS = { TARGET_ATTRITION_WEIGHT: 0 };

const PARITY_WORLDS = [
  ['national', 'data/national/world_1560.json'],
  ['owari', 'data/owari/world_1552.json'],
  ['okehazama', 'data/integration/okehazama_world.json'],
] as const;

const PARITY_AMPLITUDES = [0, 10, 20, 40] as const;
const PARITY_SEEDS = Array.from({ length: 20 }, (_, i) => i);

/** crossings を旧形式（障害の文字列。none と空表は省略）に揃え、provisional・appraised_kokudaka を除く。 */
export function normalizeStateForParity(state: any): any {
  const copy = structuredClone(state);
  if (copy && typeof copy === 'object' && copy.regions && typeof copy.regions === 'object') {
    for (const r of Object.values<any>(copy.regions)) {
      delete r.provisional;
      delete r.appraised_kokudaka;
      if (r.crossings && typeof r.crossings === 'object') {
        const next: Record<string, string> = {};
        for (const [nid, val] of Object.entries<any>(r.crossings)) {
          const obs = typeof val === 'object' && val !== null ? val.obstacle : val;
          if (obs !== 'none') next[nid] = obs;
        }
        if (Object.keys(next).length > 0) r.crossings = next;
        else delete r.crossings;
      }
    }
  }
  return copy;
}

/**
 * config から追加キーだけを除く。除く前に既定値との一致を確かめる。
 * requireAll=true（候補側）では、列挙したキーが欠けている場合もエラーにする。
 */
export function stripAddedConfigKeys(
  config: Record<string, unknown>,
  addedDefaults: Record<string, unknown>,
  requireAll = true,
): Record<string, unknown> {
  const copy: Record<string, unknown> = structuredClone(config);
  for (const [key, expected] of Object.entries(addedDefaults)) {
    if (!Object.hasOwn(copy, key)) {
      if (requireAll) throw new Error(`missing added config key: ${key}`);
      continue;
    }
    if (!isDeepStrictEqual(copy[key], expected)) {
      throw new Error(`added config key ${key} is not at default: got ${JSON.stringify(copy[key])}, expected ${JSON.stringify(expected)}`);
    }
    delete copy[key];
  }
  return copy;
}

/** terms の value・cost は +0 を検査し、#136 の比較に限り除く（-0 や非0はエラー）。 */
export function normalizeTermsForParity(terms: Record<string, number>, keep = false): Record<string, number> {
  const copy: Record<string, number> = { ...terms };
  for (const key of ['value', 'cost'] as const) {
    if (Object.hasOwn(copy, key)) {
      const v = copy[key];
      if (v !== 0 || Object.is(v, -0)) {
        throw new Error(`terms.${key} must be +0 when disabled, got ${Object.is(v, -0) ? '-0' : v}`);
      }
      if (!keep) delete copy[key];
    }
  }
  return copy;
}

export interface WorldRunResult {
  config: Record<string, unknown>;
  chronicle: unknown[];
  decision_log: unknown[];
  rng_counters: Record<string, number>;
  state: unknown;
  eval_terms?: { month: number; attacker: string; origin: string; target: string; terms: Record<string, number> }[];
}

export function normalizeWorldRun(
  res: WorldRunResult,
  addedDefaults: Record<string, unknown>,
  requireAddedKeys: boolean,
): Record<string, unknown> {
  const out: Record<string, unknown> = {
    config: stripAddedConfigKeys(res.config, addedDefaults, requireAddedKeys),
    chronicle: res.chronicle,
    decision_log: res.decision_log,
    rng_counters: res.rng_counters,
    state: normalizeStateForParity(res.state),
  };
  if (res.eval_terms !== undefined) {
    out.eval_terms = res.eval_terms.map((e) => ({
      ...e,
      terms: normalizeTermsForParity(e.terms, Object.hasOwn(addedDefaults, 'TARGET_ATTRITION_WEIGHT')),
    }));
  }
  return out;
}

export function normalizeFixtureRun(
  res: any,
  addedDefaults: Record<string, unknown>,
  requireAddedKeys: boolean,
): Record<string, unknown> {
  const copy = structuredClone(res);
  if (Array.isArray(copy.months)) {
    copy.months = copy.months.map((m: any) => ({
      month: m.month,
      state: normalizeStateForParity(m.state),
    }));
  }
  if (copy.snapshot) {
    copy.snapshot = {
      ...copy.snapshot,
      config: stripAddedConfigKeys(copy.snapshot.config, addedDefaults, requireAddedKeys),
      state: normalizeStateForParity(copy.snapshot.state),
    };
  }
  return copy;
}

export function compareNormalized(baseVal: unknown, candVal: unknown): boolean {
  return isDeepStrictEqual(baseVal, candVal);
}

/** golden 出力1件から snapshot.config の新設キーだけを除いてダイジェストを計算する。 */
export function stripGoldenOutput(
  output: unknown,
  addedDefaults: Record<string, unknown>,
): unknown {
  if (output !== null && typeof output === 'object' && 'snapshot' in output) {
    const rec = output as Record<string, unknown>;
    if (rec.snapshot !== null && typeof rec.snapshot === 'object') {
      const snap = rec.snapshot as Record<string, unknown>;
      return {
        ...rec,
        snapshot: {
          ...snap,
          config: stripAddedConfigKeys(snap.config as Record<string, unknown>, addedDefaults, true),
        },
      };
    }
  }
  return output;
}

export interface GoldenParityResult {
  ok: boolean;
  groups: Record<string, {
    expectedCount: number;
    actualCount: number;
    missingKeys: string[];
    extraKeys: string[];
    mismatches: { name: string; reason: string }[];
  }>;
}

export function checkGoldenParity(
  producers: Record<string, [string, () => unknown][]>,
  expectedGroups: Record<string, Record<string, string>>,
  addedDefaults: Record<string, unknown>,
): GoldenParityResult {
  const groups: GoldenParityResult['groups'] = {};
  let ok = true;
  for (const [groupName, cases] of Object.entries(producers)) {
    const expected = expectedGroups[groupName] ?? {};
    const expectedKeys = new Set(Object.keys(expected));
    const actualKeys = new Set(cases.map(([name]) => name));
    const missingKeys = [...expectedKeys].filter((k) => !actualKeys.has(k));
    const extraKeys = [...actualKeys].filter((k) => !expectedKeys.has(k));
    const mismatches: { name: string; reason: string }[] = [];
    for (const [name, produce] of cases) {
      if (!expectedKeys.has(name)) continue;
      try {
        const stripped = stripGoldenOutput(produce(), addedDefaults);
        const got = digest(stripped);
        if (got !== expected[name]) {
          mismatches.push({ name, reason: `digest mismatch: got ${got}, expected ${expected[name]}` });
        }
      } catch (err) {
        mismatches.push({ name, reason: err instanceof Error ? err.message : String(err) });
      }
    }
    if (missingKeys.length || extraKeys.length || mismatches.length) ok = false;
    groups[groupName] = {
      expectedCount: expectedKeys.size,
      actualCount: actualKeys.size,
      missingKeys,
      extraKeys,
      mismatches,
    };
  }
  return { ok, groups };
}

async function loadTree(repoRoot: string) {
  const uiRoot = resolve(repoRoot, 'ui');
  const server = await createServer({
    root: uiRoot,
    configFile: resolve(uiRoot, 'vite.config.ts'),
    appType: 'custom',
    logLevel: 'error',
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true, include: [] },
  });
  const incident = await server.ssrLoadModule(resolve(uiRoot, 'src/engine/incident/index.ts'));
  const incidentRuns = await server.ssrLoadModule(resolve(uiRoot, 'src/engine/golden/incidentRuns.ts'));
  return { server, incident, incidentRuns };
}

async function runParityShard(
  baseRoot: string,
  candRoot: string,
  shardIndex: number,
  shardTotal: number,
  defaults: Record<string, unknown>,
  baseDigests?: Record<string, string>,
): Promise<{
  worldChecked: number;
  runsChecked: number;
  mismatches: { scope: string; name: string; reason: string }[];
  recordedBaseDigests?: Record<string, string>;
}> {
  const base = baseDigests ? null : await loadTree(baseRoot);
  const sameTree = !baseDigests && resolve(baseRoot) === resolve(candRoot);
  const cand = sameTree ? base! : await loadTree(candRoot);
  const recordedBaseDigests: Record<string, string> = {};
  try {
    const mismatches: { scope: string; name: string; reason: string }[] = [];
    let worldChecked = 0;
    let taskIdx = 0;

    for (const [label, relPath] of PARITY_WORLDS) {
      const baseWorld = baseDigests ? null : JSON.parse(readFileSync(resolve(baseRoot, relPath), 'utf-8'));
      const candWorld = JSON.parse(readFileSync(resolve(candRoot, relPath), 'utf-8'));
      for (const amplitude of PARITY_AMPLITUDES) {
        for (const seed of PARITY_SEEDS) {
          if (taskIdx++ % shardTotal !== shardIndex) continue;
          const name = `${label} amp=${amplitude} seed=${seed}`;
          const cacheKey = `world:${name}`;
          const runOne = (mod: typeof cand.incident, w: unknown): WorldRunResult => {
            const engine = new mod.IncidentEngine(structuredClone(w), { worldSeed: seed, amplitude });
            const evalTerms: NonNullable<WorldRunResult['eval_terms']> = [];
            engine.ctx.invasionDecisionProbe = (ev: any) => {
              evalTerms.push({
                month: ev.month, attacker: ev.attacker, origin: ev.origin, target: ev.target,
                terms: structuredClone(ev.terms),
              });
            };
            engine.run();
            return {
              config: { ...engine.config },
              chronicle: engine.chronicle,
              decision_log: engine.decisionLog,
              rng_counters: engine.rngCounters,
              state: engine.state,
              eval_terms: evalTerms,
            };
          };
          try {
            const c = normalizeWorldRun(runOne(cand.incident, candWorld), defaults, !sameTree);
            if (baseDigests) {
              const got = digest(c);
              const exp = baseDigests[cacheKey];
              if (!exp || got !== exp) {
                mismatches.push({ scope: 'world', name, reason: `digest mismatch vs cached base (${got} != ${exp})` });
              }
            } else {
              const b = normalizeWorldRun(runOne(base!.incident, baseWorld), defaults, false);
              recordedBaseDigests[cacheKey] = digest(b);
              if (!compareNormalized(b, c)) {
                const fields = ['config', 'chronicle', 'decision_log', 'rng_counters', 'state', 'eval_terms']
                  .filter((f) => !compareNormalized(b[f], c[f]));
                mismatches.push({ scope: 'world', name, reason: `diff in: ${fields.join(', ')}` });
              }
            }
          } catch (err) {
            mismatches.push({ scope: 'world', name, reason: err instanceof Error ? err.message : String(err) });
          }
          worldChecked++;
        }
      }
    }

    const baseRuns: any[] | null = base ? base.incidentRuns.RUNS : null;
    const candRuns: any[] = cand.incidentRuns.RUNS;
    let runsChecked = 0;
    if (shardIndex === 0 && baseRuns && baseRuns.length !== candRuns.length) {
      mismatches.push({ scope: 'fixture_runs', name: 'count', reason: `base=${baseRuns.length} cand=${candRuns.length}` });
    }
    const count = baseRuns ? Math.min(baseRuns.length, candRuns.length) : candRuns.length;
    for (let i = 0; i < count; i++) {
      if (i % shardTotal !== shardIndex) continue;
      const cc = candRuns[i];
      const name = cc.name;
      const cacheKey = `run:${name}`;
      if (baseRuns && baseRuns[i].name !== cc.name) {
        mismatches.push({ scope: 'fixture_runs', name, reason: `name mismatch: ${baseRuns[i].name} vs ${cc.name}` });
        continue;
      }
      try {
        const c = normalizeFixtureRun(cand.incidentRuns.run(cc), defaults, !sameTree);
        if (baseDigests) {
          const got = digest(c);
          const exp = baseDigests[cacheKey];
          if (!exp || got !== exp) {
            mismatches.push({ scope: 'fixture_runs', name, reason: `digest mismatch vs cached base (${got} != ${exp})` });
          }
        } else {
          const b = normalizeFixtureRun(base!.incidentRuns.run(baseRuns![i]), defaults, false);
          recordedBaseDigests[cacheKey] = digest(b);
          if (!compareNormalized(b, c)) {
            const fields = ['months', 'error', 'chronicle', 'decision_log', 'rng_counters', 'next_incident_seq', 'snapshot']
              .filter((f) => !compareNormalized(b[f], c[f]));
            mismatches.push({ scope: 'fixture_runs', name, reason: `diff in: ${fields.join(', ')}` });
          }
        }
      } catch (err) {
        mismatches.push({ scope: 'fixture_runs', name, reason: err instanceof Error ? err.message : String(err) });
      }
      runsChecked++;
    }

    return { worldChecked, runsChecked, mismatches, ...(baseDigests ? {} : { recordedBaseDigests }) };
  } finally {
    if (base) await base.server.close();
    if (!sameTree) await cand.server.close();
  }
}

async function runParity(baseRoot: string, candRoot: string, jobs: number, defaults: Record<string, unknown>, shardArg?: string, baseCachePath?: string): Promise<void> {
  const existingCache = baseCachePath && existsSync(baseCachePath)
    ? JSON.parse(readFileSync(baseCachePath, 'utf-8')) as { baseRoot: string; digests: Record<string, string> }
    : null;
  const baseDigests = existingCache && resolve(existingCache.baseRoot) === resolve(baseRoot)
    ? existingCache.digests : undefined;

  if (shardArg) {
    const [idx, total] = shardArg.split('/').map(Number);
    const res = await runParityShard(baseRoot, candRoot, idx, total, defaults, baseDigests);
    console.log(JSON.stringify(res));
    return;
  }
  let worldChecked = 0;
  let runsChecked = 0;
  const mismatches: { scope: string; name: string; reason: string }[] = [];
  const mergedBaseDigests: Record<string, string> = {};
  if (jobs <= 1) {
    const res = await runParityShard(baseRoot, candRoot, 0, 1, defaults, baseDigests);
    worldChecked = res.worldChecked;
    runsChecked = res.runsChecked;
    mismatches.push(...res.mismatches);
    Object.assign(mergedBaseDigests, res.recordedBaseDigests ?? {});
  } else {
    const results = await Promise.all(Array.from({ length: jobs }, (_, idx) => new Promise<{
      worldChecked: number;
      runsChecked: number;
      mismatches: { scope: string; name: string; reason: string }[];
      recordedBaseDigests?: Record<string, string>;
    }>((res, rej) => {
      const args = [resolve(UI_ROOT, 'scripts/run-ts.mjs'), resolve(UI_ROOT, 'scripts/measure-passability.ts'),
        '--parity', baseRoot, candRoot, '--shard', `${idx}/${jobs}`];
      if (defaults === ATTRITION_DEFAULTS) args.push('--attrition');
      if (baseCachePath && baseDigests) args.push('--base-cache', baseCachePath);
      const child = spawn(process.execPath, args, { cwd: UI_ROOT, stdio: ['ignore', 'pipe', 'pipe'] });
      let out = '';
      let err = '';
      child.stdout.on('data', (d) => { out += d; });
      child.stderr.on('data', (d) => { err += d; });
      child.on('close', (code) => {
        if (code !== 0) return rej(new Error(`shard ${idx}/${jobs} failed (${code}): ${err}`));
        try {
          const lines = out.trim().split('\n');
          res(JSON.parse(lines[lines.length - 1]));
        } catch (e) {
          rej(new Error(`shard ${idx}/${jobs} bad JSON: ${out}\n${err}`));
        }
      });
    })));
    for (const r of results) {
      worldChecked += r.worldChecked;
      runsChecked += r.runsChecked;
      mismatches.push(...r.mismatches);
      Object.assign(mergedBaseDigests, r.recordedBaseDigests ?? {});
    }
  }
  if (baseCachePath && !baseDigests && mismatches.length === 0 && Object.keys(mergedBaseDigests).length > 0) {
    writeFileSync(baseCachePath, JSON.stringify({ baseRoot: resolve(baseRoot), digests: mergedBaseDigests }, null, 2) + '\n');
  }
  const summary = {
    mode: 'parity',
    base: resolve(baseRoot),
    cand: resolve(candRoot),
    usedBaseCache: Boolean(baseDigests),
    worldChecked,
    runsChecked,
    totalChecked: worldChecked + runsChecked,
    mismatchesCount: mismatches.length,
    mismatches: mismatches.slice(0, 20),
  };
  console.log(JSON.stringify(summary, null, 2));
  if (mismatches.length > 0) process.exitCode = 1;
}

function runGoldenParity(baseRev: string, defaults: Record<string, unknown>): void {
  const raw = execFileSync('git', ['show', `${baseRev}:ui/src/engine/golden/golden.json`], {
    cwd: REPO_ROOT,
    encoding: 'utf-8',
    maxBuffer: 20 * 1024 * 1024,
  });
  const expectedGolden = JSON.parse(raw) as {
    rule_version: string;
    groups: Record<string, Record<string, string>>;
  };
  const result = checkGoldenParity(
    {
      incident_runs: GROUPS.incident_runs,
      incident_sweep: GROUPS.incident_sweep,
    },
    expectedGolden.groups,
    defaults,
  );
  const summary = {
    mode: 'golden-parity',
    baseRev,
    expectedRuleVersion: expectedGolden.rule_version,
    addedConfigKeys: Object.keys(defaults),
    ok: result.ok,
    groups: Object.fromEntries(Object.entries(result.groups).map(([k, v]) => [k, {
      expectedCount: v.expectedCount,
      actualCount: v.actualCount,
      missingKeys: v.missingKeys.length,
      extraKeys: v.extraKeys.length,
      mismatchesCount: v.mismatches.length,
      mismatches: v.mismatches.slice(0, 10),
    }])),
  };
  console.log(JSON.stringify(summary, null, 2));
  if (!result.ok) process.exitCode = 1;
}

// ---------------------------------------------------------------- M1–M6 計測

const SETTSU_LOCAL = 'settsu_akutagawa';
const TAKEDA_WEST_SOUTH = ['mikawa', 'owari', 'mino', 'suruga'];
const ACCEPTED_END = monthIndex(1562, 12);
const FULL_END = monthIndex(1567, 12);
const FINAL_END = monthIndex(1573, 12);
const STUB_SET = new Set(STUB_REGIONS);

/** 除外中の4辺（摂津の2辺を除く）を世界へ復帰し、sources/terrain.json の passage 格を補う。 */
export function buildRestored4World(world: State): { world: State; restoredEdges: { edge: string; route: RouteGrade | 'unknown' }[] } {
  const s = structuredClone(world);
  const excluded = JSON.parse(readFileSync(resolve(REPO_ROOT, 'scripts/stubs/excluded_edges.json'), 'utf-8')) as { a: string; b: string }[];
  const terrain = JSON.parse(readFileSync(resolve(REPO_ROOT, 'data/national/sources/terrain.json'), 'utf-8')) as { records: any[] };
  const passageByEdge = new Map<string, RouteGrade>();
  for (const rec of terrain.records) {
    if (rec.kind === 'passage') passageByEdge.set(rec.id, rec.value);
  }
  const restoredEdges: { edge: string; route: RouteGrade | 'unknown' }[] = [];
  for (const { a, b } of excluded) {
    if (a === SETTSU_LOCAL || b === SETTSU_LOCAL) continue;
    const edgeId = [a, b].sort().join('~');
    const grade = passageByEdge.get(edgeId) ?? null;
    for (const [x, y] of [[a, b], [b, a]]) {
      if (!s.regions[x].neighbors.includes(y)) s.regions[x].neighbors.push(y);
      if (grade !== null) {
        s.regions[x].crossings ??= {};
        const cur = s.regions[x].crossings![y];
        const obs = typeof cur === 'object' && cur !== null ? cur.obstacle : (cur ?? 'none');
        s.regions[x].crossings![y] = { obstacle: obs, route: grade };
      }
    }
    restoredEdges.push({ edge: edgeId, route: grade ?? 'unknown' });
  }
  validateInvariants(s);
  return { world: s, restoredEdges };
}

interface MeasureRunMetrics {
  seed: number;
  amplitude: number;
  aborted: boolean;
  firstStubMonth: number | null;
  invadedStubs: string[];
  stubControllers1567: Record<string, string | null>;
  stubControllers1573: Record<string, string | null>;
  keyControllers1567: Record<string, string | null>;
  takedaWestSouth: boolean;
  launches: number;
  repeats: number;
  battles: number;
  headDeaths: number;
  routeUnknownLaunches: number;
  resourceUnknownLaunches: number;
  etsuzanLaunched: boolean;
  kawanakajimaLaunched: boolean;
}

function runMeasured(world: State, amplitude: number, seed: number, config: IncidentConfig): MeasureRunMetrics {
  const engine = new IncidentEngine(structuredClone(world), { worldSeed: seed, amplitude, config });
  let headDeaths = 0;
  engine.ctx.invasionProbe = (ev, st) => {
    if (ev.kind === 'death') {
      const fid = ev.record.roles.faction as string | null;
      const head = fid ? st.factions[fid]?.head : null;
      if (head && ev.record.roles.person === head) headDeaths += 1;
    }
  };
  let stubControllers1567: Record<string, string | null> = {};
  let keyControllers1567: Record<string, string | null> = {};
  let aborted = false;
  const start = monthIndex(1560, 5);
  for (let m = start; m <= FINAL_END; m++) {
    try {
      engine.stepMonth(m);
    } catch {
      aborted = true;
      break;
    }
    if (m === FULL_END) {
      stubControllers1567 = Object.fromEntries(STUB_REGIONS.map((id) => [id, engine.state.regions[id].controller]));
      keyControllers1567 = Object.fromEntries(
        ['suruga', 'mikawa', 'owari', 'mino', 'shinano_north', 'shinano_south', 'kai'].map((id) => [id, engine.state.regions[id].controller]),
      );
    }
  }
  const stubControllers1573 = Object.fromEntries(STUB_REGIONS.map((id) => [id, engine.state.regions[id].controller]));
  const invadedStubsSet = new Set<string>();
  let firstStubMonth: number | null = null;
  let takedaWestSouth = false;
  let etsuzanLaunched = false;
  let kawanakajimaLaunched = false;
  for (const inc of engine.chronicle) {
    if (inc.kind === 'invasion_launched') {
      if (inc.region_id && STUB_SET.has(inc.region_id)) {
        invadedStubsSet.add(inc.region_id);
        if (firstStubMonth === null) firstStubMonth = inc.month_index;
      }
      if (inc.month_index <= ACCEPTED_END && inc.roles.attacker === 'takeda' && inc.region_id && TAKEDA_WEST_SOUTH.includes(inc.region_id)) {
        takedaWestSouth = true;
      }
      if (inc.outcome.scheduled === 'uesugi-1560-etsuzan') etsuzanLaunched = true;
      if (inc.outcome.scheduled === 'uesugi-1561-kawanakajima') kawanakajimaLaunched = true;
    } else if (inc.kind === 'infiltration_started' && inc.month_index <= ACCEPTED_END
      && inc.roles.actor === 'takeda' && inc.region_id && TAKEDA_WEST_SOUTH.includes(inc.region_id)) {
      takedaWestSouth = true;
    }
  }
  const hist = invasionHistory(engine.chronicle, 24);
  const battles = engine.chronicle.filter((i) => i.kind === 'battle').length;
  let routeUnknownLaunches = 0;
  let resourceUnknownLaunches = 0;
  for (const dl of engine.decisionLog) {
    for (const f of dl.factions) {
      if (f.reason === 'invade') {
        if (f.route_unknown) routeUnknownLaunches += 1;
        if (f.resource_unknown) resourceUnknownLaunches += 1;
      }
    }
  }
  return {
    seed, amplitude, aborted, firstStubMonth,
    invadedStubs: [...invadedStubsSet].sort(),
    stubControllers1567, stubControllers1573, keyControllers1567,
    takedaWestSouth,
    launches: hist.launches.length,
    repeats: hist.repeats.length,
    battles, headDeaths, routeUnknownLaunches, resourceUnknownLaunches,
    etsuzanLaunched, kawanakajimaLaunched,
  };
}

function summarizeRuns(runs: MeasureRunMetrics[]) {
  const n = runs.length;
  const stubInvRuns: Record<string, number> = {};
  const stubHolder1567: Record<string, Record<string, number>> = {};
  const stubHolder1573: Record<string, Record<string, number>> = {};
  const keyHolder1567: Record<string, Record<string, number>> = {};
  const initialControllers: Record<string, string | null> = { aki: 'mori', suo: 'mori', nagato: 'mori', izumo: 'amago' };
  for (const r of runs) {
    for (const s of r.invadedStubs) stubInvRuns[s] = (stubInvRuns[s] ?? 0) + 1;
    for (const [rid, ctrl] of Object.entries(r.stubControllers1567)) {
      const init = initialControllers[rid] ?? null;
      if (ctrl !== init) {
        stubHolder1567[rid] ??= {};
        const key = ctrl ?? 'null';
        stubHolder1567[rid][key] = (stubHolder1567[rid][key] ?? 0) + 1;
      }
    }
    for (const [rid, ctrl] of Object.entries(r.stubControllers1573)) {
      const init = initialControllers[rid] ?? null;
      if (ctrl !== init) {
        stubHolder1573[rid] ??= {};
        const key = ctrl ?? 'null';
        stubHolder1573[rid][key] = (stubHolder1573[rid][key] ?? 0) + 1;
      }
    }
    for (const [rid, ctrl] of Object.entries(r.keyControllers1567)) {
      keyHolder1567[rid] ??= {};
      const key = ctrl ?? 'null';
      keyHolder1567[rid][key] = (keyHolder1567[rid][key] ?? 0) + 1;
    }
  }
  return {
    runs: n,
    aborted: runs.filter((r) => r.aborted).length,
    anyStubInvadedRuns: runs.filter((r) => r.invadedStubs.length > 0).length,
    firstStubMonthMin: runs.map((r) => r.firstStubMonth).filter((m): m is number => m !== null).sort((a, b) => a - b)[0] ?? null,
    stubInvRuns,
    stubHolder1567,
    stubHolder1573,
    keyHolder1567,
    takedaWestSouthRuns: runs.filter((r) => r.takedaWestSouth).length,
    launchesTotal: runs.reduce((a, r) => a + r.launches, 0),
    repeatsTotal: runs.reduce((a, r) => a + r.repeats, 0),
    battlesTotal: runs.reduce((a, r) => a + r.battles, 0),
    headDeathsTotal: runs.reduce((a, r) => a + r.headDeaths, 0),
    headDeathRuns: runs.filter((r) => r.headDeaths > 0).length,
    routeUnknownLaunches: runs.reduce((a, r) => a + r.routeUnknownLaunches, 0),
    resourceUnknownLaunches: runs.reduce((a, r) => a + r.resourceUnknownLaunches, 0),
    etsuzanRuns: runs.filter((r) => r.etsuzanLaunched).length,
    kawanakajimaRuns: runs.filter((r) => r.kawanakajimaLaunched).length,
  };
}

interface ExperimentSpec {
  id: string;
  edges: 'current' | 'restored4';
  overrides: Partial<ConfigValues>;
}

function m1Specs(): ExperimentSpec[] {
  const specs: ExperimentSpec[] = [];
  for (const edges of ['current', 'restored4'] as const) {
    for (const c of [0, 1]) {
      for (const a of [0, 1]) {
        for (const b of [0, 1]) {
          const overrides: Partial<ConfigValues> = {};
          if (c) overrides.PROVISIONAL_VACANCY_CLOSED = 1;
          if (a) overrides.ROUTE_PASSAGE_ENABLED = 1;
          if (b) {
            overrides.TARGET_RESOURCE_WEIGHT = 25;
            overrides.TARGET_COST_WEIGHT = 25;
          }
          specs.push({ id: `${edges}_C${c}_A${a}_B${b}`, edges, overrides });
        }
      }
    }
  }
  return specs;
}

function m6Specs(): ExperimentSpec[] {
  const baseCap = { highway: null, mountain_road: 600, trail: 250, no_route: 0, unknown: null };
  const baseSup = { highway: 100, mountain_road: 140, trail: 200, unknown: 115 };
  const baseHold = { highway: 100, mountain_road: 100, trail: 100, unknown: 100 };
  return [
    { id: 'base_restored4', edges: 'restored4', overrides: {} },
    // 峠道の上限: null / 600 / 300
    { id: 'A_mtn_cap_null', edges: 'restored4', overrides: { ROUTE_PASSAGE_ENABLED: 1, ROUTE_TROOP_CAP: { ...baseCap, mountain_road: null } } },
    { id: 'A_mtn_cap_600', edges: 'restored4', overrides: { ROUTE_PASSAGE_ENABLED: 1, ROUTE_TROOP_CAP: { ...baseCap, mountain_road: 600 } } },
    { id: 'A_mtn_cap_300', edges: 'restored4', overrides: { ROUTE_PASSAGE_ENABLED: 1, ROUTE_TROOP_CAP: { ...baseCap, mountain_road: 300 } } },
    // 難路の上限: 250 / 0（閉鎖）
    { id: 'A_trail_cap_250', edges: 'restored4', overrides: { ROUTE_PASSAGE_ENABLED: 1, ROUTE_TROOP_CAP: { ...baseCap, trail: 250 } } },
    { id: 'A_trail_cap_0', edges: 'restored4', overrides: { ROUTE_PASSAGE_ENABLED: 1, ROUTE_TROOP_CAP: { ...baseCap, trail: 0 } } },
    // 欠測の兵糧: 100 / 115 / 140
    { id: 'A_unk_sup_100', edges: 'restored4', overrides: { ROUTE_PASSAGE_ENABLED: 1, ROUTE_SUPPLY_PERCENT: { ...baseSup, unknown: 100 } } },
    { id: 'A_unk_sup_115', edges: 'restored4', overrides: { ROUTE_PASSAGE_ENABLED: 1, ROUTE_SUPPLY_PERCENT: { ...baseSup, unknown: 115 } } },
    { id: 'A_unk_sup_140', edges: 'restored4', overrides: { ROUTE_PASSAGE_ENABLED: 1, ROUTE_SUPPLY_PERCENT: { ...baseSup, unknown: 140 } } },
    // 占領の維持: 100 / 150（峠道・難路）
    { id: 'A_hold_100', edges: 'restored4', overrides: { ROUTE_PASSAGE_ENABLED: 1, ROUTE_HOLD_PERCENT: { ...baseHold } } },
    { id: 'A_hold_150', edges: 'restored4', overrides: { ROUTE_PASSAGE_ENABLED: 1, ROUTE_HOLD_PERCENT: { ...baseHold, mountain_road: 150, trail: 150 } } },
    // 資源・位置・費用の重み: 10 / 25 / 50
    { id: 'B_res_10', edges: 'restored4', overrides: { TARGET_RESOURCE_WEIGHT: 10 } },
    { id: 'B_res_25', edges: 'restored4', overrides: { TARGET_RESOURCE_WEIGHT: 25 } },
    { id: 'B_res_50', edges: 'restored4', overrides: { TARGET_RESOURCE_WEIGHT: 50 } },
    { id: 'B_pos_10', edges: 'restored4', overrides: { TARGET_POSITION_WEIGHT: 10 } },
    { id: 'B_pos_25', edges: 'restored4', overrides: { TARGET_POSITION_WEIGHT: 25 } },
    { id: 'B_pos_50', edges: 'restored4', overrides: { TARGET_POSITION_WEIGHT: 50 } },
    { id: 'B_cost_10', edges: 'restored4', overrides: { ROUTE_PASSAGE_ENABLED: 1, TARGET_COST_WEIGHT: 10 } },
    { id: 'B_cost_25', edges: 'restored4', overrides: { ROUTE_PASSAGE_ENABLED: 1, TARGET_COST_WEIGHT: 25 } },
    { id: 'B_cost_50', edges: 'restored4', overrides: { ROUTE_PASSAGE_ENABLED: 1, TARGET_COST_WEIGHT: 50 } },
    // 閾値に効かせる / 効かせない
    { id: 'B_thresh_1', edges: 'restored4', overrides: { TARGET_RESOURCE_WEIGHT: 25, TARGET_COST_WEIGHT: 25, TARGET_VALUE_IN_THRESHOLD: 1 } },
    { id: 'B_thresh_0', edges: 'restored4', overrides: { TARGET_RESOURCE_WEIGHT: 25, TARGET_COST_WEIGHT: 25, TARGET_VALUE_IN_THRESHOLD: 0 } },
  ];
}

async function runBatchExperiments(
  mode: 'm1' | 'm6',
  jobs: number,
  outPath: string | undefined,
  shardArg: string | undefined,
): Promise<void> {
  const specs = mode === 'm1' ? m1Specs() : m6Specs();
  const amplitudes = mode === 'm1' ? [0, 10, 20, 40] : [0, 20];
  const world = JSON.parse(readFileSync(resolve(REPO_ROOT, 'data/national/world_1560.json'), 'utf-8')) as State;
  const { world: restoredWorld, restoredEdges } = buildRestored4World(world);

  // タスク一覧: amp=0 は決定的なので seed=0 のみ1回走り集計時に20件分として扱い、amp>0 は seed 0..19
  type Task = { specId: string; edges: 'current' | 'restored4'; overrides: Partial<ConfigValues>; amplitude: number; seed: number };
  const tasks: Task[] = [];
  for (const sp of specs) {
    for (const amplitude of amplitudes) {
      const seeds = amplitude === 0 ? [0] : Array.from({ length: 20 }, (_, i) => i);
      for (const seed of seeds) tasks.push({ specId: sp.id, edges: sp.edges, overrides: sp.overrides, amplitude, seed });
    }
  }

  if (shardArg) {
    const [idx, total] = shardArg.split('/').map(Number);
    const rows: { specId: string; metrics: MeasureRunMetrics }[] = [];
    for (let i = idx; i < tasks.length; i += total) {
      const t = tasks[i];
      const w = t.edges === 'restored4' ? restoredWorld : world;
      const cfg = new IncidentConfig(t.overrides);
      rows.push({ specId: t.specId, metrics: runMeasured(w, t.amplitude, t.seed, cfg) });
    }
    console.log(JSON.stringify(rows));
    return;
  }

  let allRows: { specId: string; metrics: MeasureRunMetrics }[] = [];
  if (jobs <= 1) {
    for (const t of tasks) {
      const w = t.edges === 'restored4' ? restoredWorld : world;
      allRows.push({ specId: t.specId, metrics: runMeasured(w, t.amplitude, t.seed, new IncidentConfig(t.overrides)) });
    }
  } else {
    const shards = await Promise.all(Array.from({ length: jobs }, (_, idx) => new Promise<{ specId: string; metrics: MeasureRunMetrics }[]>((res, rej) => {
      const child = spawn(
        process.execPath,
        [resolve(UI_ROOT, 'scripts/run-ts.mjs'), resolve(UI_ROOT, 'scripts/measure-passability.ts'),
          `--${mode}`, '--shard', `${idx}/${jobs}`],
        { cwd: UI_ROOT, stdio: ['ignore', 'pipe', 'pipe'] },
      );
      let out = '';
      let err = '';
      child.stdout.on('data', (d) => { out += d; });
      child.stderr.on('data', (d) => { err += d; });
      child.on('close', (code) => {
        if (code !== 0) return rej(new Error(`${mode} shard ${idx}/${jobs} failed (${code}): ${err}`));
        const lines = out.trim().split('\n');
        res(JSON.parse(lines[lines.length - 1]));
      });
    })));
    allRows = shards.flat();
  }

  const bySpec: Record<string, Record<string, any>> = {};
  for (const sp of specs) {
    bySpec[sp.id] = { edges: sp.edges, overrides: sp.overrides, amplitudes: {} };
    for (const amp of amplitudes) {
      const subset = allRows.filter((r) => r.specId === sp.id && r.metrics.amplitude === amp).map((r) => r.metrics);
      if (amp === 0) {
        bySpec[sp.id].amplitudes['0'] = { deterministicSeed0: summarizeRuns(subset), seed0Raw: subset[0] };
      } else {
        bySpec[sp.id].amplitudes[String(amp)] = {
          tuning_0_9: summarizeRuns(subset.filter((r) => r.seed < 10)),
          eval_10_19: summarizeRuns(subset.filter((r) => r.seed >= 10)),
          all_0_19: summarizeRuns(subset),
        };
      }
    }
  }
  const output = { mode, restoredEdges, totalExecutedRuns: allRows.length, results: bySpec };
  const json = JSON.stringify(output, null, 2) + '\n';
  if (outPath) {
    mkdirSync(resolve(outPath, '..'), { recursive: true });
    writeFileSync(outPath, json);
  }
  console.log(JSON.stringify({ mode, totalExecutedRuns: allRows.length, outPath: outPath ?? null, specCount: specs.length }));
}

function runM2(baseRoot: string, outPath?: string): void {
  const baseWorld = JSON.parse(readFileSync(resolve(baseRoot, 'data/national/world_1560.json'), 'utf-8')) as State;
  const candWorld = JSON.parse(readFileSync(resolve(REPO_ROOT, 'data/national/world_1560.json'), 'utf-8')) as State;
  const { world: restoredWorld, restoredEdges } = buildRestored4World(candWorld);
  const patternsBase = JSON.parse(readFileSync(resolve(REPO_ROOT, 'data/patterns/s0_patterns.json'), 'utf-8'));
  const patternsNat = JSON.parse(readFileSync(resolve(REPO_ROOT, 'data/national/patterns.json'), 'utf-8'));
  const registry = buildRegistry(mergePatternData(patternsBase, patternsNat));
  const existing18 = Object.keys(baseWorld.regions).filter((id) => !STUB_SET.has(id) && baseWorld.regions[id].kokudaka >= 0);
  const allBaseRegions = Object.keys(baseWorld.regions);
  const allBaseFactions = Object.keys(baseWorld.factions);
  const cfgC = new IncidentConfig({ PROVISIONAL_VACANCY_CLOSED: 1 });

  const results: any[] = [];
  for (let seed = 0; seed < 20; seed++) {
    const baseRun = runWithNaming(structuredClone(baseWorld), {
      worldSeed: seed, amplitude: 0, registry, captureEveryMonth: true, catchInvariantErrors: true,
    });
    const candRun = runWithNaming(structuredClone(restoredWorld), {
      worldSeed: seed, amplitude: 0, registry, config: cfgC, captureEveryMonth: true, catchInvariantErrors: true,
    });
    const cmp18 = compareRuns(baseRun, candRun, existing18, allBaseFactions);
    const cmpAll = compareRuns(baseRun, candRun, allBaseRegions, allBaseFactions);
    results.push({
      seed,
      existingRegionsCount: existing18.length,
      existingProjectionSame: cmp18.projectionSame,
      allRegionsProjectionSame: cmpAll.projectionSame,
      chronicleSame: cmp18.chronicleSame,
      namingSame: cmp18.namingSame,
      aborted: cmp18.aborted,
      ok: cmp18.ok,
      firstDiffMonth: cmp18.first_diff_month,
    });
  }
  const summary = {
    mode: 'm2',
    baseRoot: resolve(baseRoot),
    restoredEdges,
    seeds: 20,
    allOk: results.every((r) => r.ok),
    allRegionsOk: results.every((r) => r.allRegionsProjectionSame),
    chronicleAllSame: results.every((r) => r.chronicleSame),
    namingAllSame: results.every((r) => r.namingSame),
    mismatches: results.filter((r) => !r.ok),
  };
  const json = JSON.stringify(summary, null, 2) + '\n';
  if (outPath) {
    mkdirSync(resolve(outPath, '..'), { recursive: true });
    writeFileSync(outPath, json);
  }
  console.log(json);
}

function runM5(outPath?: string): void {
  const natWorld = JSON.parse(readFileSync(resolve(REPO_ROOT, 'data/national/world_1560.json'), 'utf-8')) as State;
  const { world: restoredWorld } = buildRestored4World(natWorld);
  const controlWorld = structuredClone(natWorld);
  controlWorld.factions.uesugi.status = 'collapsed';
  const hojoBuilt = buildFixture('HEAD');
  const hojoWorld = JSON.parse(hojoBuilt.text) as State;
  const patternsBase = JSON.parse(readFileSync(resolve(REPO_ROOT, 'data/patterns/s0_patterns.json'), 'utf-8'));
  const patternsNat = JSON.parse(readFileSync(resolve(REPO_ROOT, 'data/national/patterns.json'), 'utf-8'));
  const registry = buildRegistry(mergePatternData(patternsBase, patternsNat));
  const traceTargets = parseTraceTargets(JSON.parse(readFileSync(resolve(REPO_ROOT, 'data/national/trace_targets.json'), 'utf-8')));

  const configs: { id: string; overrides: Partial<ConfigValues> }[] = [
    { id: 'base', overrides: {} },
    { id: 'C', overrides: { PROVISIONAL_VACANCY_CLOSED: 1 } },
    { id: 'A', overrides: { ROUTE_PASSAGE_ENABLED: 1 } },
    { id: 'B', overrides: { TARGET_RESOURCE_WEIGHT: 25, TARGET_COST_WEIGHT: 25 } },
    { id: 'C_A', overrides: { PROVISIONAL_VACANCY_CLOSED: 1, ROUTE_PASSAGE_ENABLED: 1 } },
    { id: 'C_A_B', overrides: { PROVISIONAL_VACANCY_CLOSED: 1, ROUTE_PASSAGE_ENABLED: 1, TARGET_RESOURCE_WEIGHT: 25, TARGET_COST_WEIGHT: 25 } },
  ];

  const evalWorld = (world: State, label: string, cfgId: string, overrides: Partial<ConfigValues>, amp: number, seeds: number[]) => {
    const cfg = new IncidentConfig(overrides);
    let okehazamaExact = 0;
    let etsuzanLaunched = 0;
    let etsuzanBattle = 0;
    let kawanakajimaLaunched = 0;
    let kawanakajimaBattle = 0;
    let kenshinAliveAtKawanakajima = 0;
    let aborted = 0;
    for (const seed of seeds) {
      const res = runWithNaming(structuredClone(world), {
        worldSeed: seed, amplitude: amp, registry, config: cfg, captureEveryMonth: false, catchInvariantErrors: true,
      });
      if (res.abortedOnInvariantViolation) aborted += 1;
      const assigned = assignTargets(res, traceTargets);
      if (assigned['evt-1560-okehazama']?.exact) okehazamaExact += 1;
      const launchOf = (id: string) => res.chronicle.find((i: Incident) => i.kind === 'invasion_launched' && i.outcome.scheduled === id);
      const battleOf = (launch: Incident | undefined) =>
        launch ? res.chronicle.some((i: Incident) => i.kind === 'battle' && i.campaign_id === launch.campaign_id) : false;
      const eLaunch = launchOf('uesugi-1560-etsuzan');
      const kLaunch = launchOf('uesugi-1561-kawanakajima');
      if (eLaunch) etsuzanLaunched += 1;
      if (battleOf(eLaunch)) etsuzanBattle += 1;
      if (kLaunch) kawanakajimaLaunched += 1;
      if (battleOf(kLaunch)) kawanakajimaBattle += 1;
      const kDied = res.chronicle.find((i: Incident) => i.kind === 'person_died' && i.roles.person === 'uesugi-kenshin');
      if (!kDied || kDied.month_index > monthIndex(1561, 9)) kenshinAliveAtKawanakajima += 1;
    }
    return {
      world: label, config: cfgId, amplitude: amp, runs: seeds.length,
      okehazamaExact, etsuzanLaunched, etsuzanBattle, kawanakajimaLaunched, kawanakajimaBattle,
      kenshinAliveAtKawanakajima, aborted,
    };
  };

  const rows: any[] = [];
  const worldsList: [string, State][] = [
    ['national_current', natWorld],
    ['national_restored4', restoredWorld],
    ['national_control', controlWorld],
    ['hojo_fixture', hojoWorld],
  ];
  for (const [label, w] of worldsList) {
    for (const { id, overrides } of configs) {
      rows.push(evalWorld(w, label, id, overrides, 0, [0]));
      if (label === 'national_current' || label === 'hojo_fixture') {
        rows.push(evalWorld(w, `${label}_amp20_tuning`, id, overrides, 20, Array.from({ length: 10 }, (_, i) => i)));
        rows.push(evalWorld(w, `${label}_amp20_eval`, id, overrides, 20, Array.from({ length: 10 }, (_, i) => i + 10)));
      }
    }
  }
  const summary = {
    mode: 'm5',
    hojoFixtureSha256: hojoBuilt.sha256,
    nationalSha256: createHash('sha256').update(readFileSync(resolve(REPO_ROOT, 'data/national/world_1560.json'))).digest('hex'),
    rows,
  };
  const json = JSON.stringify(summary, null, 2) + '\n';
  if (outPath) {
    mkdirSync(resolve(outPath, '..'), { recursive: true });
    writeFileSync(outPath, json);
  }
  console.log(json);
}

export async function main(argv: string[]): Promise<void> {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      attrition: { type: 'boolean' },
      parity: { type: 'boolean', default: false },
      'golden-parity': { type: 'boolean', default: false },
      m1: { type: 'boolean', default: false },
      m2: { type: 'boolean', default: false },
      m5: { type: 'boolean', default: false },
      m6: { type: 'boolean', default: false },
      base: { type: 'string', default: BASE_REV_DEFAULT },
      jobs: { type: 'string', default: '4' },
      shard: { type: 'string' },
      'base-cache': { type: 'string' },
      out: { type: 'string' },
    },
  });
  const defaults = values.attrition ? ATTRITION_DEFAULTS : ADDED_CONFIG_DEFAULTS;
  if (values.parity) {
    const [baseRoot, candRoot] = positionals;
    if (!baseRoot || !candRoot) throw new Error('usage: --parity <base_root> <cand_root>');
    await runParity(baseRoot, candRoot, Number(values.jobs), defaults, values.shard, values['base-cache']);
  } else if (values['golden-parity']) {
    runGoldenParity(values.base, defaults);
  } else if (values.m1) {
    await runBatchExperiments('m1', Number(values.jobs), values.out, values.shard);
  } else if (values.m2) {
    const [baseRoot] = positionals;
    if (!baseRoot) throw new Error('usage: --m2 <base_root> [--out <file>]');
    runM2(baseRoot, values.out);
  } else if (values.m5) {
    runM5(values.out);
  } else if (values.m6) {
    await runBatchExperiments('m6', Number(values.jobs), values.out, values.shard);
  } else {
    throw new Error('specify --parity, --golden-parity, --m1, --m2, --m5, or --m6');
  }
}
