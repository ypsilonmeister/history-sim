import { describe, expect, it } from 'vitest';
import { canonicalStateHash, RULE_VERSION, validateInvariants, type Intervention } from '../engine/incident/index.ts';
import { defaultRegistry } from '../engine/naming/index.ts';
import {
  diffChronicles, diffSummaries, highlightIncidents, historyDeviations,
  interventionEffect, REFERENCE, summarizeState, WORLD,
} from '../engine/integration/index.ts';
import { getWorld, lookupWorld } from '../data/worlds.ts';
import { checkReferenceFacts } from '../engine/integration/referenceFacts.ts';
import { runWithNaming } from './realRuns.ts';
import {
  diffLabel, factionFullLabel, factionLabel, factionStatusLabel, formatDiff, incidentTitle, interventionLabel,
} from '../engine/integration/text.ts';
import { describeInterventions } from '../state/specimenBase.ts';
import { compareWorlds, makeIncidentSpecimen } from '../state/specimens.ts';

const MAY = 18725;
const stat = (person_id: string, name: string, value: number, month_index = MAY): Intervention =>
  ({ month_index, kind: 'set_stat', person_id, stat: name, value });

const SCENARIO_A = [stat('oda-nobunaga', 'leadership', 0)];
// 信長の統率を下げて義元を生かすと、不満を持つ氏真が独立する
const INDEPENDENCE = [
  stat('oda-nobunaga', 'leadership', 30), stat('imagawa-ujizane', 'loyalty', 0), stat('imagawa-ujizane', 'ambition', 100),
];
const run = (interventions: Intervention[] = []) => runWithNaming(WORLD, { interventions });
const baseline = run();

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
    // e4-0.46（Issue #313）で攻囲が既定有効になり、信長弱体化時に斎藤の横取りではなく今川が尾張を直接奪取する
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
    const current = run([stat('saito-tatsuoki', 'politics', 10)]);
    expect(current.chronicle.map((i) => i.incident_id)).not.toStrictEqual(baseline.chronicle.map((i) => i.incident_id));
    expect(diffChronicles(baseline, current)).toStrictEqual({ added: [], removed: [], changed: [] });
    expect(diffSummaries(summarizeState(baseline.state), summarizeState(current.state)))
      .toStrictEqual({ regions: [], factions: [], persons: [] });
  });
});

describe('統合用の世界の縦断', () => {
  it('第1月の判断（初期値の仮値を1つ動かすと桶狭間が消えうる）', () => {
    expect(baseline.decisionLog[0].factions.map(({ faction, reason, score, target }) =>
      [faction, reason, score, target].filter((v) => v !== undefined))).toStrictEqual([
      ['imagawa', 'invade', 186, 'owari'], ['matsudaira', 'cannot_maintain_army'],
      ['oda', 'no_candidate'], ['saito', 'no_candidate'],
    ]);
  });

  it('無介入は元康が翌月に自立し、半年後に織田と結び、今川と松平が期末まで残る', () => {
    const when = (kind: string) => baseline.chronicle.filter((i) => i.kind === kind).map((i) => i.month_index);
    expect(when('vassal_independence')).toStrictEqual([MAY + 1]);
    expect(when('alliance_formed')).toStrictEqual([MAY + 7]);
    expect([baseline.state.factions.imagawa.exists, baseline.state.factions.matsudaira.exists]).toStrictEqual([true, true]);
  });

  it('義元が生き残る世界では元康は自立しない', () => {
    expect(run(SCENARIO_A).chronicle.filter((i) => i.kind === 'vassal_independence')).toStrictEqual([]);
  });
});

