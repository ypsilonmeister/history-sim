/**
 * Issue #127 P3（§8 分岐 a）: 既存地域と新しい地域の間の辺を1本ずつ足して、既存18地域の結果が変わる辺を特定する。
 * 候補ルートの世界から「既存×新規」の辺を全部外した世界（＝基準と挙動が同じはずの世界）を作り、辺を1本だけ戻して走らせる。
 * 使い方: node scripts/run-ts.mjs scripts/measure-stubs127-edges.ts <baseline_root> <candidate_root> [--seeds 0:3] [--amplitude 0] [--edges a~b,c~d]
 * 出力は JSON Lines。辺ごとに、基準と一致したか、最初にずれた月・勢力・地域、最初にずれた出来事を出す。
 */
import { resolve } from 'node:path';
import { type State } from '../src/engine/incident/index';
import { runWithNaming, type IntegrationResult } from '../src/engine/integration/runner';
import { buildRegistry, mergePatternData } from '../src/engine/naming/index';
import { intList, readJson } from './cli-common';

export function stripMixedEdges(w: State, oldIds: Set<string>, newIds: string[], keep: string[]): State {
  const s = structuredClone(w) as State;
  const pruneCrossings = (rid: string, keptNeighbors: Set<string>) => {
    const crossings = s.regions[rid].crossings;
    if (!crossings) return;
    for (const k of Object.keys(crossings)) {
      if (!keptNeighbors.has(k)) delete crossings[k];
    }
    if (Object.keys(crossings).length === 0) delete s.regions[rid].crossings;
  };
  for (const id of oldIds) {
    s.regions[id].neighbors = s.regions[id].neighbors.filter((n) => oldIds.has(n) || keep.includes(`${id}~${n}`));
    pruneCrossings(id, new Set(s.regions[id].neighbors));
  }
  for (const id of newIds) {
    s.regions[id].neighbors = s.regions[id].neighbors.filter((n) => !oldIds.has(n) || keep.includes(`${n}~${id}`));
    pruneCrossings(id, new Set(s.regions[id].neighbors));
  }
  return s;
}

export function main(argv: string[]): void {
  const [baseRoot, candRoot, ...rest] = argv;
  const opt = (name: string, dflt: string) => { const i = rest.indexOf(name); return i >= 0 ? rest[i + 1] : dflt; };
  const seeds = intList(opt('--seeds', '0:3'));
  const amplitude = Number(opt('--amplitude', '0'));
  const read = (root: string, n: string) => readJson(resolve(root, 'data', n + '.json'));
  const registry = buildRegistry(mergePatternData(read(candRoot, 'patterns/s0_patterns'), read(candRoot, 'national/patterns')));
  const baseWorld = read(baseRoot, 'national/world_1560') as State;
  const candWorld = read(candRoot, 'national/world_1560') as State;
  const oldIds = new Set(Object.keys(baseWorld.regions));
  const newIds = Object.keys(candWorld.regions).filter((id) => !oldIds.has(id));
  // 既存×新規の辺（候補の世界にある辺）
  const mixed: string[] = [];
  for (const id of oldIds) for (const n of candWorld.regions[id].neighbors) if (!oldIds.has(n)) mixed.push(`${id}~${n}`);
  const only = opt('--edges', '');
  const targets = only ? only.split(',') : mixed;
  const strip = (w: State, keep: string[]): State => stripMixedEdges(w, oldIds, newIds, keep);
  const regions = [...oldIds];
  const factions = Object.keys(baseWorld.factions);
  const proj = (run: IntegrationResult, m: number) => {
    const st = run.timeline.getStateAtMonth(m);
    return JSON.stringify([regions.map((id) => [id, st.regions[id].controller, st.regions[id].occupier]),
      factions.map((id) => [id, st.factions[id].status, st.factions[id].head])]);
  };
  const go = (w: State, worldSeed: number) =>
    runWithNaming(structuredClone(w) as State, { worldSeed, amplitude, registry, captureEveryMonth: true, catchInvariantErrors: true });
  const baseRuns = new Map(seeds.map((s) => [s, go(baseWorld, s)]));
  const sets: [string, string[]][] = [['base-equivalent(no mixed edges)', []], ...targets.map((e) => [e, [e]] as [string, string[]])];
  if (only === '') sets.push(['all', mixed]);
  for (const [label, keep] of sets) {
    const world = strip(candWorld, keep);
    const result = seeds.map((seed) => {
      const b = baseRuns.get(seed)!;
      const r = go(world, seed);
      let firstMonth: number | null = null;
      for (let m = b.first; m <= b.last; m++) if (proj(b, m) !== proj(r, m)) { firstMonth = m; break; }
      let idx = 0;
      while (idx < b.chronicle.length && JSON.stringify(b.chronicle[idx]) === JSON.stringify(r.chronicle[idx])) idx++;
      const same = firstMonth === null && b.chronicle.length === r.chronicle.length && idx === b.chronicle.length;
      const inc = r.chronicle[idx];
      return { seed, same, first_state_diff_month: firstMonth, first_chronicle_diff_index: same ? null : idx,
        first_chronicle_diff: same || !inc ? null : { kind: inc.kind, month: inc.month_index, region: inc.region_id, roles: inc.roles } };
    });
    console.log(JSON.stringify({ kind: 'edge', edge: label, amplitude, equal_all_seeds: result.every((x) => x.same), result }));
  }
}
