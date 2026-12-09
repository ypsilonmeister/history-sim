/** イベント別トレースの計測と、その表示・ゲート・フィットへの接続。 */
import { describe, expect, it } from 'vitest';
import events from '@data/pilot/events.json';
import { IncidentConfig, type Incident } from '../incident/index.ts';
import { buildRegistry, defaultRegistry, Namer, type NamingReport } from '../naming/index.ts';
import { historyDeviations } from './digest.ts';
import { fitParameters } from './fitting.ts';
import { evaluateFourAxes } from './gates.ts';
import { runWithNaming, type IntegrationResult } from './runner.ts';
import { formatDiff } from './text.ts';
import {
  assignTargets, defaultTraceTargets, exactPatternIds, parseTraceTargets, traceRates, traceReport,
  type TraceTargets,
} from './trace.ts';
import { REFERENCE, WORLD } from './world.ts';

const TARGETS = defaultTraceTargets();
const registry = defaultRegistry();
const baseline = runWithNaming(WORLD, {});

const OKE = 'evt-1560-okehazama';
const OKAZAKI = 'evt-1560-motoyasu-okazaki';
const WITHDRAWAL = 'evt-1560-imagawa-withdrawal';
const MIKAWA = 'evt-1560-motoyasu-mikawa';
const DEATH = 'evt-1561-yoshitatsu-death';
const MORIBE = 'evt-1561-moribe';
const PEACE = 'evt-1561-oda-matsudaira-peace';
const MORIBE_END = 'evt-1562-moribe-withdrawal';
const KAMINOGO = 'evt-1562-kaminogo';

const incident = (
  incident_id: string, kind: string, month_index: number, roles: Incident['roles'],
  extra: Partial<Incident> = {},
): Incident => ({
  incident_id, kind, month_index, campaign_id: null, region_id: null, roles, causal_links: [], outcome: {},
  state_diffs: [], factors: [], ...extra,
} as Incident);

const battle = (id: string, month: number, attacker: string, defender: string, region: string, extra = {}) =>
  incident(id, 'battle', month, { attacker, defender }, { region_id: region, ...extra });

/** 全目標の出来事がそろった人工の年代記。 */
const FULL: Incident[] = [
  battle('b-oke', 18725, 'imagawa', 'oda', 'owari', {
    campaign_id: 'c-oke',
    roles: {
      attacker: 'imagawa', defender: 'oda', attacker_commander: 'imagawa-yoshimoto', defender_commander: 'oda-nobunaga',
    },
    outcome: { battle_outcome: 'defender_victory' },
  }),
  incident('d-yoshimoto', 'person_died', 18725, { person: 'imagawa-yoshimoto' },
    { causal_links: ['b-oke'], outcome: { reason: 'battle' } }),
  incident('r-imagawa', 'retreat', 18725, { attacker: 'imagawa' },
    { region_id: 'owari', campaign_id: 'c-oke', causal_links: ['d-yoshimoto'] }),
  incident('v-matsudaira', 'vassal_independence', 18725, { faction: 'matsudaira', overlord: 'imagawa' },
    { region_id: 'mikawa' }),
  battle('b-mikawa', 18730, 'imagawa', 'matsudaira', 'mikawa'),
  incident('d-yoshitatsu', 'person_died', 18737, { person: 'saito-yoshitatsu' }, { outcome: { reason: 'illness' } }),
  incident('s-tatsuoki', 'succession', 18737, { faction: 'saito', successor: 'saito-tatsuoki' },
    { causal_links: ['d-yoshitatsu'] }),
  battle('b-moribe', 18737, 'oda', 'saito', 'mino', { campaign_id: 'c-moribe' }),
  incident('a-peace', 'alliance_formed', 18741, { factions: ['matsudaira', 'oda'] }),
  incident('r-oda', 'retreat', 18746, { attacker: 'oda' }, { region_id: 'mino', campaign_id: 'c-moribe' }),
  battle('b-kaminogo', 18746, 'matsudaira', 'imagawa', 'suruga'),
];

