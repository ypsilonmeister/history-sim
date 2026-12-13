import { describe, expect, it } from 'vitest';
import type { WorldDef } from '../data/worlds.ts';
import type { Incident, State } from '../engine/incident/index.ts';
import type { Reference, ReferenceFact, SeriesItem } from '../engine/integration/referenceFacts.ts';
import { REASON_LABELS } from '../engine/integration/text.ts';
import type { PatternMatch } from '../engine/naming/index.ts';
import {
  authorityLines, contextLines, divergenceLines, eventLine, successionCardsFor, successionCutInsFor, successionTitle,
} from './successionView.ts';

// 月番号 18726 = 1560-06
const M = 18726;

type Faction = Record<string, unknown>;
const faction = (head: string | null, over: Faction = {}): Faction =>
  ({ exists: true, status: 'active', head, house: 'h', heirs: [], de_facto_leader: null, ...over });
const person = (name: string, over: Record<string, unknown> = {}) =>
  ({ name, alive: true, role: 'head', faction: 'oda', ...over });

const stateOf = (factions: Record<string, Faction>, precedent = true): State => ({
  factions,
  persons: {
    // 実権者として認められるには役が de_facto_leader である必要がある
    a: person('A', { birth_month: M - 34 * 12, role: factions.oda.de_facto_leader === 'a' ? 'de_facto_leader' : 'head' }), b: person('B', { minor: true }),
    c: person('C', { birth_month: M - 15 * 12 }), x: person('X'),
  },
  regions: {},
  lineage: { houses: { h: { prior_split_authority: precedent } } },
} as unknown as State);

const incident = (id: string, kind: string, roles: Incident['roles'], over: Partial<Incident> = {}): Incident => ({
  incident_id: id, kind, month_index: M, campaign_id: null, region_id: null, roles,
  causal_links: [], pre_state_ref: {}, outcome: {}, state_diffs: [], rng_traces: [], ...over,
});
const death = (id: string, who: string, reason = 'illness') =>
  incident(id, 'person_died', { person: who }, { outcome: { reason } });
const succession = (id: string, predecessor: string | null, successor: string, cause: string, fid = 'oda') =>
  incident(id, 'succession', { faction: fid, predecessor, successor }, { causal_links: [cause] });
const abdication = (id: string, predecessor: string, successor: string) =>
  incident(id, 'abdication', { faction: 'oda', predecessor, successor }, { outcome: { load: 10100, limit: 10000 } });
/** 当主 a が病死し b が継ぐ */
const aToB = () => [death('d1', 'a'), succession('s1', 'a', 'b', 'd1')];

const item = (over: Partial<SeriesItem> = {}): SeriesItem => ({
  id: 'head', window: [M - 1, M + 30], check_type: 'faction_head', params: { faction: 'oda', head: 'a' },
  scored_in_fitting: true, verified: true, source_note: '合成の出典', ...over,
});
const referenceOf = (facts: ReferenceFact[] = [], series: SeriesItem[] = []) =>
  ({ reference_facts: facts, historical_series: series }) as unknown as Reference;
const worldOf = (reference: Reference, factions = ['oda']): Pick<WorldDef, 'world' | 'reference'> => ({
  world: { factions: Object.fromEntries(factions.map((f) => [f, {}])) } as unknown as State, reference,
});
const runOf = (chronicle: Incident[], state: State, matches: Partial<PatternMatch>[] = []) => ({
  chronicle, namingReport: { matches } as never,
  timeline: { getStateAtMonth: () => state, last: M + 5 } as never,
});
const cards = (chronicle: Incident[], state: State, reference = referenceOf(), matches: Partial<PatternMatch>[] = []) =>
  successionCardsFor(runOf(chronicle, state, matches), worldOf(reference), M);
const one = (...args: Parameters<typeof cards>) => {
  const found = cards(...args);
  expect(found).toHaveLength(1);
  return found[0];
};

const abdicationFact: ReferenceFact = {
  id: 'ab', check_type: 'abdication_with_authority',
  params: { faction: 'oda', predecessor: 'a', successor: 'b', window: [M, M + 11] },
};
const deathFacts: ReferenceFact[] = [
  { id: 'battle', check_type: 'battle', params: { region: 'r', window: [M, M] } },
  { id: 'died', check_type: 'death_from_battle', ref: 'battle', params: { person: 'a', reasons: ['battle'] } },
  { id: 'succeeded', check_type: 'succession_after_death', ref: 'died', params: { faction: 'oda', successor: 'b' } },
];
/** 参照事実の戦死（合戦 → 戦死 → 継承） */
const battleDeath = () => [
  incident('bt', 'battle', {}, { region_id: 'r' }),
  incident('d1', 'person_died', { person: 'a' }, { causal_links: ['bt'], outcome: { reason: 'battle' } }),
  succession('s1', 'a', 'b', 'd1'),
];

