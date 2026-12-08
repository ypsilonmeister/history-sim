import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { canonicalStateHash, validateInvariants, type Intervention } from '../incident/index.ts';
import { defaultRegistry } from '../naming/index.ts';
import {
  checkpointScores, checkReferenceFacts, diffChronicles, diffSummaries, highlightIncidents, historyDeviations,
  interventionEffect, REFERENCE, runWithNaming, summarizeState, WORLD,
} from './index.ts';
import {
  diffLabel, factionFullLabel, factionLabel, factionStatusLabel, formatDiff, incidentTitle, interventionLabel,
} from './text.ts';
import { compareWorlds, describeInterventions, makeIncidentSpecimen } from '../../state/specimens.ts';

const MAY = 18725;
const script = fileURLToPath(new URL('../../../scripts/naming_oracle.py', import.meta.url));
const stat = (person_id: string, name: string, value: number, month_index = MAY): Intervention =>
  ({ month_index, kind: 'set_stat', person_id, stat: name, value });

const SCENARIO_A = [stat('oda-nobunaga', 'leadership', 30)];
// 信長の統率を下げて義元を生かすと、不満を持つ氏真が独立する
const INDEPENDENCE = [
  ...SCENARIO_A, stat('imagawa-ujizane', 'loyalty', 0), stat('imagawa-ujizane', 'ambition', 100),
];
const RUNS: { name: string; seed: number; amplitude: number; interventions: Intervention[] }[] = [
  { name: '無介入', seed: 0, amplitude: 0, interventions: [] },
  { name: '信長の統率を下げる', seed: 0, amplitude: 0, interventions: SCENARIO_A },
  { name: '義元の死亡', seed: 0, amplitude: 0, interventions: [{ month_index: MAY, kind: 'kill_person', person_id: 'imagawa-yoshimoto' }] },
  {
    name: '資源の手入れ', seed: 0, amplitude: 0, interventions: [
      { month_index: MAY, kind: 'set_resource', target_type: 'region', target_id: 'owari', field: 'garrison', value: 50 },
      { month_index: MAY + 3, kind: 'set_resource', target_type: 'faction', target_id: 'imagawa', field: 'exhaustion', value: 90 },
    ],
  },
  { name: '氏真の独立', seed: 0, amplitude: 0, interventions: INDEPENDENCE },
  {
    name: '同盟の手入れ', seed: 0, amplitude: 0, interventions: [
      { month_index: MAY, kind: 'set_relation', between: ['oda', 'imagawa'], relation: 'alliance' },
    ],
  },
  ...[1, 2, 3, 7].map((seed) => ({ name: `seed ${seed}`, seed, amplitude: 100, interventions: [] })),
];

const python = JSON.parse(execFileSync('python3', [script], {
  input: JSON.stringify(RUNS.map((r) => ({ type: 'integration', ...r }))), encoding: 'utf-8',
  maxBuffer: 512 * 1024 * 1024,
})) as any[];

const json = (value: unknown) => JSON.parse(JSON.stringify(value));
const run = (interventions: Intervention[] = []) => runWithNaming(WORLD, { interventions });
const baseline = run();

describe('E2 統合の Python parity', () => {
  it.each(RUNS.map((r, i) => [r.name, r, python[i]]))('%s', (_name, r, expected) => {
    const result = runWithNaming(WORLD, { worldSeed: r.seed, amplitude: r.amplitude, interventions: r.interventions });
    expect(result.stateHashes).toStrictEqual(expected.state_hashes);
    expect(json(result.state)).toStrictEqual(expected.state);
    expect(json(result.chronicle)).toStrictEqual(expected.chronicle);
    expect(json(result.decisionLog)).toStrictEqual(expected.decision_log);
    expect(result.rngCounters).toStrictEqual(expected.rng_counters);
    expect(json(result.namingReport)).toStrictEqual(expected.report);
    expect(json(result.diagnostics)).toStrictEqual(expected.diagnostics);
    expect(checkReferenceFacts(result.chronicle, REFERENCE)).toStrictEqual(expected.reference_facts);
    expect(checkpointScores(result.chronicle, result.seriesStates, REFERENCE)).toStrictEqual(expected.checkpoint_scores);
  });
});