const worldRef = {
  pre_state_snapshots: {
    by_month: {
      18725: {
        persons: { 'imagawa-yoshimoto': { alive: true }, 'oda-nobunaga': { alive: true } },
        relations: [{ between: ['imagawa', 'oda'], kind: 'war' }],
      },
    },
  },
  observation: { observed_through_month: 18756, death_records_complete: true, succession_records_complete: true },
};

const artificial = (chronicle: Incident[], used = registry): IntegrationResult => ({
  ...baseline, chronicle, namingReport: new Namer(used).evaluate(chronicle, worldRef),
});

const passedIds = (run: IntegrationResult, targets: TraceTargets = TARGETS) =>
  Object.entries(assignTargets(run, targets)).filter(([, a]) => a.passed).map(([id]) => id);

describe('目標データ', () => {
  it('events.json の15件と過不足なく一致し、分母は9件', () => {
    const ids = (list: { id: string; order: number }[]) => list.map((e) => [e.id, e.order]).sort();
    expect(ids(TARGETS.targets.map((t) => ({ id: t.event_id, order: t.order })))).toStrictEqual(ids(events.events));
    const count = (tier: string) => TARGETS.targets.filter((t) => t.tier === tier).length;
    expect(['exact', 'partial', 'equivalent', 'subsumed', 'excluded'].map(count)).toStrictEqual([1, 4, 4, 3, 3]);
    for (const t of TARGETS.targets) {
      if (t.pattern_id) expect(registry.patterns.map((p) => p.pattern_id)).toContain(t.pattern_id);
    }
    expect(exactPatternIds(registry, TARGETS)).toStrictEqual(['pat-1560-okehazama']);
  });

  it('不正な参照と欠けた項目は読込で失敗する', () => {
    const broken = (id: string, change: (t: any) => void) => {
      const data = structuredClone(TARGETS);
      change(data.targets.find((t) => t.event_id === id));
      return () => parseTraceTargets(data);
    };
    // 自分自身、後ろの equivalent、subsumed、excluded、存在しない id
    for (const after of [WITHDRAWAL, KAMINOGO, 'evt-1560-otaka-supply', 'evt-1562-kiyosu-visit', 'evt-x']) {
      expect(broken(WITHDRAWAL, (t) => { t.rule.after_event = after; })).toThrow(/bad after_event/);
    }
    expect(broken(KAMINOGO, (t) => { t.rule.after_event = WITHDRAWAL; })).not.toThrow();
    expect(broken(WITHDRAWAL, (t) => { delete t.rule.after_event; })).toThrow(/follows needs after_event/);
    expect(broken(WITHDRAWAL, (t) => { t.rule.follows = 'yes'; })).toThrow(/follows must be/);
    expect(broken(OKE, (t) => { delete t.pattern_id; })).toThrow(/needs pattern_id/);
    expect(broken('evt-1562-kiyosu-visit', (t) => { delete t.reason; })).toThrow(/needs reason/);
    expect(broken('evt-1560-otaka-supply', (t) => { t.parent = 'evt-x'; })).toThrow(/parent/);
  });
});

