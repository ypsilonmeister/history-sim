/**
 * `npm run diff` の片側: 1条件を走らせ、比較に使う値だけを JSON にする。
 * 比較元が git の版のときは、このファイルをその版の作業ツリーへ複写して実行するので、
 * import は ../src の公開された口だけにする（cli-common などは使わない）。
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { worlds } from '../src/data/worlds.ts';
import { IncidentConfig, RULE_VERSION, type ConfigValues, type State } from '../src/engine/incident/index.ts';
import { checkReferenceFacts } from '../src/engine/integration/referenceFacts.ts';
import { runWithNaming } from '../src/engine/integration/runner.ts';
import { factionLabel, monthLabel, personLabel, regionLabel } from '../src/engine/integration/text.ts';
import { assignTargets } from '../src/engine/integration/trace.ts';
import { observe } from '../src/spine/observe.ts';
import { score } from '../src/spine/score.ts';

/** 背骨の項目は全国版だけに定義がある。 */
const SPINE_WORLD = 'national_1560';

export interface Job {
  world: string;
  config: Partial<ConfigValues>;
  amplitude: number;
  seeds: number[];
}

export interface SnapshotEvent {
  incident_id: string;
  kind: string;
  month_index: number;
  region_id: string | null;
  roles: Record<string, string | string[] | null>;
  outcome: Record<string, unknown>;
  causal_links: string[];
}

/** 月末の支配・当主・生死。 */
export interface MonthState {
  regions: Record<string, string | null>;
  heads: Record<string, string | null>;
  alive: Record<string, boolean>;
}

export interface SpineRow {
  id: string;
  label: string;
  required: boolean;
  passed: boolean;
  status: string;
  month: string | null;
}

export interface SeedRun {
  seed: number;
  spine: SpineRow[] | null;
}

export interface Snapshot {
  ruleVersion: string;
  seeds: SeedRun[];
  /** 以下は先頭のシードだけ。 */
  first: number;
  events: SnapshotEvent[];
  decisions: Record<number, Record<string, unknown>[]>;
  /** first から順の月末状態。 */
  months: MonthState[];
  labels: Record<string, string>;
}

const pick = <T, U>(table: Record<string, T>, f: (v: T) => U): Record<string, U> =>
  Object.fromEntries(Object.entries(table).map(([k, v]) => [k, f(v)]));

const names = (state: State): Record<string, string> => Object.fromEntries([
  ...Object.keys(state.regions).map((id) => [id, regionLabel(id)]),
  ...Object.keys(state.factions).map((id) => [id, factionLabel(id, state)]),
  ...Object.keys(state.persons).map((id) => [id, personLabel(state, id)]),
]);

export function snapshot(job: Job): Snapshot {
  const def = worlds()[job.world];
  if (!def) throw new Error(`unknown world: ${job.world}（${Object.keys(worlds()).join(', ')}）`);
  const out: Snapshot = {
    ruleVersion: RULE_VERSION, seeds: [], first: 0, events: [], decisions: {}, months: [], labels: {},
  };
  job.seeds.forEach((seed, index) => {
    const run = runWithNaming(def.world, {
      registry: def.registry, worldSeed: seed, amplitude: job.amplitude, captureStateHashes: false,
      captureEveryMonth: true, config: new IncidentConfig(job.config),
    });
    let spine: SpineRow[] | null = null;
    if (job.world === SPINE_WORLD) {
      const facts = checkReferenceFacts(run.chronicle, def.reference, (m) => run.timeline.getStateAtMonth(m));
      const observation = observe(run, assignTargets(run, def.traceTargets), facts, def.traceTargets);
      spine = score(observation).rows.map((r) => ({
        id: r.id, label: r.label, required: r.required, passed: r.status === '合格（発生）', status: r.status,
        month: r.month === null ? null : monthLabel(r.month),
      }));
    }
    out.seeds.push({ seed, spine });
    if (index > 0) return;
    out.first = run.first;
    out.events = run.chronicle.map(({ incident_id, kind, month_index, region_id, roles, outcome, causal_links }) =>
      ({ incident_id, kind, month_index, region_id, roles, outcome, causal_links }));
    for (const { month_index, factions } of run.decisionLog) {
      out.decisions[month_index] = factions as unknown as Record<string, unknown>[];
    }
    for (let m = run.first; m <= run.last; m++) {
      const s = run.seriesStates[m];
      out.months.push({
        regions: pick(s.regions, (r) => r.controller),
        heads: pick(s.factions, (f) => f.head),
        alive: pick(s.persons, (p) => p.alive),
      });
    }
    out.labels = { ...names(def.world), ...names(run.state) };
  });
  return out;
}

/** 別の版で実行するときの入口: <job.json> <out.json> */
export function main(args: string[]): void {
  const [job, out] = args;
  if (!job || !out) throw new Error('usage: diff-snapshot.ts <job.json> <out.json>');
  writeFileSync(out, JSON.stringify(snapshot(JSON.parse(readFileSync(job, 'utf-8')) as Job)));
}