describe('キーフレーム', () => {
  it.each([['無介入', []], ['手入れあり', [...SCENARIO_A, stat('imagawa-ujizane', 'valor', 99, MAY + 13)]]] as const)(
    '全月の復元が通しの実行と一致する（%s）', (_name, interventions) => {
      const result = run([...interventions]);
      expect(result.last - result.first + 1).toBe(32);
      expect(result.timeline.keyframes.size).toBe(7); // 開始前 + 6か月ごと5件 + 最終月
      // 順不同に引いて LRU と再実行の両方を通す
      for (const offset of [...Array(32).keys()].sort((a, b) => ((a * 13) % 32) - ((b * 13) % 32))) {
        const state = result.timeline.getStateAtMonth(result.first + offset);
        expect(canonicalStateHash(state)).toBe(result.stateHashes[offset]);
        validateInvariants(state);
      }
      expect(result.timeline.getStateAtMonth(result.first - 1).campaigns).toStrictEqual({});
      expect(() => result.timeline.getStateAtMonth(result.last + 1)).toThrow(RangeError);
    });
});

describe('引き戻しの体感確認（§11-10）', () => {
  it('A: 小さな手入れ1回が即座に差分になり、最終支配まで届く', () => {
    const current = run(SCENARIO_A);
    expect(baseline.state.regions.owari.controller).toBe('oda');
    expect(current.state.regions.owari.controller).toBe('imagawa');
    const diff = diffChronicles(baseline, current);
    const marks = highlightIncidents(current.chronicle, diff);
    const marked = current.chronicle.filter((i) => marks.has(i.incident_id));
    expect(marked.some((i) => i.kind === 'intervention')).toBe(true);
    expect(marked.some((i) => i.kind === 'control_changed')).toBe(true);
    expect([...diff.changed.map((c) => c.after.kind), ...diff.added.map((i) => i.kind)]).toContain('battle');
    const effect = interventionEffect(baseline, current, defaultRegistry());
    expect(effect.final.regions).toContain('owari');
    // B-2: 直接交戦していない斎藤家と美濃は変わらない
    expect(effect.final.regions).not.toContain('mino');
    expect(effect.final.factions).not.toContain('saito');
    expect(effect.final.persons.filter((p) => p.startsWith('saito-'))).toStrictEqual([]);
  });

  it('B-1: 行動に効かない手入れは、通し番号がずれても差分0件', () => {
    const current = run([stat('saito-yoshitatsu', 'politics', 10)]);
    expect(current.chronicle.map((i) => i.incident_id)).not.toStrictEqual(baseline.chronicle.map((i) => i.incident_id));
    expect(diffChronicles(baseline, current)).toStrictEqual({ added: [], removed: [], changed: [] });
    expect(diffSummaries(summarizeState(baseline.state), summarizeState(current.state)))
      .toStrictEqual({ regions: [], factions: [], persons: [] });
  });
});

describe('ダイジェスト・標本・比較', () => {
  const registry = defaultRegistry();

  it('無介入は史実からのずれが 0 件で、手入れありは決定論的な順位で返す', () => {
    expect(historyDeviations(baseline, REFERENCE, registry)).toStrictEqual([]);

    const current = run(SCENARIO_A);
    const deviations = historyDeviations(current, REFERENCE, registry);
    expect(deviations.length).toBeGreaterThan(0);
    expect(deviations[0].title).toBe('桶狭間の戦いは部分一致');
    expect(deviations[0].detail).toBe('結果: 期待=今川義元の戦死 / 実測=生存');
    expect(deviations.map((d) => d.title)).toContain('今川義元が尾張の合戦で戦死しなかった');
    // 未検証の系列（三河の松平支配）は出さない
    expect(deviations.some((d) => d.title.includes('松平の支配'))).toBe(false);
    expect(deviations.some((d) => d.title.includes('当主が今川氏真でない'))).toBe(true);
    expect(historyDeviations(run(SCENARIO_A), REFERENCE, registry)).toStrictEqual(deviations);
  });

  it('標本が最小内容と再現条件を持つ', () => {
    const current = run(SCENARIO_A);
    const specimen = makeIncidentSpecimen(current, { worldSeed: 0, amplitude: 0, interventions: SCENARIO_A }, registry);
    expect(specimen.replay).toMatchObject({
      worldId: 'okehazama_world', ruleVersion: 'e4-0.2', registryVersion: registry.registry_version,
      interventions: SCENARIO_A,
    });
    expect(specimen.namedEvents.some((e) => e.patternId === 'pat-1560-okehazama')).toBe(true);
    expect(specimen.unnamedMajorIncidents.some((i) => i.kind === 'control_changed')).toBe(true);
    expect(specimen.interventionLogs[0].label).toContain('95 → 30');
    expect(specimen.finalSummary.regionControllers.owari).toBe('imagawa');
    expect(specimen.finalSummary.personStatuses['oda-nobunaga']).toBeDefined();
    expect(specimen.finalSummary.factionStatuses.saito.exists).toBe(true);

    const base = makeIncidentSpecimen(baseline, { worldSeed: 0, amplitude: 0, interventions: [] }, registry);
    const comparison = compareWorlds(base, specimen);
    expect(comparison.regions.find((r) => r.id === 'owari')!.differs).toBe(true);
    expect(comparison.regions.find((r) => r.id === 'mino')!.differs).toBe(false);
    expect(comparison.chronicle.some((r) => r.differs)).toBe(true);
    const same = compareWorlds(base, base);
    expect([...same.chronicle, ...same.regions, ...same.persons, ...same.factions].some((r) => r.differs)).toBe(false);
  });
});

