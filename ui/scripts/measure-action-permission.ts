/** #102/#448: 行動の権限判定の合成盤面。合否の条件は
 * docs/decisions/2027-01-01_issue-102_action-permission-check.md に実装より先に固定した。
 * node scripts/run-ts.mjs scripts/measure-action-permission.ts
 * 盤面の人物・量・割合はすべて試験用の値で、史料の値ではない。
 */
import assert from 'node:assert/strict';
import { IncidentEngine, validateInvariants, type State } from '../src/engine/incident/index.ts';
import { evaluateIntents, resolveDefections } from '../src/engine/incident/repertoire.ts';
import { faction, person, region } from '../src/test-fixtures/twoSides.ts';
import {
  PARTS, changeControl, either, emptyLedger, every, fromLedgerReason, judge, judgeConsent, recheck, settle,
  versionOf, type Consent, type Ledger, type LedgerReason, type Moved, type Part, type Request, type Right,
} from './action-permission.ts';
import { simulate } from './measure-collective-ledger.ts';

type Naming = (id: string) => string;
const same: Naming = (id) => id;
type Board = { loyalty?: number; ambition?: number; others?: boolean; bases?: string[]; holders?: string[]; n?: Naming;
  reverse?: boolean };

/** a の本拠は cap、家臣の地盤は本拠でない base。b（兵が多い）と c（少ない）が base に隣り合う。 */
function board({ loyalty = 5, ambition = 50, others = true, holders = ['v0'], bases = holders, n = same,
  reverse = false }: Board = {}): State {
  const order = <T>(xs: T[]) => (reverse ? [...xs].reverse() : xs);
  const vassal = { ...person(n('a')), role: 'retainer', stats: { ...person(n('a')).stats, loyalty, ambition } };
  return {
    period: { start: [1, 1], end: [200, 12] },
    factions: Object.fromEntries(order<[string, object]>([
      [n('a'), { ...faction(n('head_a')), home_region: n('cap') }],
      ...(others ? [[n('b'), { ...faction(n('head_b')), home_region: n('e1') }],
        [n('c'), { ...faction(n('head_c')), home_region: n('f1') }]] as [string, object][] : []),
    ])),
    persons: Object.fromEntries(order<[string, object]>([
      [n('head_a'), person(n('a'))],
      ...(others ? [[n('head_b'), person(n('b'))], [n('head_c'), person(n('c'))]] as [string, object][] : []),
      ...holders.map((h): [string, object] => [n(h), structuredClone(vassal)]),
    ])),
    regions: {
      [n('cap')]: region(n('a'), [n('base')], { garrison: 200 }),
      [n('base')]: region(n('a'), (others ? [n('cap'), n('e1'), n('f1')] : [n('cap')]).sort(),
        { garrison: 1000, resource_bases: order(bases.map(n)).sort() }),
      ...(others ? {
        [n('e1')]: region(n('b'), [n('base')], { garrison: 3000 }),
        [n('f1')]: region(n('c'), [n('base')], { garrison: 500 }),
      } : {}),
    },
    relations: others ? [{ between: [n('a'), n('b')].sort() as [string, string], kind: 'war' }] : [],
    campaigns: {},
  } as unknown as State;
}

const right = (holder: string, kind: Part, over: Partial<Right> = {}, n: Naming = same): Right => ({
  id: `${n(holder)}:${kind}`, holder: n(holder), grantor: n('head_a'), kind, region: n('base'),
  amount: null, percent: kind === 'troops' || kind === 'revenue' ? 15 : null,
  reference: kind === 'troops' || kind === 'revenue' ? 1000 : null, upper: null,
  from: 0, to: null, basis: 'model', epoch: 0, parent: null, ...over,
});
/** 拠点・兵・収益の権利（土地は持たない） */
const holdings = (holders: string[], n: Naming = same): Right[] =>
  holders.flatMap((h) => (['base', 'troops', 'revenue'] as Part[]).map((k) => right(h, k, {}, n)));
const ledgerWith = (rights: Right[]): Ledger => ({ ...emptyLedger(), rights });
const request = (holder: string, over: Partial<Request> = {}, n: Naming = same): Request => ({
  id: `req:${n(holder)}`, person: n(holder), region: n('base'), to: n('b'), action: 'move-with-base',
  rights: Object.fromEntries(PARTS.map((k) => [k, [`${n(holder)}:${k}`]])), ...over,
});

type Support = { faction: string; status: '確認' | '否定' | '欠測' };
type RunOptions = { month?: number; people?: string[]; transfer?: boolean; prefer?: 'engine' | 'support';
  support?: Support; n?: Naming; reverse?: boolean; beforeResolve?: (state: State) => void };

