/**
 * Issue #127 P3: 全国の仮置き（新しい地域・仮勢力）が、既存18地域の結果を変えないことを確かめる。
 * 基準ルート（仮置きを足す前）と候補ルートの全国版入力を、振幅 × シードごとに走らせ、
 * (a) 既存地域だけを射影した月末の controller/occupier のハッシュ、(b) 年代記の全文、
 * (c) 命名の結果、を突き合わせる。ずれたら、最初にずれた月・地域・勢力を出す。
 * 使い方: node scripts/run-ts.mjs scripts/compare-stubs127.ts <baseline_root> <candidate_root> [--amplitudes 0] [--seeds 0:20]
 * 出力は JSON Lines。末尾の summary 行の mismatches が 0 で合格。
 */
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { type State } from '../src/engine/incident/index';
import { runWithNaming, type IntegrationResult } from '../src/engine/integration/runner';
import { buildRegistry, mergePatternData } from '../src/engine/naming/index';
import { intList, readJson } from './cli-common';

function load(root: string) {
  const read = (name: string) => readJson(resolve(root, 'data', name + '.json'));
  return {
    world: read('national/world_1560') as State,
    registry: buildRegistry(mergePatternData(read('patterns/s0_patterns'), read('national/patterns'))),
  };
}

const sha = (v: unknown) => createHash('sha256').update(JSON.stringify(v)).digest('hex').slice(0, 16);

/** 既存の地域・勢力だけを射影した月ごとの状態 */
function projection(run: IntegrationResult, regions: string[], factions: string[]) {
  const months: Record<number, unknown> = {};
  for (let m = run.first; m <= run.last; m++) {
    const s = run.timeline.getStateAtMonth(m);
    months[m] = {
      regions: regions.map((id) => [id, s.regions[id].controller, s.regions[id].occupier]),
      factions: factions.map((id) => [id, s.factions[id].status, s.factions[id].head]),
    };
  }
  return months;
}

const opt = (rest: string[], name: string, dflt: string) => {
  const i = rest.indexOf(name);
  return i >= 0 ? rest[i + 1] : dflt;
};

export function main(argv: string[]): void {
  const [baseRoot, candRoot, ...rest] = argv;
  const amplitudes = intList(opt(rest, '--amplitudes', '0'));
  const seeds = intList(opt(rest, '--seeds', '0:20'));
  const base = load(baseRoot);
  const cand = load(candRoot);
  const regions = Object.keys(base.world.regions);
  const factions = Object.keys(base.world.factions);
  const go = (input: ReturnType<typeof load>, worldSeed: number, amplitude: number) =>
    runWithNaming(structuredClone(input.world) as State, {
      worldSeed, amplitude, registry: input.registry, captureEveryMonth: true, catchInvariantErrors: true,
    });

  let runs = 0;
  let mismatches = 0;
  for (const amplitude of amplitudes) {
    for (const seed of seeds) {
      const l = go(base, seed, amplitude);
      const r = go(cand, seed, amplitude);
      const pl = projection(l, regions, factions);
      const pr = projection(r, regions, factions);
      const firstDiff = Object.keys(pl).find((m) => sha(pl[Number(m)]) !== sha(pr[Number(m)]));
      const chronicleSame = JSON.stringify(l.chronicle) === JSON.stringify(r.chronicle);
      const namingSame = JSON.stringify(l.namingReport?.matches ?? []) === JSON.stringify(r.namingReport?.matches ?? []);
      const projectionSame = firstDiff === undefined;
      runs++;
      if (!chronicleSame || !namingSame || !projectionSame) mismatches++;
      console.log(JSON.stringify({
        kind: 'run', amplitude, seed, projection_hash: sha(pl), projectionSame, chronicleSame, namingSame,
        first_diff_month: firstDiff === undefined ? null : Number(firstDiff),
        first_diff: firstDiff === undefined ? null : { baseline: pl[Number(firstDiff)], candidate: pr[Number(firstDiff)] },
        chronicle_len: [l.chronicle.length, r.chronicle.length],
        aborted: [l.abortedOnInvariantViolation, r.abortedOnInvariantViolation],
      }));
    }
}
  console.log(JSON.stringify({ kind: 'summary', runs, expected_runs: amplitudes.length * seeds.length, mismatches }));
}
