/**
 * Issue #101 段1: 期間延長（〜1573-12）が、延長前の範囲（〜1567-12）の結果を変えないことを確かめる。
 * 基準ルートと候補ルートの全国版入力を、振幅 × シードごとに両方走らせ、共通範囲の
 * incident 列、月末状態（period を基準側の値にそろえたハッシュ）、命名の結果を突き合わせる。
 * 使い方: node scripts/run-ts.mjs scripts/compare-period101.ts <baseline_root> <candidate_root> [--amplitudes 0,10,20,40] [--seeds 0:20] [--common-end 1567-12]
 * 出力は JSON Lines。末尾の summary 行の mismatches が 0 で合格。
 */
import { resolve } from 'node:path';
import { canonicalStateHash, monthIndex, type State } from '../src/engine/incident/index';
import { runWithNaming, type IntegrationResult } from '../src/engine/integration/runner';
import { buildRegistry, mergePatternData } from '../src/engine/naming/index';
import { intList, readJson } from './cli-common';
import { relationKind } from '../src/engine/incident/relations';

/** 共通範囲の最終月。既定は #101 段1の 1567-12。`--common-end YYYY-MM` で差し替える（#448 の第1段は 1573-12、第2段は 1574-12、第3段は 1577-12）。 */
let commonEnd = monthIndex(1567, 12);

function load(root: string) {
  const read = (name: string) => readJson(resolve(root, 'data', name + '.json'));
  return {
    world: read('national/world_1560') as State,
    registry: buildRegistry(mergePatternData(read('patterns/s0_patterns'), read('national/patterns'))),
  };
}

const incidentMonth = (id: string): number => Number(/^inc-(\d+)-/.exec(id)?.[1] ?? 0);

/** 月末状態のハッシュ。period と meta（延長の注記）は延長で必ず変わる項目なので、基準側の値にそろえてから取る。 */
function hashes(run: IntegrationResult, fixed: { period: unknown; meta: unknown }): string[] {
  const out: string[] = [];
  for (let m = run.first; m <= Math.min(run.last, commonEnd); m++) {
    out.push(canonicalStateHash({ ...structuredClone(run.timeline.getStateAtMonth(m)), ...fixed } as State));
  }
  return out;
}

/**
 * 命名は共通範囲の incident を主とするマッチで比べる。ただし基準側で「観測窓が未完了」（実行の末尾で窓が閉じない）
 * のマッチは、延長で窓が閉じて補完されるのが正しい挙動なので、境界マッチとして別に数え、厳密一致の対象から外す。
 */
function summarize(run: IntegrationResult, fixed: { period: unknown; meta: unknown }) {
  const matches = (run.namingReport?.matches ?? []).filter((m: any) => incidentMonth(m.primary_incident_id) <= commonEnd);
  const boundary = (m: any) => (m.missing_info ?? []).some((x: any) => x.field === 'observation_window_incomplete');
  return {
    chronicle: JSON.stringify(run.chronicle.filter((i) => i.month_index <= commonEnd)),
    hashes: hashes(run, fixed),
    namingMatches: new Map<string, any>(matches.map((m: any) => [m.match_id, m])),
    boundaryIds: new Set<string>(matches.filter(boundary).map((m: any) => m.match_id)),
    aborted: run.abortedOnInvariantViolation,
  };
}

type Summary = ReturnType<typeof summarize>;

/** 基準の非境界マッチが候補で完全一致し、マッチの集合（match_id）が同じこと。境界マッチの数も返す。 */
function namingDiff(l: Summary, r: Summary) {
  const sameIds = [...l.namingMatches.keys()].sort().join() === [...r.namingMatches.keys()].sort().join();
  const strict = [...l.namingMatches].filter(([id]) => !l.boundaryIds.has(id))
    .every(([id, m]) => JSON.stringify(m) === JSON.stringify(r.namingMatches.get(id)));
  return { equal: sameIds && strict, boundary: l.boundaryIds.size };
}