/** 離反の候補と解決はエンジンをそのまま使い、持って出るものだけを台帳で決済する。 */
function run(world: State, ledger: Ledger, options: RunOptions = {}) {
  const { month = 12, n = same, transfer = true, prefer = 'engine', support, reverse = false } = options;
  const people = (options.people ?? ['v0']).map(n);
  const engine = new IncidentEngine(structuredClone(world), { amplitude: 0 });
  engine.ctx.month_index = month;
  const intents = evaluateIntents(engine.state, engine.ctx.config, engine.ctx.rng, 0, month)
    .flatMap((i) => (i.kind === 'defection' && people.includes(i.person_id) ? [i] : []))
    .map((i) => (prefer === 'support' && support?.status === '確認'
      ? { ...i, mode: 'switch_faction' as const, target_faction_id: n(support.faction) } : i));
  const before = structuredClone(engine.state);
  const requests = intents.flatMap((i) => (i.mode === 'switch_faction'
    ? [request(i.person_id, { region: n('base'), to: i.target_faction_id! })] : []));
  const judged = (reverse ? [...requests].reverse() : requests).map((r) => judge(before, ledger, r, month));
  options.beforeResolve?.(engine.state);
  resolveDefections(engine.ctx, intents);
  validateInvariants(engine.state);
  const after = structuredClone(engine.state);
  const events: Moved[] = engine.ctx.chronicle
    .filter((i) => i.kind === 'defection_succeeded' && i.month_index === month)
    // エンジンの出来事は要請を持たないので、盤面で作った本人の要請（1人1件）を採ったものにする。
    .map((i) => ({ request: `req:${i.roles.person as string}`, person: i.roles.person as string,
      from: i.roles.faction as string, to: i.roles.target_faction as string, month }));
  const result = transfer ? settle(before, after, ledger, judged, events, month) : { ledger, outcomes: [] };
  return { intents, judged, before, state: after, ...result };
}

/** 決済の前後で資源ごとの総量が変わらない（残りが負にならず、残り＋移した量＝今の量）。 */
function assertConserved(state: State, ledger: Ledger): void {
  for (const [key, account] of Object.entries(ledger.moved)) {
    const [regionId, kind] = key.split(':');
    const r = state.regions[regionId];
    const now = kind === 'troops' ? r.garrison : kind === 'revenue' ? r.kokudaka : 1;
    const moved = Object.values(account).reduce((a, b) => a + b, 0);
    assert.ok(moved >= 0 && moved <= now, `${key}: ${moved}/${now}`);
  }
}
const movedOf = (x: { outcomes: { id: string; moved: object }[] }, id: string) =>
  x.outcomes.find((o) => o.id === `req:${id}`)?.moved ?? {};
const full = { base: 1, troops: 150, revenue: 150 };
const verdicts = (j: { parts: Record<Part, { verdict: string }> }) => PARTS.map((k) => j.parts[k].verdict);

/** 盤面の操作で移籍を成立させる。 */
function defect(world: State, requests: Request[], month = 12): { after: State; events: Moved[] } {
  const after = structuredClone(world);
  const events = requests.map((r) => {
    const from = after.persons[r.person].faction!;
    after.persons[r.person].faction = r.to;
    return { request: r.id, person: r.person, from, to: r.to, month };
  });
  return { after, events };
}
/** 判定だけを行い、その請求を移り先へ移った後の盤面で決済する。 */
function decide(world: State, ledger: Ledger, requests: Request[], month = 12) {
  const judged = requests.map((r) => judge(world, ledger, r, month));
  const { after, events } = defect(world, requests, month);
  const result = settle(world, after, ledger, judged, events, month);
  assertConserved(world, result.ledger);
  return { judged, ...result };
}
const consentFor = (ask: Request, over: Partial<Consent> = {}): Consent => ({
  person: ask.person, action: ask.action, to: ask.to, reason: 'assented', scope: [ask.region],
  epoch: 0, delegateEpoch: 0, expires: 20, ...over,
});
const nothingMoved = (ledger: Ledger, part: Part) =>
  assert.equal(Object.keys(ledger.moved).some((k) => k.split(':')[1] === part), false, `${part} moved`);

