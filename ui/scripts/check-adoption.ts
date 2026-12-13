/** Issue #71 の受け入れ線を、保存したシード別出力に適用する。 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { getWorld } from '../src/data/worlds.ts';
import { gateFailures } from '../src/integration/gateDefaults.ts';
import { compareStubFrontControl } from '../src/engine/integration/stubFrontControl.ts';

type Side = Parameters<typeof compareStubFrontControl>[0][number];
type InvasionRun = Side & {
  moves: [string, number, string][];
  invaded: boolean;
  schedule: { kind: string; outcome: { scheduled: string; reason?: string } }[];
  kenshinAliveAtKawanakajima: boolean | null;
};
type Batch = { amplitudes: { amplitude: number; runs: InvasionRun[] }[] };
type GateRun = {
  seed: number; amplitude: number; trace: Record<string, boolean>; facts: Record<string, boolean>;
  trace_assignments: Record<string, { exact: boolean }>;
};
const seeds = Array.from({ length: 20 }, (_, seed) => seed);

function ordered<T extends { seed: number }>(rows: T[]) {
  const sorted = [...rows].sort((a, b) => a.seed - b.seed);
  assert.deepEqual(sorted.map(row => row.seed), seeds);
  return sorted;
}

function metricFailures(row: Record<string, boolean>, ids: string[]) {
  assert.deepEqual(Object.keys(row).sort(), [...ids].sort());
  for (const id of ids) assert.equal(typeof row[id], 'boolean', id);
  return ids.filter(id => !row[id]);
}

export function main([out, baseline, mode]: string[]) {
  const read = (name: string, dir = out) => JSON.parse(readFileSync(join(dir, name + '.json'), 'utf8'));
  const spec = getWorld('national_1560')!;
  const traceIds = spec.traceTargets.targets.filter(t => ['exact', 'partial', 'equivalent'].includes(t.tier))
    .map(t => t.event_id);
  const factIds = spec.reference.reference_facts.map(f => f.id);
  const report = read('gates');
  assert.deepEqual(report.seeds, seeds);
  assert.deepEqual(report.amplitudes, [0]);
  for (const value of [report.generation.amplitude_zero_exact_gate.passed,
    report.generation.trace.amplitude_zero.passed, report.world.counterfactual.passed,
    report.determinism.determinism_ok, report.determinism.amplitude_zero_reproducible,
    report.determinism.t01_non_interference_ok]) {
    assert.equal(typeof value, 'boolean');
  }
  assert(Number.isSafeInteger(report.classification.misclassified));
  assert(Number.isSafeInteger(report.world.invariant_violation_count));
  const gate = gateFailures(report);
  const exit = readFileSync(join(out, 'gates.exit'), 'utf8').trim();
  assert.equal(exit, gate.length ? '1' : '0', 'Gate exit code and report disagree');
  const rows = ordered<GateRun>(read('gates-runs'));
  const base = ordered<GateRun>(read('gates-runs', baseline));
  const trace = rows.flatMap(({ seed, amplitude, trace }) => {
    assert.equal(amplitude, 0);
    return metricFailures(trace, traceIds).map(id => ({ seed, id }));
  });
  const facts = rows.flatMap(({ seed, facts }, index) => {
    metricFailures(base[index].facts, factIds);
    return metricFailures(facts, factIds).map(id => ({ seed, id, baseline: base[index].facts[id] }));
  });
  const G1 = { gate, trace };
  if (mode === 'gates') {
    console.log(JSON.stringify({ G1, G2: facts }, null, 2));
    return;
  }

  const batches = (file: string, expected: number[]) => {
    const { amplitudes }: Batch = read(file);
    assert.deepEqual(amplitudes.map(row => row.amplitude), expected);
    return amplitudes.map(({ runs }) => ordered(runs));
  };
  const amps = [0, 10, 20, 40];
  const e1 = batches('e1', amps);
  const e2 = batches('e2', amps);
  const [hojo] = batches('e3', [0]);
  const g3 = ordered<{ seed: number; exact: boolean; passed: boolean }>(read('g3'));
  const h4 = ordered<{ seed: number; exact: boolean }>(read('h4'));
  for (const row of g3) {
    assert.equal(typeof row.passed, 'boolean');
    assert.equal(typeof row.exact, 'boolean');
  }
  for (const row of h4) assert.equal(typeof row.exact, 'boolean');
  for (const row of hojo) assert.equal(typeof row.kenshinAliveAtKawanakajima, 'boolean');
  const first = Math.min(...spec.world.factions.uesugi.stub!.schedule.filter(e => e.action === 'invade')
    .map(e => e.month_index));
  const invasionLimits = [0, 4, 6, 7];
  const G4 = e1.flatMap((runs, index) => {
    const amplitude = amps[index];
    const details = runs.flatMap(({ seed, held, moves }) => {
      assert(Array.isArray(held) && Array.isArray(moves));
      const violations = moves.filter(([, month]) => amplitude === 0 || month > first);
      return held.length || violations.length ? [{ amplitude, seed, held, moves: violations }] : [];
    });
    const invasionRuns = runs.filter(({ invaded, moves }) => {
      assert.equal(invaded, moves.some(([kind]) => kind === 'invasion_launched'));
      return invaded;
    });
    return [...details, ...(invasionRuns.length > invasionLimits[index]
      ? [{ amplitude, limit: invasionLimits[index], invaded: invasionRuns.map(({ seed, moves }) => ({ seed, moves })) }]
      : [])];
  });
  const scheduled = (id: string) => hojo.flatMap(({ seed, schedule }) => {
    const events = schedule.filter(i => i.outcome.scheduled === id);
    return events.some(i => i.kind === 'invasion_launched')
      && !events.some(i => i.kind === 'intent_rejected' && i.outcome.reason === 'insufficient_resources')
      ? [] : [{ seed, events }];
  });
  const matches = compareStubFrontControl(e1[0], e2[0]);
  const controlCounts = e2.slice(1).map((runs, index) => ({
    amplitude: amps[index + 1], held: runs.filter(r => r.held.length > 0).length,
    invaded: runs.filter(r => r.invaded).length,
  }));
  console.log(JSON.stringify({
    G1, G2: facts,
    G3: g3.filter((row, index) => !row.passed || row.exact !== rows[index].trace_assignments['evt-1560-okehazama'].exact),
    G4, H1: scheduled('uesugi-1560-etsuzan'),
    H2: hojo.filter(r => r.kenshinAliveAtKawanakajima !== true).map(r => r.seed),
    H3: scheduled('uesugi-1561-kawanakajima'), H4: h4.filter(r => r.exact !== true),
    E2_0: matches.filter(r => !r.passed), E2_1: controlCounts.filter(r => r.held <= 10 || r.invaded === 0),
    observations: { matches: matches.map(({ seed, held, matches }) => ({ seed, held, matches })), controlCounts },
  }, null, 2));
}
