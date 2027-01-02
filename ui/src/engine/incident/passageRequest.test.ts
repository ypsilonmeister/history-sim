import { expect, it } from 'vitest';
import { twoSides, person, faction, region, START } from '../../test-fixtures/twoSides.ts';
import { anonymizedWorld, restoreIds, restoreMonths, timeShiftedWorld } from '../integration/transforms.ts';
import { IncidentConfig, IncidentEngine, IncidentValueError, validateInvariants } from './index.ts';
import { evaluateDecisions, resolveConflictsAndLaunch } from './processes.ts';
import { activePassageRequests, isMutualPeace, relationKind } from './relations.ts';
import type { InvasionIntent, State } from './types.ts';

const HAQ = { MUTUAL_PEACE: 1, WAR_MUTUAL_PEACE: 1, PEACE_HOLDS: 1, PEACE_AHEAD: 1, PASSAGE_REQUEST: 1 };

/** a(r1) - b(r2) - h(r3) の直線3勢力盤面。目的地 r3 の保持者 H=h、途中の地域 r2 の保持者 X=b。 */
function corridorWorld(bRelWithH: 'truce' | 'alliance' | 'mutual_peace' | null = 'truce'): State {
  const w = twoSides({ r1: { mobilizable_troops: 1200, supply_stock: 400 }, r2: { mobilizable_troops: 500, supply_stock: 200 } });
  w.factions.a.maintainable_troops = 1200;
  w.factions.b.maintainable_troops = 1000;
  w.factions.h = { ...faction('p3'), home_region: 'r3', maintainable_troops: 1500 };
  w.persons.p3 = person('h');
  w.regions.r3 = region('h', ['r2'], { mobilizable_troops: 1500, supply_stock: 400, kokudaka: 50000 });
  w.regions.r1.neighbors = ['r2'];
  w.regions.r2.neighbors = ['r1', 'r3'];
  w.relations = [
    { between: ['a', 'b'], kind: 'truce', mutual_peace: {} },
    ...(bRelWithH === 'mutual_peace'
      ? [{ between: ['b', 'h'], kind: 'truce', mutual_peace: {} }]
      : bRelWithH !== null
        ? [{ between: ['b', 'h'], kind: bRelWithH }]
        : []),
  ];
  w.passage_requests = [{
    requester: 'claimant_x',
    destination: 'r3',
    start_month: START,
    source: 'unit-test',
  }];
  return w;
}

it('PASSAGE_REQUEST フラグの真偽値（0/1）を検証する', () => {
  expect(new IncidentConfig({}).PASSAGE_REQUEST).toBe(1);
  expect(new IncidentConfig({ PASSAGE_REQUEST: 0 }).PASSAGE_REQUEST).toBe(0);
  expect(new IncidentConfig({ PASSAGE_REQUEST: 1 }).PASSAGE_REQUEST).toBe(1);
  expect(() => new IncidentConfig({ PASSAGE_REQUEST: 2 })).toThrow(IncidentValueError);
  expect(() => new IncidentConfig({ PASSAGE_REQUEST: -1 })).toThrow(IncidentValueError);
});

it('PASSAGE_REQUEST_EACH_ROUTE=1 なら、目的地を直接攻められる家と、途中の家に断られる家が互いをふさがない', () => {
  // n(r4) は目的地 r3 に直接接し、h と敵対する。a は途中の b に断られる
  const w = corridorWorld('truce');
  w.factions.n = { ...faction('p4'), home_region: 'r4', maintainable_troops: 1000 };
  w.persons.p4 = person('n');
  w.regions.r4 = region('n', ['r3'], { mobilizable_troops: 1800, supply_stock: 400 });
  w.regions.r3.neighbors = ['r2', 'r4'];
  const direct = { acceptor: 'n', target: 'r3', blocker: 'h', holder: 'h' };
  const refused = { acceptor: 'a', target: 'r2', blocker: 'b', holder: 'h' };
  const ask = (each: number, destination: number) => activePassageRequests(w,
    new IncidentConfig({ PASSAGE_REQUEST_EACH_ROUTE: each, PASSAGE_REQUEST_DESTINATION: destination }), START);
  expect(ask(0, 1)).toMatchObject([direct]);
  expect(ask(1, 1)).toMatchObject([refused, direct]);
  expect(ask(0, 0)).toEqual([]);
  expect(ask(1, 0)).toMatchObject([refused]);
});

it('PASSAGE_REQUEST=0 では passage_requests があっても導出・侵攻判断に影響しない', () => {
  const wWith = corridorWorld('truce');
  const wWithout = corridorWorld('truce');
  delete wWithout.passage_requests;

  const cfg = new IncidentConfig({ PASSAGE_REQUEST: 0 });
  expect(activePassageRequests(wWith, cfg, START)).toEqual([]);

  const e1 = new IncidentEngine(wWith, { amplitude: 0, worldSeed: 0, config: cfg });
  const e2 = new IncidentEngine(wWithout, { amplitude: 0, worldSeed: 0, config: cfg });
  e1.stepMonth(START);
  e2.stepMonth(START);
  expect(e1.chronicle).toStrictEqual(e2.chronicle);
});