describe('割り当て', () => {
  it('全部そろえば9件が成立し、複合一致の全件を使う', () => {
    const assigned = assignTargets(artificial(FULL), TARGETS);
    expect(Object.keys(assigned)).toHaveLength(9);
    expect(Object.values(assigned).every((a) => a.passed)).toBe(true);
    expect(assigned[OKE].incident_ids).toStrictEqual(['b-oke', 'd-yoshimoto']);
    expect(assigned[DEATH].incident_ids).toStrictEqual(['d-yoshitatsu', 's-tatsuoki']);
    expect(assigned[WITHDRAWAL].incident_ids).toStrictEqual(['r-imagawa']);
    expect(traceReport(new Map([[0, [artificial(FULL)]]]), artificial(FULL), TARGETS).amplitude_zero.passed).toBe(true);
  });

  it('1つの出来事は1つの目標にしか使わない', () => {
    // 西三河の合戦を東三河の目標にも数えられる規則にしても、二重には割り当てない
    const data = structuredClone(TARGETS);
    data.targets.find((t) => t.event_id === KAMINOGO)!.rule = structuredClone(
      data.targets.find((t) => t.event_id === MIKAWA)!.rule);
    const run = artificial(FULL.filter((i) => i.incident_id !== 'b-kaminogo'));
    expect(passedIds(run, data)).toContain(MIKAWA);
    expect(passedIds(run, data)).not.toContain(KAMINOGO);
  });

  it('after_event は、前提の割り当てがあり同じ月以降であることを要求する', () => {
    const without = artificial(FULL.filter((i) => i.incident_id !== 'v-matsudaira'));
    expect(passedIds(without)).not.toContain(MIKAWA);
    expect(passedIds(without)).not.toContain(KAMINOGO);
    const early = artificial(FULL.map((i) => (i.incident_id === 'r-oda' ? { ...i, month_index: 18730 } : i)));
    expect(passedIds(early)).toContain(MORIBE);
    expect(passedIds(early)).not.toContain(MORIBE_END);
  });

  it('撤退は、前提の合戦と同じ作戦か、その合戦を直接の原因とするものだけを数える', () => {
    const retreats = (extra: Partial<Incident>) => passedIds(artificial(FULL.map((i) =>
      (i.kind === 'retreat' ? { ...i, campaign_id: 'c-other', causal_links: ['d-other'], ...extra } : i))));
    for (const unrelated of [retreats({}), retreats({ campaign_id: null })]) {
      expect(unrelated).toContain(MORIBE);
      expect(unrelated).not.toContain(MORIBE_END);
      expect(unrelated).not.toContain(WITHDRAWAL);
    }
    expect(retreats({ causal_links: ['b-moribe'] })).toContain(MORIBE_END);
    expect(retreats({ causal_links: ['d-yoshimoto'] })).toContain(WITHDRAWAL);
    // 作戦 ID が両方とも無いことは、同じ作戦の根拠にしない
    const unknown = artificial(FULL.map((i) => ({ ...i, campaign_id: null })));
    expect(passedIds(unknown)).not.toContain(MORIBE_END);
  });

  it('同じパターンを指す2目標は、同じ出来事を二重に使わない', () => {
    // id は複合一致の構成要素。主の出来事以外が重なる場合も使わない
    for (const id of [OKE, MORIBE]) {
      const data = structuredClone(TARGETS);
      const source = data.targets.find((t) => t.event_id === id)!;
      Object.assign(data.targets.find((t) => t.event_id === PEACE)!,
        { tier: source.tier, pattern_id: source.pattern_id });
      expect(assignTargets(artificial(FULL), data)[id].passed).toBe(true);
      expect(assignTargets(artificial(FULL), data)[PEACE])
        .toMatchObject({ passed: false, exact: false, partial_or_better: false, incident_ids: [] });
    }
    // 出来事が2件あれば、それぞれに1件ずつ割り当てる
    const data = structuredClone(TARGETS);
    data.targets.find((t) => t.event_id === PEACE)!.pattern_id = 'pat-1561-moribe';
    const twice = assignTargets(artificial([
      battle('b-early', 18736, 'oda', 'saito', 'mino'), battle('b-late', 18739, 'oda', 'saito', 'mino'),
    ]), data);
    expect([twice[MORIBE].incident_ids, twice[PEACE].incident_ids]).toStrictEqual([['b-early'], ['b-late']]);
  });

  it('複合一致の一部だけが使用済みでも割り当てない', () => {
    const data = structuredClone(TARGETS);
    data.targets.find((t) => t.event_id === PEACE)!.pattern_id = 'pat-1561-moribe';
    const run = artificial(FULL);
    const match = (ids: string[]) => ({
      match_id: ids.join('+'), pattern_id: 'pat-1561-moribe', primary_incident_id: ids[0],
      candidate_incident_ids: ids, status: 'exact', resolution_state: 'accepted',
    });
    run.namingReport = {
      matches: [match(['b-moribe', 'd-yoshitatsu']), match(['b-mikawa', 'd-yoshitatsu'])], conflicts: [],
    } as unknown as NamingReport;
    // 早い b-mikawa 側が先に取り、共有する d-yoshitatsu を持つもう一方は残らない
    expect(assignTargets(run, data)[PEACE].passed).toBe(false);
  });

  it('目標段位に届かない出来事は不合格で、観測は残る', () => {
    const survived = artificial(FULL.filter((i) => i.incident_id !== 'd-yoshimoto'));
    expect(assignTargets(survived, TARGETS)[OKE])
      .toMatchObject({ passed: false, exact: false, partial_or_better: true, incident_ids: [] });
    expect(passedIds(survived)).not.toContain(WITHDRAWAL);
    expect(traceReport(new Map([[0, [survived]]]), survived, TARGETS).amplitude_zero.passed).toBe(false);
  });

  it('同じパターン内の同順位は最も早い1件で成立し、別パターンと争う同順位は成立しない', () => {
    const twice = artificial([battle('b-late', 18739, 'oda', 'saito', 'mino'), battle('b-early', 18736, 'oda', 'saito', 'mino')]);
    expect(twice.namingReport!.matches.filter((m) => m.pattern_id === 'pat-1561-moribe').map((m) => m.resolution_state))
      .toStrictEqual(['contested', 'contested']);
    expect(assignTargets(twice, TARGETS)[MORIBE]).toMatchObject({ passed: true, incident_ids: ['b-early'] });

    const moribe = registry.patterns.find((p) => p.pattern_id === 'pat-1561-moribe')!;
    const rival = { ...moribe, pattern_id: 'pat-rival' };
    const contested = artificial(FULL, { ...registry, patterns: [...registry.patterns, rival] });
    expect(assignTargets(contested, TARGETS)[MORIBE].passed).toBe(false);
  });

  it('exact と partial が混じる競合記録でも、同じパターン内の同順位は成立する', () => {
    const tied = artificial(FULL);
    const match = (id: string, status: string, state: string) => ({
      match_id: `m-${id}`, pattern_id: 'pat-1561-moribe', primary_incident_id: id, candidate_incident_ids: [id],
      status, resolution_state: state,
    });
    tied.namingReport = {
      matches: [match('b-moribe', 'partial', 'contested'), match('b-mikawa', 'exact', 'superseded')],
      conflicts: [{ conflict_type: 'exact_vs_partial', match_ids: ['m-b-mikawa', 'm-b-moribe'] }],
    } as unknown as NamingReport;
    expect(assignTargets(tied, TARGETS)[MORIBE]).toMatchObject({ passed: true, incident_ids: ['b-moribe'] });
  });

  it('登録にないパターンは未達、途中終了した run は全目標が未達', () => {
    const okeOnly = { ...registry, patterns: registry.patterns.filter((p) => p.pattern_id === 'pat-1560-okehazama') };
    expect(passedIds(artificial(FULL, okeOnly))).toStrictEqual([OKE, WITHDRAWAL]);
    const aborted = { ...artificial(FULL), abortedOnInvariantViolation: true };
    expect(passedIds(aborted)).toStrictEqual([]);
    const { rates } = traceRates([aborted], TARGETS);
    expect(rates[OKE]).toStrictEqual({ runs: 0, exact_rate: null, partial_or_better_rate: null, equivalent_rate: null });
  });
});

