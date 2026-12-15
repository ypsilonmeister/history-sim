/**
 * Issue #136 の検証（--parity / --golden-parity）と計測。
 *
 * 使い方:
 *   node scripts/run-ts.mjs scripts/measure-passability.ts --parity <base_root> <cand_root>
 *   node scripts/run-ts.mjs scripts/measure-passability.ts --golden-parity [--base <rev>]
 */
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual, parseArgs } from 'node:util';
import { createServer } from 'vite';
import { digest, GROUPS } from '../src/engine/golden/producers.ts';

const UI_ROOT = fileURLToPath(new URL('..', import.meta.url));
const REPO_ROOT = resolve(UI_ROOT, '..');

export const BASE_REV_DEFAULT = 'd4cb1f3a5b5c2a2a0912db6da808ee80e15cc960';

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

/** terms の value・cost は +0 であることを確かめてから除く（-0 や非0はエラー）。 */
export function normalizeTermsForParity(terms: Record<string, number>): Record<string, number> {
  const copy: Record<string, number> = { ...terms };
  for (const key of ['value', 'cost'] as const) {
    if (Object.hasOwn(copy, key)) {
      const v = copy[key];
      if (v !== 0 || Object.is(v, -0)) {
        throw new Error(`terms.${key} must be +0 when disabled, got ${Object.is(v, -0) ? '-0' : v}`);
      }
      delete copy[key];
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
      terms: normalizeTermsForParity(e.terms),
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
            const c = normalizeWorldRun(runOne(cand.incident, candWorld), ADDED_CONFIG_DEFAULTS, !sameTree);
            if (baseDigests) {
              const got = digest(c);
              const exp = baseDigests[cacheKey];
              if (!exp || got !== exp) {
                mismatches.push({ scope: 'world', name, reason: `digest mismatch vs cached base (${got} != ${exp})` });
              }
            } else {
              const b = normalizeWorldRun(runOne(base!.incident, baseWorld), ADDED_CONFIG_DEFAULTS, false);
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
        const c = normalizeFixtureRun(cand.incidentRuns.run(cc), ADDED_CONFIG_DEFAULTS, !sameTree);
        if (baseDigests) {
          const got = digest(c);
          const exp = baseDigests[cacheKey];
          if (!exp || got !== exp) {
            mismatches.push({ scope: 'fixture_runs', name, reason: `digest mismatch vs cached base (${got} != ${exp})` });
          }
        } else {
          const b = normalizeFixtureRun(base!.incidentRuns.run(baseRuns![i]), ADDED_CONFIG_DEFAULTS, false);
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

async function runParity(baseRoot: string, candRoot: string, jobs: number, shardArg?: string, baseCachePath?: string): Promise<void> {
  const existingCache = baseCachePath && existsSync(baseCachePath)
    ? JSON.parse(readFileSync(baseCachePath, 'utf-8')) as { baseRoot: string; digests: Record<string, string> }
    : null;
  const baseDigests = existingCache && resolve(existingCache.baseRoot) === resolve(baseRoot)
    ? existingCache.digests : undefined;

  if (shardArg) {
    const [idx, total] = shardArg.split('/').map(Number);
    const res = await runParityShard(baseRoot, candRoot, idx, total, baseDigests);
    console.log(JSON.stringify(res));
    return;
  }
  let worldChecked = 0;
  let runsChecked = 0;
  const mismatches: { scope: string; name: string; reason: string }[] = [];
  const mergedBaseDigests: Record<string, string> = {};
  if (jobs <= 1) {
    const res = await runParityShard(baseRoot, candRoot, 0, 1, baseDigests);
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

function runGoldenParity(baseRev: string): void {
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
    ADDED_CONFIG_DEFAULTS,
  );
  const summary = {
    mode: 'golden-parity',
    baseRev,
    expectedRuleVersion: expectedGolden.rule_version,
    addedConfigKeys: Object.keys(ADDED_CONFIG_DEFAULTS),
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

export async function main(argv: string[]): Promise<void> {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      parity: { type: 'boolean', default: false },
      'golden-parity': { type: 'boolean', default: false },
      base: { type: 'string', default: BASE_REV_DEFAULT },
      jobs: { type: 'string', default: '4' },
      shard: { type: 'string' },
      'base-cache': { type: 'string' },
    },
  });
  if (values.parity) {
    const [baseRoot, candRoot] = positionals;
    if (!baseRoot || !candRoot) throw new Error('usage: --parity <base_root> <cand_root>');
    await runParity(baseRoot, candRoot, Number(values.jobs), values.shard, values['base-cache']);
  } else if (values['golden-parity']) {
    runGoldenParity(values.base);
  } else {
    throw new Error('specify --parity or --golden-parity');
  }
}