describe('ダイジェスト・標本・比較', () => {
  const registry = defaultRegistry();

  it('無介入のずれは目標に無い合戦だけで、手入れありは決定論的な順位で返す', () => {
    // §11-51（e4-0.23）で駿河の合戦の月が動き、e4-0.46（攻囲既定化）で松平→駿河の消耗連戦4件が減った（13→9）
    expect(historyDeviations(baseline, REFERENCE, registry)
      .map((d) => `${d.detail} ${d.title.replace(/・(?:[^・]*勝利|引き分け)・損害.*$/, '）')}`)).toStrictEqual([
      ['1560-08', '美濃', '織田対斎藤'], ['1560-08', '尾張', '斎藤対織田'], ['1560-11', '尾張', '松平対織田'],
      ['1561-01', '尾張', '斎藤対織田'], ['1561-01', '駿河', '松平対今川'], ['1561-10', '駿河', '松平対今川'],
      ['1562-01', '美濃', '織田対斎藤'], ['1562-01', '尾張', '斎藤対織田'], ['1562-09', '美濃', '織田対斎藤'],
    ].map(([month, region, sides]) => `${month} 史実にない大事件: ${region}の合戦（${sides}）`));

    const current = run(SCENARIO_A);
    const deviations = historyDeviations(current, REFERENCE, registry);
    expect(deviations.length).toBeGreaterThan(0);
    // 順位は時期窓の開始月。自立の窓は桶狭間より前に始まるので先に並ぶ
    expect(deviations[0].title).toBe('松平元康の岡崎自立は未成立');
    // e4-0.46 で今川が尾張を攻囲する展開になり、桶狭間パターンは勝敗・生死差分つきの部分一致になる（DESIGN.md §4）
    expect(deviations[1].title).toBe('尾張の合戦で織田が勝たなかった');
    expect(deviations[2].title).toBe('桶狭間の戦いは部分一致');
    expect(deviations[2].detail).toContain('勝敗: 史実は守備側の勝利、この世界は攻撃側の勝利');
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
      worldId: 'okehazama_world', ruleVersion: RULE_VERSION, registryVersion: registry.registry_version,
      interventions: SCENARIO_A,
    });
    expect(specimen.namedEvents.some((e) => e.patternId === 'pat-1560-okehazama')).toBe(true);
    expect(specimen.unnamedMajorIncidents.some((i) => i.kind === 'control_changed')).toBe(true);
    expect(specimen.interventionLogs[0].label).toContain('95 → 0');
    expect(specimen.finalSummary.regionControllers.owari).toBe('imagawa');
    expect(specimen.finalSummary.personStatuses['oda-nobunaga']).toBeDefined();
    expect(specimen.finalSummary.factionStatuses.saito.exists).toBe(true);

    const base = makeIncidentSpecimen(baseline, { worldSeed: 0, amplitude: 0, interventions: [] }, registry);
    const comparison = compareWorlds(base, specimen, lookupWorld);
    expect(comparison.regions.find((r) => r.id === 'owari')!.differs).toBe(true);
    expect(comparison.regions.find((r) => r.id === 'mino')!.differs).toBe(false);
    expect(comparison.chronicle.some((r) => r.differs)).toBe(true);
    const same = compareWorlds(base, base, lookupWorld);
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
    expect(formatDiff('imagawa', ID, current.state)).toBe('当事者: 史実は今川、この世界は今川氏真方');
  });

  it('年代記・ダイジェスト・標本・比較に内部 ID が出ない', () => {
    const titles = current.chronicle.map((i) => incidentTitle(i, current.state));
    expect(titles).toContain('今川氏真の独立（今川から・駿河）');
    // e4-0.26（§11-61）以降、忠誠0の氏真は調略の計画対象から外れるため、かつての「織田の調略見送り（今川氏真）」は発生しない
    expect(titles.some((t) => t.includes('調略') && t.includes('今川氏真'))).toBe(false);
    const specimen = makeIncidentSpecimen(current, { worldSeed: 0, amplitude: 0, interventions: INDEPENDENCE }, registry);
    const base = makeIncidentSpecimen(baseline, { worldSeed: 0, amplitude: 0, interventions: [] }, registry);
    const comparison = compareWorlds(base, specimen, lookupWorld);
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

it('縦切りは義元の戦死と氏真の家督継承を照合する', () => {
  const id = 'ujizane_succeeded_imagawa';
  const label = '義元の戦死に続く今川氏真の継承が起きなかった';
  expect(checkReferenceFacts(baseline.chronicle, REFERENCE)[id]).toBe(true);
  expect(getWorld('okehazama_world')!.factLabels[id]).toBe(label);
  const chronicle = baseline.chronicle.filter((i) => i.kind !== 'succession' || i.roles.faction !== 'imagawa');
  expect(historyDeviations({ ...baseline, chronicle }, REFERENCE, defaultRegistry()).map((d) => d.title)).toContain(label);
});