describe('ゲートとフィット', () => {
  it('現状の無介入は9件すべてが成立する', () => {
    const report = evaluateFourAxes(WORLD, REFERENCE, { seeds: [0], amplitudes: [0] });
    const { trace, amplitude_zero_exact_gate: gate } = report.generation;
    expect(gate.passed).toBe(true);
    expect(Object.keys(gate.patterns)).toStrictEqual(['pat-1560-okehazama']);
    expect(trace.denominator).toBe(9);
    expect(trace.amplitude_zero.passed).toBe(true);
    expect(Object.entries(trace.amplitude_zero.targets).filter(([, t]) => t.passed).map(([id]) => id))
      .toStrictEqual([OKE, OKAZAKI, WITHDRAWAL, MIKAWA, DEATH, MORIBE, PEACE, MORIBE_END, KAMINOGO]);
    expect(trace.by_amplitude['0'][OKE])
      .toStrictEqual({ runs: 1, exact_rate: 1, partial_or_better_rate: 1, equivalent_rate: null });
    expect(trace.by_amplitude['0'][PEACE].partial_or_better_rate).toBe(1);
    expect(trace.subsumed['evt-1560-otaka-supply']).toStrictEqual({ parent: OKE, by_amplitude: { 0: 1 } });
    expect(trace.subsumed['evt-1561-hostage-killing']).toStrictEqual({ parent: OKAZAKI, by_amplitude: { 0: 1 } });
    expect(Object.keys(trace.excluded)).toHaveLength(3);
  });

  it('超過兵の帰農の値は探索の対象にできない', () => {
    expect(() => fitParameters(WORLD, REFERENCE, { searchSpace: { OVER_CAPACITY_DISBAND: [25] } }))
      .toThrow('not a general parameter: OVER_CAPACITY_DISBAND');
  });

  it('exact 対象は目標データで決まり、0件なら不合格', () => {
    const none = structuredClone(TARGETS);
    none.targets.find((t) => t.event_id === OKE)!.tier = 'partial';
    const gate = evaluateFourAxes(WORLD, REFERENCE, { seeds: [0], amplitudes: [0], traceTargets: none })
      .generation.amplitude_zero_exact_gate;
    expect(gate).toMatchObject({ passed: false, reason: 'exact 対象のパターンがない' });
  });

  it('命名率の対象は exact のパターンだけで、3件未満なら警告する', () => {
    const fit = (traceTargets?: TraceTargets) => fitParameters(WORLD, REFERENCE, {
      searchSpace: { COMMANDER_DEATH_RISK: [650] }, trainSeeds: [0], evalSeeds: [1], amplitudes: [0],
      weights: { naming: 0.1 }, traceTargets,
    });
    const report = fit();
    expect(report.warnings[0]).toContain('命名率の対象パターンは 1 件');
    expect(report.best.train.naming!.exact_rate).toBe(1);
    // 目標データに無いパターンは exact を要求する
    expect(fit({ targets: [] }).best.train.naming!.exact_rate).toBeLessThan(1);
  });
});