describe('successionCardsFor の対象', () => {
  const state = stateOf({
    oda: faction('b'), uesugi: faction('b', { stub: {} }), 'fac_ind_x': faction('b'),
  });

  it('譲渡と死去継承を出し、謀反・摂政の解消・実権の移行・仮勢力・自立勢力は出さない', () => {
    const chronicle = [
      abdication('i1', 'a', 'b'),
      ...aToB(),
      incident('r', 'rebellion_succeeded', {}),
      succession('s2', 'a', 'b', 'r'),
      incident('s3', 'succession', { faction: 'oda', predecessor: null, successor: 'b' }),
      incident('t', 'authority_transferred', { faction: 'oda', predecessor: 'a', successor: 'b' }),
      death('d2', 'a'), succession('s4', 'a', 'b', 'd2', 'uesugi'),
      death('d3', 'a'), succession('s5', 'a', 'b', 'd3', 'fac_ind_x'),
    ];
    const found = successionCardsFor(runOf(chronicle, state), worldOf(referenceOf(), ['oda', 'uesugi']), M);
    expect(found.map((c) => [c.key, c.kind])).toStrictEqual([['i1', 'abdication'], ['s1', 'death']]);
  });

  it('その月にない事件は出さない', () => {
    expect(successionCardsFor(runOf(aToB(), state), worldOf(referenceOf()), M + 1)).toStrictEqual([]);
  });
});

