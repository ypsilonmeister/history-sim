/**
 * V6: npm run gates -- --out-runs で出力した基準と候補の run 一覧を (振幅, seed, 目標ID) 単位で照合する（Issue #89、設計 §7-4）。
 * 使い方: node scripts/run-ts.mjs scripts/compare-trace-runs.ts <baseline-runs.json> <candidate-runs.json> [--amplitudes 0,10,20,40] [--seeds 0:20]
 */
import { parseArgs } from 'node:util';
import { intList, readJson, userPath } from './cli-common.ts';

export interface RunAssignment {
  exact: boolean;
  partial_or_better: boolean;
  passed: boolean;
}

export interface GateRunRow {
  amplitude: number;
  seed: number;
  aborted: boolean;
  trace: Record<string, boolean>;
  trace_assignments: Record<string, RunAssignment>;
  controllers: Record<string, Record<string, string | null>>;
  facts: Record<string, boolean>;
}

export interface TraceDiff {
  amplitude: number;
  seed: number;
  target: string;
  baseline: { exact: boolean; passed: boolean };
  candidate: { exact: boolean; passed: boolean };
}

export interface FactDiff {
  amplitude: number;
  seed: number;
  fact: string;
  baseline: boolean;
  candidate: boolean;
}

export interface CompareTraceSummary {
  expected_runs: number;
  baseline_runs: number;
  candidate_runs: number;
  aborted_baseline: number;
  aborted_candidate: number;
  target_ids: string[];
  fact_ids: string[];
  errors: string[];
  regressions: TraceDiff[];
  trace_diffs: TraceDiff[];
  fact_diffs: FactDiff[];
}

export function compareTraceRuns(
  baseline: GateRunRow[],
  candidate: GateRunRow[],
  opts: { amplitudes?: number[]; seeds?: number[]; guardAmplitudes?: number[] } = {},
): CompareTraceSummary {
  const amplitudes = opts.amplitudes ?? [0, 10, 20, 40];
  const seeds = opts.seeds ?? Array.from({ length: 20 }, (_, i) => i);
  const guard = new Set(opts.guardAmplitudes ?? [0, 10, 20]);
  const expectedKeys = amplitudes.flatMap((a) => seeds.map((s) => `${a}:${s}`));
  const errors: string[] = [];

  const indexRows = (rows: GateRunRow[], label: string): Map<string, GateRunRow> => {
    const map = new Map<string, GateRunRow>();
    for (const row of rows) {
      const key = `${row.amplitude}:${row.seed}`;
      if (map.has(key)) errors.push(`${label}: duplicate run ${key}`);
      map.set(key, row);
    }
    for (const key of expectedKeys) {
      if (!map.has(key)) errors.push(`${label}: missing run ${key}`);
    }
    for (const key of map.keys()) {
      if (!expectedKeys.includes(key)) errors.push(`${label}: unexpected run ${key}`);
    }
    return map;
  };

  const baseMap = indexRows(baseline, 'baseline');
  const candMap = indexRows(candidate, 'candidate');

  const abortedBaseline = baseline.filter((r) => r.aborted).length;
  const abortedCandidate = candidate.filter((r) => r.aborted).length;
  if (abortedBaseline > 0) errors.push(`baseline has ${abortedBaseline} aborted run(s)`);
  if (abortedCandidate > 0) errors.push(`candidate has ${abortedCandidate} aborted run(s)`);

  const sortedKeys = (obj: Record<string, unknown> | undefined) => Object.keys(obj ?? {}).sort();
  const baseTargetIds = sortedKeys(baseline[0]?.trace_assignments);
  const candTargetIds = sortedKeys(candidate[0]?.trace_assignments);
  if (JSON.stringify(baseTargetIds) !== JSON.stringify(candTargetIds)) {
    errors.push(`target ID sets differ: baseline=${baseTargetIds.join(',')} candidate=${candTargetIds.join(',')}`);
  }
  const baseFactIds = sortedKeys(baseline[0]?.facts);
  const candFactIds = sortedKeys(candidate[0]?.facts);
  if (JSON.stringify(baseFactIds) !== JSON.stringify(candFactIds)) {
    errors.push(`fact ID sets differ: baseline=${baseFactIds.join(',')} candidate=${candFactIds.join(',')}`);
  }

  const traceDiffs: TraceDiff[] = [];
  const regressions: TraceDiff[] = [];
  const factDiffs: FactDiff[] = [];

  for (const amplitude of amplitudes) {
    for (const seed of seeds) {
      const key = `${amplitude}:${seed}`;
      const b = baseMap.get(key);
      const c = candMap.get(key);
      if (!b || !c) continue;
      if (JSON.stringify(sortedKeys(b.trace_assignments)) !== JSON.stringify(baseTargetIds)) {
        errors.push(`baseline ${key}: target ID set mismatch`);
        continue;
      }
      if (JSON.stringify(sortedKeys(c.trace_assignments)) !== JSON.stringify(baseTargetIds)) {
        errors.push(`candidate ${key}: target ID set mismatch`);
        continue;
      }
      for (const target of baseTargetIds) {
        const ba = b.trace_assignments[target];
        const ca = c.trace_assignments[target];
        if (ba.exact !== ca.exact || ba.passed !== ca.passed) {
          const diff: TraceDiff = {
            amplitude,
            seed,
            target,
            baseline: { exact: ba.exact, passed: ba.passed },
            candidate: { exact: ca.exact, passed: ca.passed },
          };
          traceDiffs.push(diff);
          if (guard.has(amplitude) && ba.exact && ba.passed && !(ca.exact && ca.passed)) {
            regressions.push(diff);
          }
        }
      }
      for (const fact of baseFactIds) {
        if (b.facts[fact] !== c.facts[fact]) {
          factDiffs.push({ amplitude, seed, fact, baseline: b.facts[fact], candidate: c.facts[fact] });
        }
      }
    }
  }

  return {
    expected_runs: expectedKeys.length,
    baseline_runs: baseline.length,
    candidate_runs: candidate.length,
    aborted_baseline: abortedBaseline,
    aborted_candidate: abortedCandidate,
    target_ids: baseTargetIds,
    fact_ids: baseFactIds,
    errors,
    regressions,
    trace_diffs: traceDiffs,
    fact_diffs: factDiffs,
  };
}

export function main(argv: string[]): void {
  const { positionals, values } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      amplitudes: { type: 'string', default: '0,10,20,40' },
      seeds: { type: 'string', default: '0:20' },
      'guard-amplitudes': { type: 'string', default: '0,10,20' },
    },
  });
  if (positionals.length !== 2) {
    throw new Error('usage: compare-trace-runs.ts <baseline-runs.json> <candidate-runs.json> [--amplitudes 0,10,20,40] [--seeds 0:20]');
  }
  const baseline = readJson(userPath(positionals[0])) as GateRunRow[];
  const candidate = readJson(userPath(positionals[1])) as GateRunRow[];
  const summary = compareTraceRuns(baseline, candidate, {
    amplitudes: intList(values.amplitudes!),
    seeds: intList(values.seeds!),
    guardAmplitudes: intList(values['guard-amplitudes']!),
  });
  process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`);
  if (summary.errors.length > 0 || summary.regressions.length > 0) {
    process.exitCode = 1;
  }
}