// 段2では両版とも通期を観測する。合否は4軸ゲートと月末支配の照合で判定する。
function observeRouteRun(run: IntegrationResult, input: State) {
  if (run.abortedOnInvariantViolation || run.first !== monthIndex(1560, 5)
      || run.last !== monthIndex(1573, 12)) throw new Error('Incomplete stage 2 run');

  const houses = ['azai', 'asakura'];
  const pairs = [
    ['oda', 'matsudaira'], ['azai', 'asakura'],
    ['oda', 'azai'], ['oda', 'asakura'], ['matsudaira', 'azai'], ['matsudaira', 'asakura'],
    ['saito', 'azai'], ['saito', 'asakura'],
  ];
  const retainers = Object.keys(input.persons).filter((id) => {
    const { faction } = input.persons[id];
    return faction !== null && houses.includes(faction) && input.factions[faction].head !== id;
  });

  const months = [];
  for (let month = run.first; month <= run.last; month++) {
    const state = run.timeline.getStateAtMonth(month);
    months.push({
      month,
      hash: canonicalStateHash(state),
      controllers: Object.fromEntries(Object.entries(state.regions).map(([id, r]) => [id, r.controller])),
      heads: Object.fromEntries(Object.entries(state.factions).map(([id, f]) => [id, f.head])),
      houses: Object.fromEntries(houses.map((id) => {
        const { head, exists, extinct_month, extinct_incident_id } = state.factions[id];
        const person = head === null ? null : state.persons[head];
        return [id, { head, exists, extinct_month, extinct_incident_id, head_alive: person?.alive }];
      })),
      retainers: Object.fromEntries(retainers.map((id) => {
        const { alive, faction } = state.persons[id];
        return [id, { alive, faction }];
      })),
      relations: Object.fromEntries(pairs.map(([a, b]) => [`${a}~${b}`, relationKind(state, a, b)])),
    });
  }
  return { months, chronicle: run.chronicle };
}

export function compare101(argv: string[]): void {
  const [baseRoot, candRoot, ...rest] = argv;
  if (!baseRoot || !candRoot) throw new Error('usage: --period101 <baseline_root> <candidate_root>');
  const opt = (name: string, fallback: string) => {
    const i = rest.indexOf(name);
    return i >= 0 ? rest[i + 1] : fallback;
  };
  const [endYear, endMonth] = opt('--common-end', '1567-12').split('-').map(Number);
  commonEnd = monthIndex(endYear, endMonth);
  const amplitudes = intList(opt('--amplitudes', '0,10,20,40'));
  const seeds = intList(opt('--seeds', '0:20'));
  const base = load(baseRoot);
  const cand = load(candRoot);
  const period = { period: base.world.period, meta: base.world.meta };
  const go = (input: ReturnType<typeof load>, worldSeed: number, amplitude: number) =>
    runWithNaming(structuredClone(input.world) as State, {
      worldSeed, amplitude, registry: input.registry, captureEveryMonth: true, catchInvariantErrors: true,
    });

  if (rest.includes('--stage2')) {
    for (const amplitude of amplitudes) {
      for (const seed of seeds) {
        const baseline = observeRouteRun(go(base, seed, amplitude), base.world);
        const candidate = observeRouteRun(go(cand, seed, amplitude), cand.world);
        console.log(JSON.stringify({ amplitude, seed, baseline, candidate }));
      }
    }
    return;
  }

  // 自己検査: 基準どうしの2回実行で同じ手順のハッシュが一致する
  const a = summarize(go(base, 0, 0), period);
  const b = summarize(go(base, 0, 0), period);
  const selfOk = a.hashes.length > 0 && a.hashes.every((h, i) => h === b.hashes[i]) && a.chronicle === b.chronicle;
  console.log(JSON.stringify({ kind: 'self_check', base_vs_base: selfOk, months: a.hashes.length }));
  if (!selfOk) throw new Error('self check failed');

  let runs = 0, mismatches = 0, aborted = 0;
  for (const amplitude of amplitudes) {
    for (const worldSeed of seeds) {
      const l = summarize(go(base, worldSeed, amplitude), period);
      const r = summarize(go(cand, worldSeed, amplitude), period);
      runs++;
      if (l.aborted || r.aborted) aborted++;
      const naming = namingDiff(l, r);
      const firstDiff = l.hashes.findIndex((h, i) => h !== r.hashes[i]);
      const row = {
        kind: 'run', amplitude, seed: worldSeed,
        months: l.hashes.length, candidate_months: r.hashes.length,
        chronicle_equal: l.chronicle === r.chronicle,
        hashes_equal: l.hashes.length === r.hashes.length && firstDiff < 0,
        naming_equal: naming.equal, naming_boundary_matches: naming.boundary,
        first_diff_month_offset: firstDiff,
      };
      if (!row.chronicle_equal || !row.hashes_equal || !row.naming_equal || l.hashes.length !== r.hashes.length) mismatches++;
      console.log(JSON.stringify(row));
    }
  }
  console.log(JSON.stringify({ kind: 'summary', runs, expected_runs: amplitudes.length * seeds.length, mismatches, aborted }));
  if (mismatches || aborted) process.exitCode = 1;
}