describe('史実との照合', () => {
  const state = stateOf({ oda: faction('b') });
  const holding = referenceOf([], [item({ params: { faction: 'oda', head: 'b' } })]);
  const match = (over: Partial<PatternMatch>): Partial<PatternMatch> => ({
    display_name: '合成の継承', primary_incident_id: 's1', candidate_incident_ids: ['s1'], status: 'exact',
    resolution_state: 'accepted', ...over,
  });

  it.each(['exact', 'partial'] as const)('命名の %s は参照事実より優先する', (status) => {
    const { history } = one(battleDeath(), state, referenceOf(deathFacts), [match({ status })]);
    expect(history).toStrictEqual({ event: { type: 'named', status, title: '合成の継承' }, monthEnd: null });
    expect(eventLine(history)).toContain(status === 'exact' ? 'と一致' : 'と部分一致');
  });

  it('譲渡の参照事実は期間で示す', () => {
    const s = stateOf({ oda: faction('b', { de_facto_leader: 'a' }) });
    const { history } = one([abdication('s1', 'a', 'b')], s, referenceOf([abdicationFact]));
    expect(history.event).toStrictEqual({ type: 'reference', basis: { type: 'window', window: [M, M + 11] } });
    expect(eventLine(history)).toContain('1560-06〜1561-05 の窓');
  });

  it('期間を持たない戦死後の継承は因果で示し、原因の違う継承は一致にしない', () => {
    const chronicle = [...battleDeath(), death('d2', 'a'), succession('s2', 'a', 'b', 'd2')];
    const found = cards(chronicle, state, referenceOf(deathFacts));
    expect(found.map((c) => c.history.event.type)).toStrictEqual(['reference', 'unrecorded']);
    expect(found[0].history.event).toStrictEqual(
      { type: 'reference', basis: { type: 'after', refFactId: 'died', causeLabel: 'Aの戦死に続く継承' } });
    expect(eventLine(found[0].history)).toContain('期間の記録なし');
  });

  describe.each([['contested', '競合'], ['deferred', '判定保留']] as const)('%s の命名', (resolution_state, note) => {
    it.each([['主役', 's1'], ['構成事件', 'other']])('継承が%sなら保留と示し、月末の不一致と併記する', (_, primary) => {
      const matches = [match({ resolution_state, primary_incident_id: primary, candidate_incident_ids: ['other', 's1'] })];
      const same = one(aToB(), state, holding, matches).history;
      expect(same).toStrictEqual({ event: { type: 'pending', note }, monthEnd: null });
      const differs = one(aToB(), state, referenceOf([], [item()]), matches).history;
      expect(differs.event).toStrictEqual({ type: 'pending', note });
      expect(differs.monthEnd).toMatchObject({ expectedHead: 'a', monthEndHead: 'b' });
      expect(eventLine(differs)).toBe(`命名の照合: ${note}`);
    });
  });

  it('命名・参照事実の一致と月末の不一致を併記する', () => {
    const again = stateOf({ oda: faction('x') });
    const series = referenceOf(deathFacts, [item()]);
    const named = one(battleDeath(), again, series, [match({})]).history;
    expect([named.event.type, named.monthEnd?.monthEndHead]).toStrictEqual(['named', 'x']);
    const after = one(battleDeath(), again, series).history;
    expect([after.event.type, after.monthEnd?.monthEndHead]).toStrictEqual(['reference', 'x']);
    const split = stateOf({ oda: faction('b', { de_facto_leader: 'a' }) });
    const window = one([abdication('s1', 'a', 'b')], split, referenceOf([abdicationFact], [item({ params: { faction: 'oda', head: 'x' } })])).history;
    expect([window.event.type, window.monthEnd?.expectedHead]).toStrictEqual(['reference', 'x']);
  });

  it('月末の当主が照合項目と違えば根拠つきで示す', () => {
    const card = one(aToB(), state, referenceOf([], [item()]));
    expect(card.history).toStrictEqual({
      event: { type: 'unrecorded' },
      monthEnd: { month: M, expectedHead: 'a', monthEndHead: 'b', window: [M - 1, M + 30], sourceNote: '合成の出典' },
    });
    expect(eventLine(card.history)).toBeNull();
    const band = divergenceLines(card, state)!;
    expect(band.title).toBe('照合データと不一致（1560-06 月末時点の当主）');
    expect(band.lines.join()).toContain('1560-05〜1562-12');
    expect(band.lines.join()).toContain('合成の出典');
    expect(band.title + band.lines.join()).not.toMatch(/史実と不一致|史実にない/);
  });

  it.each([['当主不在', { status: 'regency' }], ['断絶', { exists: false, status: 'extinct' }]])(
    '月末が%sなら当主なしとして比べる', (_, over) => {
      const s = stateOf({ oda: faction(null, over) });
      const card = one(aToB(), s, referenceOf([], [item()]));
      expect(card.history.monthEnd?.monthEndHead).toBeNull();
      expect(divergenceLines(card, s)!.lines.join()).toContain('当主はいません');
    });

  it('初期当主が義元でも、照合値が氏真の項目と月末を比べる', () => {
    const ujizane = referenceOf([], [item({ window: [M, M + 30], params: { faction: 'oda', head: 'b' } })]);
    expect(one(aToB(), stateOf({ oda: faction('x') }), ujizane).history.monthEnd).not.toBeNull();
    expect(one(aToB(), state, ujizane).history).toStrictEqual({ event: { type: 'unrecorded' }, monthEnd: null });
    const before = [death('d1', 'a'), succession('s1', 'a', 'x', 'd1')].map((i) => ({ ...i, month_index: M - 1 }));
    const [card] = successionCardsFor(runOf(before, stateOf({ oda: faction('x') })), worldOf(ujizane), M - 1);
    expect(card.history).toStrictEqual({ event: { type: 'unrecorded' }, monthEnd: null });
  });

  it.each([
    ['未検証の項目', item({ verified: false })],
    ['集計に含めない項目', item({ scored_in_fitting: false })],
    ['窓の外', item({ window: [M + 1, M + 30] })],
    ['別の勢力', item({ params: { faction: 'takeda', head: 'a' } })],
  ])('%sは根拠にしない', (_, series) => {
    const card = one(aToB(), state, referenceOf([], [series]));
    expect(card.history).toStrictEqual({ event: { type: 'unrecorded' }, monthEnd: null });
    expect(eventLine(card.history)).toContain('判定できません');
  });

  it('参照事実と違う相手への譲渡は一致にしない', () => {
    const s = stateOf({ oda: faction('x', { de_facto_leader: 'a' }) });
    expect(one([abdication('s1', 'a', 'x')], s, referenceOf([abdicationFact])).history.event.type).toBe('unrecorded');
  });

  it('月中に別人へ替わり月末に照合値へ戻れば、どちらも不一致にしない', () => {
    const chronicle = [...aToB(), death('d2', 'b'), succession('s2', 'b', 'a', 'd2')];
    const found = cards(chronicle, stateOf({ oda: faction('a') }), referenceOf([], [item()]));
    expect(found.map((c) => c.history.monthEnd)).toStrictEqual([null, null]);
  });

  it('参照事実の索引は実行結果をまたいで使わない', () => {
    const reference = referenceOf([abdicationFact]);
    const chronicle = [abdication('s1', 'a', 'b')];
    const holds = runOf(chronicle, stateOf({ oda: faction('b', { de_facto_leader: 'a' }) }));
    const fails = runOf(chronicle, stateOf({ oda: faction('b') }));
    const type = (run: ReturnType<typeof runOf>) => successionCardsFor(run, worldOf(reference), M)[0].history.event.type;
    expect([type(holds), type(fails), type(holds)]).toStrictEqual(['reference', 'unrecorded', 'reference']);
  });
});