export type Check = { id: string; title: string; run: () => void };
export const CHECKS: Check[] = [
  { id: 'B1-B4', title: '離反の候補が不成立なら何も起きない', run: () => {
    for (const others of [true, false]) for (const grounded of [true, false]) {
      const rights = grounded ? holdings(['v0']) : [];
      const x = run(board({ loyalty: 90, others, bases: grounded ? ['v0'] : [] }), ledgerWith(rights));
      assert.deepEqual([x.intents, x.outcomes, x.ledger.moved], [[], [], {}]);
      assert.equal(x.state.persons.v0.faction, 'a');
    }
  } },
  { id: 'B5-B6', title: '移り先がなければ他家へ移らず、独立はエンジンの判定のまま', run: () => {
    for (const grounded of [true, false]) for (const ambition of [50, 80]) {
      const x = run(board({ others: false, ambition, bases: grounded ? ['v0'] : [] }),
        ledgerWith(grounded ? holdings(['v0']) : []));
      assert.deepEqual(x.intents.map((i) => i.mode), ambition === 80 ? ['independence'] : []);
      assert.deepEqual([x.outcomes, x.ledger.moved], [[], {}]);
    }
  } },
  { id: 'B7', title: '地盤（拠点の記録も権利もない）がなければ本人だけが移る', run: () => {
    const x = run(board({ bases: [] }), ledgerWith([]));
    assert.equal(x.state.persons.v0.faction, 'b');
    assert.deepEqual(verdicts(x.judged[0]), ['不明', '不明', '不明', '不明']);
    assert.deepEqual([x.ledger.moved, movedOf(x, 'v0')], [{}, {}]);
  } },
  { id: 'B8', title: '地盤があれば確認できた量だけ移り、土地と支配は変わらない', run: () => {
    const x = run(board(), ledgerWith(holdings(['v0'])));
    assert.equal(x.state.persons.v0.faction, 'b');
    assert.deepEqual(verdicts(x.judged[0]), ['可', '可', '可', '不明']);
    assert.deepEqual(movedOf(x, 'v0'), full);
    assert.equal(x.state.regions.base.controller, 'a');
    nothingMoved(x.ledger, 'land');
    assertConserved(x.before, x.ledger);
  } },
  { id: 'K1', title: '持分が不明なら移さない', run: () => {
    const x = decide(board(), ledgerWith([right('v0', 'troops', { percent: null, reference: null })]), [request('v0')]);
    assert.deepEqual([x.judged[0].parts.troops.verdict, x.judged[0].parts.troops.reason], ['不明', 'unknown-amount']);
    assert.deepEqual(x.ledger.moved, {});
  } },
  { id: 'K2', title: '上限だけ分かるなら幅を診断に出して移さない', run: () => {
    const x = decide(board(), ledgerWith([right('v0', 'troops', { percent: null, upper: 300 })]), [request('v0')]);
    assert.deepEqual([x.judged[0].parts.troops.verdict, x.judged[0].parts.troops.range], ['不明', [0, 300]]);
    assert.deepEqual(x.ledger.moved, {});
  } },
  { id: 'K3', title: '上限が必要な量に届かなければ不可', run: () => {
    const x = decide(board(), ledgerWith([right('v0', 'troops', { percent: null, upper: 100 })]),
      [request('v0', { need: { troops: 150 } })]);
    assert.equal(x.judged[0].parts.troops.verdict, '不可');
    assert.deepEqual(x.ledger.moved, {});
  } },
  { id: 'K4', title: '上限が足りても実際の量が不明なら不明', run: () => {
    const x = decide(board(), ledgerWith([right('v0', 'troops', { percent: null, upper: 300 })]),
      [request('v0', { need: { troops: 150 } })]);
    assert.equal(x.judged[0].parts.troops.verdict, '不明');
    assert.deepEqual(x.ledger.moved, {});
  } },
  { id: 'K5', title: '権利の対象地域が違えば不可', run: () => {
    const x = decide(board(), ledgerWith([right('v0', 'troops', { region: 'cap' })]), [request('v0')]);
    assert.deepEqual([x.judged[0].parts.troops.verdict, x.judged[0].parts.troops.reason], ['不可', 'out-of-scope']);
    assert.deepEqual(x.ledger.moved, {});
  } },
  { id: 'K6', title: '同意の拒否があれば地盤ごと独立は不可で、何も移さない', run: () => {
    const ask = request('v0', { action: 'independent-with-base' });
    const consent = consentFor(ask, { reason: 'refused' });
    const refused = decide(board(), { ...ledgerWith(holdings(['v0'])), consents: { [ask.id]: consent } }, [ask]);
    assert.deepEqual([refused.judged[0].overall, refused.outcomes[0].status, refused.ledger.moved], ['不可', 'blocked', {}]);
    // 対になる盤面: 同意があれば全部移る。
    const assented = decide(board(), { ...ledgerWith(holdings(['v0'])),
      consents: { [ask.id]: { ...consent, reason: 'assented' } } }, [ask]);
    assert.deepEqual([assented.judged[0].overall, assented.outcomes[0].moved], ['可', full]);
  } },
  { id: 'K7', title: '代表の交代と期限切れの同意は不可、根拠がないだけなら不明', run: () => {
    const ask = request('v0', { action: 'independent-with-base' });
    const base = { ...ledgerWith(holdings(['v0'])), consents: { [ask.id]: consentFor(ask, { expires: 12 }) } };
    const cases: [Ledger, number, string, string][] = [
      [{ ...base, delegateEpoch: { base: 1 } }, 12, '不可', 'representative-changed'],
      [base, 13, '不可', 'old-request'],
      [ledgerWith(holdings(['v0'])), 12, '不明', 'no-record'],
    ];
    for (const [ledger, month, verdict, reason] of cases) {
      const x = decide(board(), ledger, [ask], month);
      assert.deepEqual([x.judged[0].consent.verdict, x.judged[0].consent.reason], [verdict, reason]);
      assert.deepEqual(x.ledger.moved, {});
    }
  } },
  { id: 'K8', title: '同じ月に支配が替わって戻っても、古い権利は不可', run: () => {
    const world = board(), ledger = ledgerWith(holdings(['v0']));
    const judged = judge(world, ledger, request('v0'), 12);
    const lost = changeControl(world, ledger, 'base', 'b');
    const back = changeControl(lost.state, lost.ledger, 'base', 'a');
    back.state.regions.base.resource_bases = ['v0'];
    assert.deepEqual(back.state.regions.base, world.regions.base);
    assert.notEqual(versionOf(back.state, back.ledger, judged.request), judged.version);
    const x = decide(back.state, back.ledger, [request('v0')]);
    assert.deepEqual(verdicts(x.judged[0]).slice(0, 3), ['不可', '不可', '不可']);
    assert.deepEqual(x.ledger.moved, {});
  } },
  { id: 'K9', title: '別々の権利が同じ資源を超えて要求すれば全部保留し、二重に払わない', run: () => {
    const world = board({ holders: ['v0', 'v1'] });
    const fixed = (amount: number) => ({ amount, percent: null, reference: null });
    const pair = (amount: number) => ledgerWith([right('v0', 'troops', fixed(amount)), right('v1', 'troops', fixed(amount))]);
    const over = decide(world, pair(600), [request('v0'), request('v1')]);
    assert.deepEqual(over.outcomes.map((o) => [o.status, o.held]), [['held', ['troops']], ['held', ['troops']]]);
    assert.deepEqual(over.ledger.moved, {});
    const within = decide(world, pair(400), [request('v0'), request('v1')]);
    assert.deepEqual(within.outcomes.map((o) => o.moved), [{ troops: 400 }, { troops: 400 }]);
    const family = ledgerWith([right('v0', 'troops'), right('v1', 'troops', { parent: 'v0:troops', grantor: 'v0' })]);
    assert.deepEqual(decide(world, family, [request('v0'), request('v1')]).ledger.moved, {});
    assert.deepEqual(decide(world, family, [request('v1')]).outcomes[0].moved, { troops: 150 });
    // 払い済みの権利は、請求の ID を変えても、子の権利を通しても、もう一度は払わない。
    const paid = decide(world, family, [request('v0')]).ledger;
    for (const again of [request('v0', { id: 'again' }), request('v1')]) {
      // 翌月の別の移籍にして、支払済みの量の側で止まることを見る。
      const x = decide(world, paid, [again], 13);
      assert.deepEqual([x.outcomes[0].status, x.ledger.moved], ['held', paid.moved]);
    }
    // 払い済みの権利と別の権利があれば、払える方で移る。
    const spare = { ...paid, rights: [...paid.rights, right('v0', 'troops', { id: 'v0:troops:spare' })] };
    const other = request('v0', { id: 'other', rights: { troops: ['v0:troops', 'v0:troops:spare'] } });
    assert.deepEqual(decide(world, spare, [other], 13).outcomes[0].moved, { troops: 150 });
  } },
  { id: 'K10', title: '判定のあと支配が変われば、判定し直して不可になる', run: () => {
    const world = board(), ledger = ledgerWith(holdings(['v0']));
    const judged = judge(world, ledger, request('v0'), 12);
    assert.equal(judged.overall, '可');
    const changed = changeControl(world, ledger, 'base', 'b');
    assert.equal(recheck(changed.state, changed.ledger, judged, 12).overall, '不可');
    assert.equal(recheck(changed.state, changed.ledger, judged, 12).parts.troops.verdict, '不可');
    const { after, events } = defect(changed.state, [request('v0')]);
    const x = settle(changed.state, after, changed.ledger, [judged], events, 12);
    assert.deepEqual(x.ledger.moved, {});
  } },
  { id: 'K11', title: '本拠でない国の家臣2人は、それぞれ自分の分だけ移し、国は移らない', run: () => {
    const x = run(board({ holders: ['v0', 'v1'] }), ledgerWith(holdings(['v0', 'v1'])), { people: ['v0', 'v1'] });
    assert.deepEqual([movedOf(x, 'v0'), movedOf(x, 'v1')], [full, full]);
    assert.equal(x.state.regions.base.controller, 'a');
    nothingMoved(x.ledger, 'land');
    assertConserved(x.before, x.ledger);
  } },
  { id: 'K12', title: '2人目が翌月に離れても同じ量', run: () => {
    for (const first of ['v0', 'v1']) {
      const second = first === 'v0' ? 'v1' : 'v0';
      const one = run(board({ holders: ['v0', 'v1'] }), ledgerWith(holdings(['v0', 'v1'])), { people: [first] });
      const two = run(one.state, one.ledger, { month: 13, people: [second] });
      assert.deepEqual([movedOf(one, first), movedOf(two, second)], [full, full]);
      assertConserved(two.before, two.ledger);
    }
  } },
  { id: 'K13', title: '支配が戻った後は古い権利が不可で、付与し直した権利は可', run: () => {
    const one = run(board({ holders: ['v0', 'v1'] }), ledgerWith(holdings(['v0', 'v1'])), { people: ['v0'] });
    const lost = changeControl(one.state, one.ledger, 'base', 'b');
    const back = changeControl(lost.state, lost.ledger, 'base', 'a');
    assert.deepEqual(back.ledger.moved, {});
    back.state.regions.base.resource_bases = ['v1'];
    const old = decide(back.state, back.ledger, [request('v1')], 14);
    assert.deepEqual([old.judged[0].parts.troops.reason, old.ledger.moved], ['stale-epoch', {}]);
    const renewed = holdings(['v1']).map((r) => ({ ...r, id: `${r.id}:2`, epoch: 2 }));
    const ask = request('v1', { rights: Object.fromEntries(PARTS.map((k) => [k, [`v1:${k}:2`]])) });
    const x = decide(back.state, { ...back.ledger, rights: [...back.ledger.rights, ...renewed] }, [ask], 14);
    assert.deepEqual(x.outcomes[0].moved, full);
  } },
  { id: 'K14', title: '移転の入れ切りは量だけ、移り先の選び方の入れ切りは移り先だけを変える', run: () => {
    const support: Support = { faction: 'c', status: '確認' };
    const arm = (transfer: boolean, prefer: 'engine' | 'support', s: Support = support) =>
      run(board(), ledgerWith(holdings(['v0'])), { transfer, prefer, support: s });
    for (const [prefer, to] of [['engine', 'b'], ['support', 'c']] as const) {
      const on = arm(true, prefer), off = arm(false, prefer);
      assert.deepEqual([on.state.persons.v0.faction, off.state.persons.v0.faction], [to, to]);
      assert.deepEqual(on.state, off.state);
      assert.deepEqual(off.ledger.moved, {});
      assert.deepEqual(movedOf(on, 'v0'), full);
      assert.deepEqual(Object.keys(on.ledger.moved['base:troops']), [to]);
    }
    for (const status of ['否定', '欠測'] as const) {
      assert.equal(arm(true, 'support', { faction: 'c', status }).state.persons.v0.faction, 'b');
    }
  } },
  { id: 'K15', title: '支配の権利が確認できれば土地も可', run: () => {
    const x = decide(board(), ledgerWith([...holdings(['v0']), right('v0', 'land')]), [request('v0')]);
    assert.deepEqual([x.judged[0].parts.land.verdict, x.outcomes[0].moved], ['可', { ...full, land: 1 }]);
  } },
  { id: 'K16', title: '離反が不成功なら何も移らない', run: () => {
    const x = run(board(), ledgerWith(holdings(['v0'])),
      { beforeResolve: (state) => { state.persons.v0.stats.loyalty = 90; } });
    assert.equal(x.state.persons.v0.faction, 'a');
    assert.deepEqual([x.outcomes[0].status, x.ledger.moved], ['not-defected', {}]);
  } },
  { id: 'K17', title: '途中で失敗すれば全部戻り、やり直しても二重に移らない', run: () => {
    const world = board(), ledger = ledgerWith(holdings(['v0']));
    const judged = [judge(world, ledger, request('v0'), 12)];
    const { after, events } = defect(world, [request('v0')]);
    const original = structuredClone(ledger);
    assert.throws(() => settle(world, after, ledger, judged, events, 12, 1), /injected/);
    assert.deepEqual(ledger, original);
    const once = settle(world, after, ledger, judged, events, 12);
    assert.deepEqual(once.outcomes[0].moved, full);
    const twice = settle(world, after, once.ledger, judged, events, 12);
    assert.deepEqual([twice.outcomes[0].status, twice.ledger], ['already-done', once.ledger]);
  } },
  // R1〜R7: #458 のレビューで出た反例。
  { id: 'R1', title: '判定の前から移り先にいる人は、何も移さない', run: () => {
    const world = board();
    world.persons.v0.faction = 'b';
    const ledger = ledgerWith(holdings(['v0']));
    const judged = judge(world, ledger, request('v0'), 12);
    assert.deepEqual([judged.parts.troops.verdict, judged.parts.troops.reason], ['不可', 'already-member']);
    const claimed = { request: 'req:v0', person: 'v0', to: 'b', month: 12 };
    for (const events of [[], [{ ...claimed, from: 'b' }], [{ ...claimed, from: 'a' }]]) {
      const x = settle(world, world, ledger, [judged], events, 12);
      assert.deepEqual([x.outcomes[0].status, x.ledger.moved], ['not-defected', {}]);
    }
  } },
  { id: 'R2', title: '移籍の後に死亡した人や、成立の出来事がない移籍では何も移さない', run: () => {
    const world = board(), ledger = ledgerWith(holdings(['v0']));
    const judged = [judge(world, ledger, request('v0'), 12)];
    const { after, events } = defect(world, [request('v0')]);
    const dead = structuredClone(after);
    dead.persons.v0.alive = false;
    const lastMonth = events.map((e) => ({ ...e, month: 11 }));
    for (const [state, seen] of [[dead, events], [after, []], [after, lastMonth]] as const) {
      const x = settle(world, state, ledger, judged, [...seen], 12);
      assert.deepEqual([x.outcomes[0].status, x.ledger.moved], ['not-defected', {}]);
    }
  } },
  { id: 'R3', title: '離反の解決の間に地域の権限が変われば、古い判定で決済しない', run: () => {
    const world = board(), ledger = ledgerWith(holdings(['v0']));
    const judged = [judge(world, ledger, request('v0'), 12)];
    for (const change of [{ controller: 'c' }, { occupier: 'c' }, { garrison: 500 }]) {
      const { after, events } = defect(world, [request('v0')]);
      Object.assign(after.regions.base, change);
      const x = settle(world, after, ledger, judged, events, 12);
      assert.deepEqual([x.outcomes[0].status, x.ledger.moved], ['stale', {}]);
    }
  } },
  { id: 'R4', title: '量が上限を超えるなど矛盾した記録は不明で、移さない', run: () => {
    for (const over of [{ percent: null, reference: null, amount: 150, upper: 100 }, { upper: 100 }, { amount: 200 }]) {
      const x = decide(board(), ledgerWith([right('v0', 'troops', over)]), [request('v0')]);
      assert.deepEqual([x.judged[0].parts.troops.verdict, x.judged[0].parts.troops.reason], ['不明', 'contradictory-record']);
      assert.deepEqual(x.ledger.moved, {});
    }
  } },
  { id: 'R5', title: '負の値や数でない量の記録は不可で、移さない', run: () => {
    const bad: Partial<Right>[] = [{ amount: -50 }, { amount: 1.5 }, { amount: Number.NaN }, { upper: -1 },
      { percent: -15 }, { percent: 101 }, { reference: -1000 }, { to: -1 }];
    for (const over of bad) {
      const x = decide(board(), ledgerWith([right('v0', 'troops', over)]), [request('v0')]);
      assert.deepEqual([x.judged[0].parts.troops.verdict, x.judged[0].parts.troops.reason], ['不可', 'invalid-record']);
      assert.deepEqual([x.ledger.moved, x.ledger.spent], [{}, {}]);
    }
    const need = decide(board(), ledgerWith([right('v0', 'troops')]), [request('v0', { need: { troops: -1 } })]);
    assert.equal(need.judged[0].parts.troops.reason, 'invalid-record');
  } },
  { id: 'R6', title: '委任の経路のどこかが無効なら移さず、途中の権利の量も超えない', run: () => {
    const world = board({ holders: ['v0', 'v1', 'v2'] });
    const chain = (mid: Partial<Right> = {}, leaf: Partial<Right> = {}) => [
      right('v2', 'troops', { id: 'root', percent: null, reference: null, amount: 300 }),
      right('v2', 'troops', { id: 'mid', parent: 'root', grantor: 'v2', ...mid }),
      right('v0', 'troops', { parent: 'mid', grantor: 'v2', ...leaf }),
    ];
    const cases: [Right[], string][] = [
      [chain({ to: 10 }), 'expired'], [chain({ epoch: 1 }), 'stale-epoch'], [chain({ region: 'cap' }), 'out-of-scope'],
      [chain({ percent: 10 }), 'exceeds-parent'], [chain({}, { grantor: 'v1' }), 'not-granted'],
      [chain({ parent: 'v0:troops', grantor: 'v0' }), 'broken-chain'], [chain({}, { parent: 'none' }), 'broken-chain'],
    ];
    for (const [rights, reason] of cases) {
      const x = decide(world, ledgerWith(rights), [request('v0')]);
      assert.deepEqual([x.judged[0].parts.troops.reason, x.ledger.moved], [reason, {}]);
    }
    assert.deepEqual(decide(world, ledgerWith(chain()), [request('v0')]).outcomes[0].moved, { troops: 150 });
    // 元の権利に残りがあっても、途中の権利の量は2回払わない。
    const two = [...chain(), right('v1', 'troops', { parent: 'mid', grantor: 'v2' })];
    assert.deepEqual(decide(world, ledgerWith(two), [request('v0'), request('v1')]).ledger.moved, {});
    const paid = decide(world, ledgerWith(two), [request('v0')]).ledger;
    assert.equal(decide(world, paid, [request('v1')]).outcomes[0].status, 'held');
    // 判定の後に親の権利が失効しても、版が変わって移さない。
    const ledger = ledgerWith(chain());
    const judged = [judge(world, ledger, request('v0'), 12)];
    const { after, events } = defect(world, [request('v0')]);
    assert.deepEqual(settle(world, after, ledgerWith(chain({ to: 10 })), judged, events, 12).ledger.moved, {});
  } },
  { id: 'R7', title: '1つの同意を別の要請には使えない', run: () => {
    const world = board({ holders: ['v0', 'v1'] });
    const asks = [request('v0', { action: 'independent-with-base' }),
      request('v1', { action: 'independent-with-base', to: 'c' })];
    const mine = consentFor(asks[0]);
    for (const consents of [{ [asks[0].id]: mine }, { [asks[0].id]: mine, [asks[1].id]: mine }]) {
      const x = decide(world, { ...ledgerWith(holdings(['v0', 'v1'])), consents }, asks);
      assert.deepEqual(x.outcomes.map((o) => o.moved), [full, {}]);
      assert.equal(x.judged[1].overall, asks[1].id in consents ? '不可' : '不明');
    }
    for (const over of [{ to: 'c' }, { person: 'v1' }, { action: 'move-with-base' as const }]) {
      const x = decide(world, { ...ledgerWith(holdings(['v0'])), consents: { [asks[0].id]: { ...mine, ...over } } }, [asks[0]]);
      assert.deepEqual([x.judged[0].consent.reason, x.ledger.moved], ['consent-mismatch', {}]);
    }
  } },
  { id: 'R8', title: '1回の移籍で通るのは、採った要請1件だけ', run: () => {
    const world = board();
    world.regions.second = { ...structuredClone(world.regions.base), neighbors: [] };
    const ask = (i: number, place: string) => request('v0', { id: `action${i}`, region: place,
      action: 'independent-with-base', rights: Object.fromEntries((['base', 'troops', 'revenue'] as Part[])
        .map((k) => [k, [`${place}:${k}`]])) });
    const asks = [ask(0, 'base'), ask(1, 'second')];
    const ledger: Ledger = { ...ledgerWith(['base', 'second'].flatMap((place) => (['base', 'troops', 'revenue'] as Part[])
      .map((k) => right('v0', k, { id: `${place}:${k}`, region: place })))),
      consents: Object.fromEntries(asks.map((q) => [q.id, consentFor(q)])) };
    const judged = asks.map((q) => judge(world, ledger, q, 12));
    assert.deepEqual(judged.map((j) => j.overall), ['可', '可']);
    const { after, events } = defect(world, [asks[0]]);
    for (const order of [judged, [...judged].reverse()]) {
      const x = settle(world, after, ledger, order, events, 12);
      assert.deepEqual(asks.map((q) => x.outcomes.find((o) => o.id === q.id)).map((o) => [o!.status, o!.moved]),
        [['settled', full], ['not-adopted', {}]]);
    }
    // 採った要請が食い違う出来事は、どれも保留する。
    const both = [...events, { ...events[0], request: 'action1' }];
    for (const seen of [both, [...both].reverse()]) {
      const x = settle(world, after, ledger, judged, seen, 12);
      assert.deepEqual([x.outcomes.map((o) => o.status), x.ledger.moved], [['held', 'held'], {}]);
    }
    // 決済を2回に分けても、同じ移籍を別の要請には使えない。
    const first = settle(world, after, ledger, [judged[0]], events, 12).ledger;
    const second = settle(world, after, first, [judged[1]], [{ ...events[0], request: 'action1' }], 12);
    assert.deepEqual([second.outcomes[0].status, second.ledger], ['held', first]);
    // 最初の要請が何も移さなくても、採った記録は残る。
    const none = settle(world, after, { ...ledger, rights: [] }, [judge(world, { ...ledger, rights: [] }, asks[0], 12)],
      events, 12).ledger;
    const late = settle(world, after, { ...none, rights: ledger.rights }, [judged[1]],
      [{ ...events[0], request: 'action1' }], 12);
    assert.deepEqual([late.outcomes[0].status, late.ledger.moved], ['held', {}]);
  } },
  { id: 'M1', title: '#454 の台帳の理由を判定の値に対応させる', run: () => {
    const table: [LedgerReason, string, string][] = [
      ['assented', '可', 'assented'], ['refused', '不可', 'refused'], ['unresolved', '不明', 'unanswered'],
      ['ambiguous-request', '不明', 'unanswered'], ['conflicting-replies', '不明', 'conflicting-evidence'],
      ['scope-changed', '不可', 'scope-changed'], ['no-current-request', '不明', 'no-record'],
    ];
    for (const [reason, verdict, out] of table) {
      const j = fromLedgerReason(reason, true, false);
      assert.deepEqual([j.verdict, j.reason], [verdict, out]);
    }
    assert.equal(fromLedgerReason('no-current-request', false, false).verdict, '対象外');
    assert.equal(fromLedgerReason('no-current-request', true, true).verdict, '不可');
    const ask = request('v0', { action: 'independent-with-base' });
    const consents = { [ask.id]: consentFor(ask) };
    const causes: [State, Ledger, string][] = [
      [{ ...board(), regions: {} }, { ...emptyLedger(), consents }, 'region-gone'],
      [board(), { ...emptyLedger(), consents, controlEpoch: { base: 1 } }, 'ruler-changed'],
      [board(), { ...emptyLedger(), consents, delegateEpoch: { base: 1 } }, 'representative-changed'],
      [board(), { ...emptyLedger(), consents: { [ask.id]: consentFor(ask, { scope: ['cap'] }) } }, 'scope-changed'],
    ];
    for (const [world, ledger, cause] of causes) {
      const j = judgeConsent(world, ledger, ask, 12);
      assert.deepEqual([j.verdict, j.reason], ['不可', cause]);
    }
    // #454 の再現が実際に返す理由も、すべて対応がある。
    const seen = new Set(simulate(0, 0).ledger.rows.flatMap((r) => r.groups.flatMap((g) => [g.central.reason, g.local.reason])));
    assert.ok(seen.has('assented') && seen.size > 1, [...seen].join());
    for (const reason of seen) assert.ok(table.some(([r]) => r === reason), reason);
  } },
  { id: 'M2', title: '値の合成（全部要る条件と、代わりになる権限）', run: () => {
    assert.deepEqual([every(['可', '不明', '不可']), every(['可', '不明']), every(['可', '対象外']), every(['対象外'])],
      ['不可', '不明', '可', '対象外']);
    const yes = (amount: number) => ({ verdict: '可' as const, reason: 'confirmed', amount });
    const no = { verdict: '不可' as const, reason: 'expired', amount: null };
    const unknown = { verdict: '不明' as const, reason: 'no-record', amount: null };
    assert.deepEqual([either([no, yes(150)]).verdict, either([no, unknown]).verdict, either([]).verdict], ['可', '不明', '不明']);
    assert.equal(either([yes(200), yes(150)]).amount, either([yes(150), yes(200)]).amount);
  } },
  { id: 'M3', title: '無関係な変化では版が変わらない', run: () => {
    const world = board(), ledger = ledgerWith(holdings(['v0']));
    const before = versionOf(world, ledger, request('v0'));
    world.regions.e1.garrison += 10;
    ledger.controlEpoch.cap = 3;
    assert.equal(versionOf(world, ledger, request('v0')), before);
    world.regions.base.garrison += 10;
    assert.notEqual(versionOf(world, ledger, request('v0')), before);
  } },
  { id: 'C1', title: '判定と決済は盤面の State と渡した台帳を書き換えない', run: () => {
    const world = board(), ledger = ledgerWith(holdings(['v0']));
    const snapshot = structuredClone([world, ledger]);
    decide(world, ledger, [request('v0')]);
    assert.deepEqual([world, ledger], snapshot);
  } },
  { id: 'C4', title: 'ID の匿名化、年月の移動、入力順の反転、保存と再開で移転量が同じ', run: () => {
    // 名前の順が逆になるように付け替える。
    const names: Record<string, string> = { a: 'z9', b: 'm5', c: 'm6', v0: 'y2', v1: 'd1', base: 'r7', cap: 'r9',
      e1: 'r2', f1: 'r1', head_a: 'h3', head_b: 'h2', head_c: 'h1' };
    const play = ({ n = same, shift = 0, reverse = false, resume = false }) => {
      const rights = holdings(['v0', 'v1', 'v2'], n);
      const start = { state: board({ holders: ['v0', 'v1', 'v2'], n, reverse }),
        ledger: ledgerWith(reverse ? rights.reverse() : rights) };
      const one = run(start.state, start.ledger, { n, reverse, month: 12 + shift, people: reverse ? ['v1', 'v0'] : ['v0', 'v1'] });
      const carried = resume ? JSON.parse(JSON.stringify({ state: one.state, ledger: one.ledger })) : one;
      const two = run(carried.state, carried.ledger, { n, reverse, month: 13 + shift, people: ['v2'] });
      return [movedOf(one, n('v0')), movedOf(one, n('v1')), movedOf(two, n('v2'))];
    };
    const expected = [full, full, full];
    for (const variant of [{}, { n: (id: string) => names[id] ?? id }, { shift: 1200 }, { reverse: true }, { resume: true }]) {
      assert.deepEqual(play(variant), expected);
    }
  } },
];

export function main(): void {
  let failed = 0;
  for (const check of CHECKS) {
    try {
      check.run();
      console.log(`合格   ${check.id} ${check.title}`);
    } catch (error) {
      failed++;
      console.log(`不合格 ${check.id} ${check.title}\n${(error as Error).message}`);
    }
  }
  console.log(`${CHECKS.length - failed}/${CHECKS.length} 合格`);
  if (failed) throw new Error(`${failed} checks failed`);
}