describe('E4 の表示（独立勢力・関係の手入れ）', () => {
  const registry = defaultRegistry();
  const current = run(INDEPENDENCE);
  const ID = 'fac_ind_imagawa-ujizane';

  it('独立勢力は「<人物名>方」で、「家」を重ねない', () => {
    expect(factionLabel(ID)).toBe('今川氏真方');
    expect(factionFullLabel(ID, current.state)).toBe('今川氏真方');
    expect(factionFullLabel('oda')).toBe('織田家');
    expect(factionLabel('fac_ind_nobody')).toBe('独立勢力');
    expect(factionStatusLabel(baseline.state, ID)).toBe('未成立');
    expect(formatDiff('imagawa', ID, current.state)).toBe('当事者: 期待=今川 / 実測=今川氏真方');
  });

  it('年代記・ダイジェスト・標本・比較に内部 ID が出ない', () => {
    const titles = current.chronicle.map((i) => incidentTitle(i, current.state));
    expect(titles).toContain('今川氏真の独立（今川から・駿河）');
    expect(titles).toContain('織田の調略見送り（今川氏真）');
    const specimen = makeIncidentSpecimen(current, { worldSeed: 0, amplitude: 0, interventions: INDEPENDENCE }, registry);
    const base = makeIncidentSpecimen(baseline, { worldSeed: 0, amplitude: 0, interventions: [] }, registry);
    const comparison = compareWorlds(base, specimen);
    expect(comparison.factions.find((r) => r.id === ID)!.label).toBe('今川氏真方');
    const shown = [
      ...titles,
      ...current.chronicle.flatMap((i) => i.state_diffs.map((d) => diffLabel(d, current.state))),
      ...historyDeviations(current, REFERENCE, registry).flatMap((d) => [d.title, d.detail]),
      ...Object.values(comparison).flat().flatMap((r) => [r.label, r.left, r.right]),
      ...specimen.unnamedMajorIncidents.map((i) => i.summary),
    ];
    expect(shown.filter((line) => /fac_ind_|house_ind_|\[object|undefined/.test(String(line)))).toStrictEqual([]);
  });

  it('関係の手入れと忠誠未設定の表記', () => {
    const ally: Intervention[] = [{ month_index: MAY, kind: 'set_relation', between: ['oda', 'imagawa'], relation: 'alliance' }];
    const allied = run(ally);
    const [log] = describeInterventions(allied.chronicle, allied.state, ally);
    expect(log.label).toMatch(/投入: 織田と今川の関係 .+ → 同盟$/);
    expect(interventionLabel(stat('oda-nobunaga', 'loyalty', 10), allied.state, null)).toContain('未設定 → 10');
    expect(diffLabel({ path: 'persons.oda-nobunaga.stats.loyalty', before: null, after: 10 }, allied.state))
      .toBe('織田信長 忠誠 未設定 → 10');
  });
});