describe('譲渡の文脈', () => {
  it('発火月の年齢・先例・圧力を読み、交替時と月末の実権者を分ける', () => {
    const state = stateOf({ oda: faction('b', { de_facto_leader: 'a' }) });
    const card = one([abdication('s1', 'a', 'b')], state);
    expect(card.context).toStrictEqual({
      kind: 'abdication', predecessorAge: 34, successorAge: null, successorMinor: true, precedent: true,
      load: 10100, limit: 10000,
    });
    expect(successionTitle(card, state)).toContain('家督譲渡　A → B');
    const text = contextLines(card, state).join('');
    expect(text).toContain('当主 A（34歳）から、未成年のB（生年不詳）へ。');
    expect(text).toContain('圧力 10100／限度 10000');
    expect(text).not.toContain('加速');
    expect(authorityLines(card, state)).toStrictEqual(['交替時: 実権は前当主 Aが保つ（実権者）']);
    const moved = stateOf({ oda: faction('b') });
    expect(authorityLines(one([abdication('s1', 'a', 'b')], moved), moved)[1]).toBe('1560-06 月末時点の実権者: B');
  });

  it('発火月に成人している後継は加速を添え、先例の無い家はそう書く', () => {
    const state = stateOf({ oda: faction('c', { de_facto_leader: 'a' }) }, false);
    const card = one([abdication('s1', 'a', 'c')], state);
    expect(card.context).toMatchObject({ successorMinor: false, successorAge: 15, precedent: false });
    const text = contextLines(card, state).join('');
    expect(text).toContain('加速がかかった');
    expect(text).toContain('先例が無い家では');
  });
});

describe('死去継承の文脈', () => {
  it.each(Object.entries(REASON_LABELS))('死因 %s を平易に書く', (reason, label) => {
    const state = stateOf({ oda: faction('b') });
    const card = one([death('d1', 'a', reason), succession('s1', 'a', 'b', 'd1')], state);
    expect(contextLines(card, state)[0]).toContain(label);
    expect(card.authority.atChange).toBeNull();
    expect(authorityLines(card, state)).toStrictEqual(['1560-06 月末時点の実権者: B（新当主本人）']);
  });

  it('実権者が新当主でなければそう書く', () => {
    const state = stateOf({ oda: faction('b', { de_facto_leader: 'x' }) });
    expect(authorityLines(one(aToB(), state), state)).toStrictEqual(['1560-06 月末時点の実権者: X（新当主 B ではない）']);
  });

  it.each([
    ['regency', { status: 'regency' }, '後継が定まらず当主不在になった'],
    ['extinct', { exists: false, status: 'extinct' }, '断絶した'],
  ])('月末が %s でも交替の見出しは残す', (reason, over, text) => {
    const state = stateOf({ oda: faction(null, over) });
    const card = one(aToB(), state);
    expect(card.authority.atMonthEnd).toStrictEqual({ type: 'none', reason });
    expect(successionTitle(card, state)).toContain('A → B');
    expect(authorityLines(card, state)[0]).toContain(text);
  });

  it('前当主の復位は継承事件の差分で決める', () => {
    const state = stateOf({ oda: faction('a') });
    // 同じ月に A→B の譲渡のあと B が死に、A が復位する（前月末の実権者は A ではない）
    const restore = succession('s2', 'b', 'a', 'd2');
    restore.state_diffs = [{ path: 'factions.oda.de_facto_leader', before: 'a', after: null }];
    const found = cards([abdication('s1', 'a', 'b'), death('d2', 'b'), restore], state);
    expect(found[1].restored).toBe(true);
    expect(contextLines(found[1], state)).toContain('前当主の復位');
    // 実権者 A を残して当主 B が死に C が継ぐ
    const keep = one([death('d3', 'b'), succession('s3', 'b', 'c', 'd3')],
      stateOf({ oda: faction('c', { de_facto_leader: 'a' }) }));
    expect(keep.restored).toBe(false);
  });
});

it('交替のカットインは年代記の順に事件のキーと月内の通し番号を持つ', () => {
  const run = runOf([...aToB(), abdication('ab', 'b', 'c')], stateOf({ oda: faction('c') }));
  const entries = successionCutInsFor(run, worldOf(referenceOf()), M);
  expect(entries.map(({ key, index, total }) => [key, index, total])).toEqual([['s1', 1, 2], ['ab', 2, 2]]);
});