it('最短距離・総兵力・ID順で引き受け手1家を選び、XがHと通常停戦・同盟なら断りとみなす（相互和睦は除外）', () => {
  const cfg = new IncidentConfig({ PASSAGE_REQUEST: 1 });

  // b が h と通常停戦 -> a が r2 への要請を受ける
  const wTruce = corridorWorld('truce');
  expect(activePassageRequests(wTruce, cfg, START)).toEqual([{
    requester: 'claimant_x', destination: 'r3', acceptor: 'a', target: 'r2', blocker: 'b', holder: 'h',
  }]);

  // b が h と走行中の相互和睦 -> 断りに数えない
  const wMutual = corridorWorld('mutual_peace');
  expect(activePassageRequests(wMutual, cfg, START)).toEqual([]);

  // 開始月前は発火しない
  expect(activePassageRequests(wTruce, cfg, START - 1)).toEqual([]);

  // a と同じ距離でより兵が多い d がいれば d が選ばれる
  const wTie = corridorWorld('truce');
  wTie.factions.d = { ...faction('p4'), home_region: 'r4', maintainable_troops: 2000 };
  wTie.persons.p4 = person('d');
  wTie.regions.r4 = region('d', ['r2'], { mobilizable_troops: 2000, supply_stock: 400, kokudaka: 50000 });
  wTie.regions.r2.neighbors.push('r4');
  expect(activePassageRequests(wTie, cfg, START).map((r) => r.acceptor)).toEqual(['d']);
});

it('PEACE_BREAK=0 でも道を断る相手Xとの相互和睦を破って出兵し、別の和睦相手Yは破らない', () => {
  const w = corridorWorld('truce');
  // a に隣接する別の和睦相手 y（弱小だが経路外）を追加
  w.factions.y = { ...faction('p4'), home_region: 'r4', maintainable_troops: 300 };
  w.persons.p4 = person('y');
  w.regions.r4 = region('y', ['r1'], { mobilizable_troops: 100, supply_stock: 100, kokudaka: 10000 });
  w.regions.r1.neighbors.push('r4');
  w.relations.push({ between: ['a', 'y'], kind: 'truce', mutual_peace: {} });

  const cfg = new IncidentConfig({ ...HAQ, PEACE_BREAK: 0, INVASION_THRESHOLD: -999 });
  const e = new IncidentEngine(w, { amplitude: 0, worldSeed: 0, config: cfg });
  const [intents] = evaluateDecisions(e.ctx.state, cfg, e.ctx.rng, 0, START);

  // y への破棄候補は立たず、b (r2) への passage_request 破棄候補のみ立つ
  expect(intents.some((it) => 'attacker_id' in it && it.attacker_id === 'a' && it.target_region === 'r4')).toBe(false);
  const reqIntent = intents.find((it): it is InvasionIntent => 'attacker_id' in it && it.attacker_id === 'a' && it.target_region === 'r2');
  expect(reqIntent?.breaks_peace?.with).toBe('b');
  expect(reqIntent?.breaks_peace?.via).toBe('passage_request');

  e.ctx.month_index = START;
  resolveConflictsAndLaunch(e.ctx, [reqIntent!]);
  expect(e.chronicle.some((ev) => ev.kind === 'relation_changed' && ev.outcome?.reason === 'peace_broken')).toBe(true);
  expect(relationKind(e.state, 'a', 'b')).toBe('hostile');
  expect(isMutualPeace(e.state, 'a', 'y')).toBe(true);
  expect((e.state.reason_records ?? []).some((r) => r.kind === 'alliance' && r.actor === 'a' && r.other === 'b')).toBe(true);
  expect(() => validateInvariants(e.state)).not.toThrow();
});

it('判断後に相手Xが格上になると出陣直前の再確認で和睦破棄を見送る', () => {
  const w = corridorWorld('truce');
  const cfg = new IncidentConfig({ ...HAQ, PEACE_BREAK: 0 });
  const e = new IncidentEngine(w, {
    amplitude: 0,
    worldSeed: 0,
    config: cfg,
    interventions: [{ month_index: START, kind: 'set_resource', target_type: 'region', target_id: 'r2', field: 'mobilizable_troops', value: 5000 }],
  });
  e.stepMonth(START);
  expect(e.chronicle.some((ev) => ev.kind === 'relation_changed' && ev.outcome?.reason === 'peace_broken' && ev.roles?.faction === 'a')).toBe(false);
  expect(isMutualPeace(e.state, 'a', 'b')).toBe(true);
  expect(() => validateInvariants(e.state)).not.toThrow();
});

it('H+A+Q 有効時も100年移動の結果が一致する（§11-12 年月非依存）', () => {
  const base = corridorWorld('truce');
  const shiftMonths = 1200;
  const shifted = timeShiftedWorld(structuredClone(base)).world;
  expect(shifted.passage_requests![0].start_month).toBe(START + shiftMonths);

  const cfg = new IncidentConfig({ ...HAQ, PEACE_BREAK: 0 });
  const run1 = new IncidentEngine(structuredClone(base), { amplitude: 0, worldSeed: 0, config: cfg });
  const run2 = new IncidentEngine(shifted, { amplitude: 0, worldSeed: 0, config: cfg });
  for (let i = 0; i < 6; i++) {
    run1.stepMonth(START + i);
    run2.stepMonth(START + shiftMonths + i);
  }
  expect(restoreMonths(run2.chronicle)).toStrictEqual(run1.chronicle);
});

it('要請の記録は匿名化の対象になり、読込検査が不正な記録を拒む', () => {
  const base = corridorWorld('truce');
  const { world: anon, maps } = anonymizedWorld(base);
  expect(anon.passage_requests).toEqual([{
    ...base.passage_requests![0], requester: maps.persons.claimant_x, destination: maps.regions.r3,
  }]);
  expect(restoreIds(anon.passage_requests, maps)).toEqual(base.passage_requests);
  for (const bad of [{ destination: 'nowhere' }, { source: '' }, { requester: '' }, { start_month: 1.5 }]) {
    const w = corridorWorld('truce');
    Object.assign(w.passage_requests![0], bad);
    expect(() => validateInvariants(w), JSON.stringify(bad)).toThrow();
  }
});