describe('ダイジェストと表示', () => {
  const titles = (run: IntegrationResult, targets: TraceTargets) =>
    historyDeviations(run, REFERENCE, registry, targets).map((d) => d.title);

  it('in_digest を立てた partial 目標だけを見て、割り当てがあれば逸脱にしない', () => {
    // 無介入の逸脱は目標に無い合戦だけ（目標に割り当てた自立・和睦は出ない）
    const base = titles(baseline, TARGETS);
    expect(base).toHaveLength(13);
    expect(base.filter((t) => !t.startsWith('史実にない大事件') || !t.includes('の合戦'))).toStrictEqual([]);
    // 出兵の最小兵数を上げた世界では森部が起きない（#51 の兵力の構図の変更で、超過兵が帰らない世界でも森部が起きるようになったため差し替え）
    const unmet = runWithNaming(WORLD, { config: new IncidentConfig({ MIN_INVASION_TROOPS: 400 }) });
    const hidden = structuredClone(TARGETS);
    hidden.targets.find((t) => t.event_id === MORIBE)!.in_digest = false;
    const rest = titles(unmet, hidden);
    expect(rest).not.toContain('森部の戦いは未成立');
    expect(titles(unmet, TARGETS)).toStrictEqual(['森部の戦いは未成立', ...rest]);
    const moribe = { ...baseline, ...artificial(FULL), diagnostics: {
      'pat-1561-moribe': { ...baseline.diagnostics['pat-1561-moribe'] },
    } };
    expect(titles(moribe, TARGETS).some((t) => t.startsWith('森部の戦いは'))).toBe(false);
    // 割り当てた出来事は「史実にない大事件」に出さない
    expect(titles(moribe, TARGETS).filter((t) => t.startsWith('史実にない大事件'))).toStrictEqual([]);
  });

  it('新しい述語の差分に内部 ID や undefined が出ない', () => {
    const lines: string[] = [];
    const chronicle = [
      incident('d1', 'person_died', 18737, { person: 'saito-yoshitatsu' }, { outcome: { reason: 'battle' } }),
      incident('s1', 'succession', 18737, { faction: 'saito', successor: 'oda-nobunaga' }, { causal_links: ['d1'] }),
      incident('d2', 'person_died', 18738, { person: 'saito-yoshitatsu' }, { outcome: { reason: 'illness' } }),
      incident('a1', 'alliance_formed', 18741, { factions: ['oda', 'saito'] }),
    ];
    for (const match of artificial(chronicle).namingReport!.matches) {
      for (const r of match.evidence) {
        if (r.verdict === 'violated' && ['p_reason', 'p_succession', 'p_parties'].includes(r.predicate_id)) {
          lines.push(formatDiff(r.expected, r.observed, WORLD));
        }
      }
    }
    expect(lines).toContain('死因: 期待=病死 / 実測=戦死');
    expect(lines).toContain('継承: 期待=斎藤家は斎藤龍興 / 実測=織田信長');
    expect(lines).toContain('継承: 期待=斎藤家は斎藤龍興 / 実測=継承なし');
    expect(lines).toContain('当事者: 期待=松平・織田 / 実測=織田・斎藤');
    expect(lines.filter((l) => /undefined|\[object|saito-|illness|_/.test(l))).toStrictEqual([]);
  });

  it('新しい述語の定義を検査する', () => {
    const define = (predicate: object) => () => buildRegistry({
      patterns: [{
        pattern_id: 'p', version: '1', display_name: 'p', partial_display_template: 'p', primary_kind: 'person_died',
        unique_per_world: true, source_confidence: { claims_ref: [] },
        predicates: [{ id: 'x', exact_required: true, partial_core: true, ...predicate }],
      }],
    });
    expect(define({ category: 'party_set', params: { role: 'factions', entity: 'factions', equals: [] } }))
      .toThrow(/non-empty/);
    expect(define({ category: 'outcome', params: { type: 'causal_succession', faction: 'a', successor: 'b' } }))
      .toThrow(/succession composite_chain/);
  });
});

describe('仮勢力の予定への依存', () => {
  const dependent = (chronicle: Incident[]) => Object.entries(assignTargets(artificial(chronicle), TARGETS))
    .filter(([, a]) => a.scheduled_dependency).map(([id]) => id);
  const scheduled = (id: string) => FULL.map((i) => (i.incident_id === id
    ? { ...i, outcome: { ...i.outcome, scheduled: 'x' } } : i));

  it('割り当てた出来事そのものが予定由来なら付く', () => {
    expect(dependent(scheduled('a-peace'))).toStrictEqual([PEACE]);
  });

  it('因果の祖先が予定由来でも付く', () => {
    const launch = incident('l-moribe', 'invasion_launched', 18737, { attacker: 'oda' }, { outcome: { scheduled: 'x' } });
    const chronicle = FULL.map((i) => (i.incident_id === 'b-moribe' ? { ...i, causal_links: ['l-moribe'] } : i));
    expect(dependent([...chronicle, launch])).toContain(MORIBE);
  });

  it('無関係ならキー自体が無く、ゲートの出力にも現れない', () => {
    for (const a of Object.values(assignTargets(artificial(FULL), TARGETS))) {
      expect(a).not.toHaveProperty('scheduled_dependency');
    }
    const report = traceReport(new Map([[0, [artificial(FULL)]]]), artificial(scheduled('a-peace')), TARGETS);
    expect(report.amplitude_zero.targets[PEACE].scheduled_dependency).toBe(true);
    expect(report.amplitude_zero.targets[OKE]).not.toHaveProperty('scheduled_dependency');
  });
});

describe('仮勢力どうしだけの出来事', () => {
  const withStubs = (stubs: string[], chronicle = FULL): IntegrationResult => {
    const run = artificial(chronicle);
    const state = structuredClone(run.state);
    for (const fid of stubs) state.factions[fid].stub = { replace_with: 'x', schedule: [] };
    return { ...run, state };
  };

  it.each<[string, string[], string]>([
    ['命名の一致（同盟）', ['matsudaira', 'oda'], PEACE],
    ['命名の一致（病死）', ['saito'], DEATH],
    ['命名の一致（合戦）', ['oda', 'saito'], MORIBE],
    ['同等の規則（合戦）', ['imagawa', 'matsudaira'], KAMINOGO],
  ])('%sは目標にしない', (_name, stubs, id) => {
    expect(assignTargets(withStubs(stubs), TARGETS)[id])
      .toMatchObject({ passed: false, incident_ids: [], exact: false, partial_or_better: false });
  });

  it.each(['imagawa', 'oda', 'matsudaira', 'saito'])('相手が実勢力なら残る（仮勢力 %s だけ）', (stub) => {
    const expected = passedIds(artificial(FULL)).filter((id) => !(stub === 'saito' && id === DEATH));
    expect(passedIds(withStubs([stub]))).toStrictEqual(expected);
  });

  // 撤退する織田に対して、合戦の相手は松平、美濃の法的な支配者は斎藤
  const retreatFrom = (extra: Partial<Incident>, ...causes: Incident[]) => [
    ...FULL.flatMap((i) => (i.incident_id === 'r-oda' ? [...causes, { ...i, ...extra }] : [i])),
  ];
  // 前提の合戦（織田対斎藤）も仮勢力どうしになる組を使うので、撤退の目標だけを前提から切り離す
  const alone = structuredClone(TARGETS);
  const end = alone.targets.find((t) => t.event_id === MORIBE_END)!;
  delete end.rule!.after_event;
  delete end.rule!.follows;
  const retreatTarget = (stubs: string[], chronicle: Incident[]) =>
    assignTargets(withStubs(stubs, chronicle), alone)[MORIBE_END];
  const occupierBattle = (extra = {}) => battle('b-occ', 18746, 'matsudaira', 'oda', 'mino', extra);

  it.each<[string, Incident[]]>([
    ['追い落とした合戦', retreatFrom({ causal_links: ['b-occ'] }, occupierBattle())],
    ['指揮官が戦死した合戦', retreatFrom({ causal_links: ['d-cmd'] }, occupierBattle(),
      incident('d-cmd', 'person_died', 18746, { person: 'nobody' }, { causal_links: ['b-occ'] }))],
    ['同じ作戦の合戦', retreatFrom({ campaign_id: 'c-occ' }, occupierBattle({ campaign_id: 'c-occ' }))],
    ['関係の変化', retreatFrom({ causal_links: ['rel'] },
      incident('rel', 'relation_changed', 18746, { factions: ['matsudaira', 'oda'] }))],
  ])('撤退の相手は地域の支配者ではなく実際の相手（%s）', (_name, chronicle) => {
    expect(retreatTarget(['oda', 'matsudaira'], chronicle).passed).toBe(false);
    // 相手が実勢力なら、支配者が仮勢力でも残る
    expect(retreatTarget(['oda', 'saito'], chronicle))
      .toMatchObject({ passed: true, incident_ids: ['r-oda'] });
  });

  it('戦っていない撤退の相手は、その時点で地域を押さえる勢力', () => {
    const taken = incident('taken', 'control_changed', 18750, {},
      { state_diffs: [{ path: 'regions.mino.occupier', before: 'matsudaira', after: null }] });
    const chronicle = [...retreatFrom({ campaign_id: 'c-unfought' }), taken];
    expect(retreatTarget(['oda', 'matsudaira'], chronicle).passed).toBe(false);
    expect(retreatTarget(['oda', 'saito'], chronicle).passed).toBe(true);
  });
});
