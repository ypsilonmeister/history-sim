import { expect, it } from 'vitest';
import { twoSides, person, faction, region, START } from '../../test-fixtures/twoSides.ts';
import { restoreMonths, timeShiftedWorld } from '../integration/transforms.ts';
import { IncidentConfig, IncidentEngine, IncidentValueError, validateInvariants } from './index.ts';
import { evaluateDecisions, resolveConflictsAndLaunch } from './processes.ts';
import { resolveMutualPeaces } from './repertoire.ts';
import { isMutualPeace, relationKind } from './relations.ts';
import type { InvasionIntent, State } from './types.ts';

const FLAGS = ['MUTUAL_PEACE', 'WAR_MUTUAL_PEACE', 'PEACE_HOLDS', 'PEACE_AHEAD', 'PEACE_BREAK'] as const;
const HAB = { MUTUAL_PEACE: 1, WAR_MUTUAL_PEACE: 1, PEACE_HOLDS: 1, PEACE_AHEAD: 1, PEACE_BREAK: 1 };

function threeSides(bridgeOnly = false): State {
  const w = twoSides({ r1: { mobilizable_troops: 1000, supply_stock: 300 }, r2: { mobilizable_troops: 1000 } });
  w.factions.a.maintainable_troops = 1000;
  w.factions.b.maintainable_troops = 1000;
  w.factions.c = { ...faction('p3'), home_region: 'r3', maintainable_troops: 2000 };
  w.persons.p3 = person('c');
  w.regions.r3 = region('c', ['r1', 'r2'], { mobilizable_troops: 2000, supply_stock: 500, kokudaka: 100000 });
  w.regions.r1.neighbors = bridgeOnly ? ['r3'] : ['r2', 'r3'];
  w.regions.r2.neighbors = bridgeOnly ? ['r3'] : ['r1', 'r3'];
  return w;
}

it('和睦・破棄系5フラグの真偽値（0/1）を検証する', () => {
  for (const key of FLAGS) {
    expect(() => new IncidentConfig({ [key]: 0 })).not.toThrow();
    expect(() => new IncidentConfig({ [key]: 1 })).not.toThrow();
    for (const bad of [-1, 2, 0.5]) {
      expect(() => new IncidentConfig({ [key]: bad })).toThrow(IncidentValueError);
    }
  }
});

it('全フラグOFF（0）では resolveMutualPeaces が状態も年代記も変えない', () => {
  const w = threeSides();
  w.relations = [
    { between: ['a', 'b'], kind: 'war' },
    { between: ['a', 'c'], kind: 'war' },
    { between: ['b', 'c'], kind: 'war' },
  ];
  const e = new IncidentEngine(w, { config: new IncidentConfig({}) });
  const before = structuredClone(e.ctx.state);
  resolveMutualPeaces(e.ctx);
  expect(e.ctx.state).toStrictEqual(before);
  expect(e.ctx.chronicle).toEqual([]);
});

it('MUTUAL_PEACE+WAR_MUTUAL_PEACE は共通の敵で和睦を結び、PEACE_HOLDS の有無で脅威消失時の継続が分かれる', () => {
  for (const holds of [0, 1] as const) {
    const w = threeSides();
    w.relations = [
      { between: ['a', 'b'], kind: 'war' },
      { between: ['a', 'c'], kind: 'war' },
      { between: ['b', 'c'], kind: 'war' },
    ];
    const e = new IncidentEngine(w, {
      config: new IncidentConfig({ MUTUAL_PEACE: 1, WAR_MUTUAL_PEACE: 1, PEACE_HOLDS: holds }),
    });
    resolveMutualPeaces(e.ctx);
    expect(isMutualPeace(e.ctx.state, 'a', 'b')).toBe(true);
    expect(e.ctx.chronicle.some((ev) => ev.kind === 'relation_changed' && ev.outcome?.reason === 'mutual_peace')).toBe(true);
    expect(() => validateInvariants(e.ctx.state)).not.toThrow();

    // 共通の敵 c を消滅させる
    e.ctx.state.factions.c.status = 'collapsed';
    e.ctx.state.regions.r3.controller = 'a';
    e.ctx.month_index += 1;
    resolveMutualPeaces(e.ctx);
    if (holds === 0) {
      expect(isMutualPeace(e.ctx.state, 'a', 'b')).toBe(false);
      expect(e.ctx.chronicle.some((ev) => ev.kind === 'relation_changed' && ev.outcome?.reason === 'mutual_peace_ended')).toBe(true);
    } else {
      expect(isMutualPeace(e.ctx.state, 'a', 'b')).toBe(true);
    }
  }
});

it('PEACE_AHEAD は共通の敵を挟む非隣接組に先回りで和睦を結ぶ', () => {
  const w = threeSides(true);
  w.relations = [
    { between: ['a', 'c'], kind: 'war' },
    { between: ['b', 'c'], kind: 'war' },
  ];
  const e = new IncidentEngine(w, {
    config: new IncidentConfig({ MUTUAL_PEACE: 1, PEACE_HOLDS: 1, PEACE_AHEAD: 1 }),
  });
  resolveMutualPeaces(e.ctx);
  expect(isMutualPeace(e.ctx.state, 'a', 'b')).toBe(true);
  expect(e.ctx.chronicle.some((ev) => ev.kind === 'relation_changed' && ev.outcome?.reason === 'mutual_peace_ahead')).toBe(true);
});

it('PEACE_BREAK は隣接敵がなく相手が格上以下なら和睦を破って侵攻し、hostile＋冷却記録を残す', () => {
  const w = twoSides({ r1: { mobilizable_troops: 1000, supply_stock: 300 }, r2: { mobilizable_troops: 400 } });
  w.factions.a.maintainable_troops = 1000;
  w.relations = [{ between: ['a', 'b'], kind: 'truce', mutual_peace: {} }];

  const cfg = new IncidentConfig({ ...HAB, INVASION_THRESHOLD: -999 });
  const e = new IncidentEngine(w, { amplitude: 0, worldSeed: 0, config: cfg });
  const [intents] = evaluateDecisions(e.ctx.state, cfg, e.ctx.rng, 0, START);
  const breakIntent = intents.find((it): it is InvasionIntent => 'attacker_id' in it && it.attacker_id === 'a' && it.target_region === 'r2');
  expect(breakIntent?.breaks_peace).toBeDefined();
  expect(breakIntent?.breaks_peace?.with).toBe('b');

  e.ctx.month_index = START;
  resolveConflictsAndLaunch(e.ctx, [breakIntent!]);
  expect(e.chronicle.some((ev) => ev.kind === 'relation_changed' && ev.outcome?.reason === 'peace_broken')).toBe(true);
  expect(relationKind(e.state, 'a', 'b')).toBe('hostile');
  expect((e.state.reason_records ?? []).some((r) => r.kind === 'alliance' && r.actor === 'a' && r.other === 'b')).toBe(true);
  expect(e.chronicle.some((ev) => ev.kind === 'invasion_launched' && ev.roles?.attacker === 'a')).toBe(true);
  expect(() => validateInvariants(e.state)).not.toThrow();
});

it('PEACE_BREAK は別に隣接敵がいる場合、または相手が格上の場合は和睦を破らない', () => {
  const cfg = new IncidentConfig({ ...HAB, INVASION_THRESHOLD: -999 });

  // ケース1: 別に隣接敵 c がいる
  const w1 = threeSides();
  w1.regions.r2.mobilizable_troops = 400;
  w1.relations = [
    { between: ['a', 'b'], kind: 'truce', mutual_peace: {} },
    { between: ['a', 'c'], kind: 'war' },
  ];
  const e1 = new IncidentEngine(w1, { amplitude: 0, worldSeed: 0, config: cfg });
  const [intents1] = evaluateDecisions(e1.ctx.state, cfg, e1.ctx.rng, 0, START);
  expect(intents1.some((it) => 'attacker_id' in it && it.attacker_id === 'a' && it.breaks_peace?.with === 'b')).toBe(false);

  // ケース2: 相手 b が格上（兵力が多い）
  const w2 = twoSides({ r1: { mobilizable_troops: 1000, supply_stock: 300 }, r2: { mobilizable_troops: 2000 } });
  w2.factions.a.maintainable_troops = 1000;
  w2.relations = [{ between: ['a', 'b'], kind: 'truce', mutual_peace: {} }];
  const e2 = new IncidentEngine(w2, { amplitude: 0, worldSeed: 0, config: cfg });
  const [intents2] = evaluateDecisions(e2.ctx.state, cfg, e2.ctx.rng, 0, START);
  expect(intents2.some((it) => 'attacker_id' in it && it.attacker_id === 'a' && it.breaks_peace?.with === 'b')).toBe(false);
});

it('PEACE_BREAK は同月内の先行出陣や判断後の兵力変動で条件が崩れたら出陣直前に見送る', () => {
  const cfg = new IncidentConfig({ ...HAB, REGION_SCALE_INCOME: 0 });

  // ケース1: 同月内の出陣順（c→a が先に和睦を破って敵対すると、a は隣接敵を抱えるため a→b の和睦を破らない）
  const w1 = twoSides({ r1: { mobilizable_troops: 1000, supply_stock: 300 }, r2: { mobilizable_troops: 400 } });
  w1.factions.a.maintainable_troops = 1000;
  w1.factions.c = { ...faction('p3'), home_region: 'r3', maintainable_troops: 5000 };
  w1.persons.p3 = person('c');
  w1.regions.r3 = region('c', ['r1'], { mobilizable_troops: 5000, supply_stock: 2000, kokudaka: 100000 });
  w1.regions.r1.neighbors = ['r2', 'r3'];
  w1.regions.r2.neighbors = ['r1'];
  w1.relations = [
    { between: ['a', 'b'], kind: 'truce', mutual_peace: {} },
    { between: ['a', 'c'], kind: 'truce', mutual_peace: {} },
  ];
  const e1 = new IncidentEngine(w1, { amplitude: 0, worldSeed: 0, config: cfg });
  e1.stepMonth(START);
  expect(e1.chronicle.some((ev) => ev.kind === 'relation_changed' && ev.outcome?.reason === 'peace_broken' && ev.roles?.faction === 'c')).toBe(true);
  expect(e1.chronicle.some((ev) => ev.kind === 'relation_changed' && ev.outcome?.reason === 'peace_broken' && ev.roles?.faction === 'a')).toBe(false);
  expect(isMutualPeace(e1.state, 'a', 'b')).toBe(true);
  expect(() => validateInvariants(e1.state)).not.toThrow();

  // ケース2: 判断後の set_resource で相手 b が格上になった場合も a→b の和睦を破らない
  const w2 = twoSides({ r1: { mobilizable_troops: 1000, supply_stock: 300 }, r2: { mobilizable_troops: 400 } });
  w2.factions.a.maintainable_troops = 1000;
  w2.relations = [{ between: ['a', 'b'], kind: 'truce', mutual_peace: {} }];
  const e2 = new IncidentEngine(w2, {
    amplitude: 0,
    worldSeed: 0,
    config: cfg,
    interventions: [{ month_index: START, kind: 'set_resource', target_type: 'region', target_id: 'r2', field: 'mobilizable_troops', value: 5000 }],
  });
  e2.stepMonth(START);
  expect(e2.chronicle.some((ev) => ev.kind === 'relation_changed' && ev.outcome?.reason === 'peace_broken' && ev.roles?.faction === 'a')).toBe(false);
  expect(isMutualPeace(e2.state, 'a', 'b')).toBe(true);
  expect(() => validateInvariants(e2.state)).not.toThrow();
});

it('H+A+B 有効時も100年移動の結果が一致する（§11-12 年月非依存）', () => {
  const base = threeSides();
  base.regions.r2.mobilizable_troops = 400;
  base.relations = [
    { between: ['a', 'b'], kind: 'war' },
    { between: ['a', 'c'], kind: 'war' },
    { between: ['b', 'c'], kind: 'war' },
  ];
  const e0 = new IncidentEngine(structuredClone(base), { amplitude: 0, worldSeed: 0, config: new IncidentConfig(HAB) });
  const shifted = timeShiftedWorld(structuredClone(base)).world;
  const e1 = new IncidentEngine(shifted, { amplitude: 0, worldSeed: 0, config: new IncidentConfig(HAB) });
  e0.run(null, START + 11);
  e1.run(null, START + 1211);
  expect(restoreMonths(e1.state)).toEqual(e0.state);
});

/** 互いに接する3家。守備兵は weak < mid < strong で、関係は3組とも同じ。 */
function triangle([weak, mid, strong]: string[], relation: Omit<State['relations'][number], 'between'>): State {
  const names = [weak, mid, strong];
  const w = twoSides();
  w.factions = Object.fromEntries(names.map((n) => [n, faction(`head-${n}`)]));
  w.persons = Object.fromEntries(names.map((n) => [`head-${n}`, person(n)]));
  w.regions = Object.fromEntries(names.map((n, i) => [`r-${n}`,
    region(n, names.filter((m) => m !== n).map((m) => `r-${m}`), { garrison: 500 + i * 10 })]));
  w.relations = [[weak, mid], [weak, strong], [mid, strong]].map((pair) =>
    ({ ...structuredClone(relation), between: [...pair].sort() as [string, string] }));
  return w;
}
const ORDERS = [['a', 'b', 'c'], ['a', 'c', 'b'], ['b', 'a', 'c'], ['b', 'c', 'a'], ['c', 'a', 'b'], ['c', 'b', 'a']];

it('同じ月に結ぶ和睦は、勢力 ID の付け方に依らない', () => {
  for (const names of ORDERS) {
    const e = new IncidentEngine(triangle(names, { kind: 'hostile' }), { config: new IncidentConfig({ MUTUAL_PEACE: 1 }) });
    resolveMutualPeaces(e.ctx);
    const formed = e.ctx.state.relations.filter((r) => r.kind === 'truce').length;
    expect(formed, names.join()).toBe(3);
  }
});

it('同じ月に解く和睦は、勢力 ID の付け方に依らない', () => {
  for (const names of ORDERS) {
    const world = triangle(names, { kind: 'truce', mutual_peace: { from_war: true } });
    const e = new IncidentEngine(world, { config: new IncidentConfig({ MUTUAL_PEACE: 1, WAR_MUTUAL_PEACE: 1, PEACE_HOLDS: 0 }) });
    resolveMutualPeaces(e.ctx);
    expect(e.ctx.state.relations.map((r) => r.kind), names.join()).toEqual(['hostile', 'hostile', 'hostile']);
  }
});

it('領地が接する前の和睦では、出兵してきただけの遠い敵を数えない', () => {
  // d は a と b のどちらとも接しない。a へ出兵したことがあり、b の同盟相手なので、数えると a と b は結べない
  for (const adjacent of [false, true]) {
    const w = threeSides(!adjacent);
    w.factions.d = { ...faction('p4'), home_region: 'r4', maintainable_troops: 1000 };
    w.persons.p4 = person('d');
    w.regions.r4 = region('d', ['r3'], { mobilizable_troops: 1000 });
    w.regions.r3.neighbors = ['r1', 'r2', 'r4'];
    w.relations = [
      { between: ['a', 'c'], kind: 'war' },
      { between: ['b', 'c'], kind: 'war' },
      { between: ['a', 'd'], kind: 'hostile' },
      { between: ['b', 'd'], kind: 'alliance' },
    ];
    const e = new IncidentEngine(w, {
      config: new IncidentConfig({ MUTUAL_PEACE: 1, WAR_MUTUAL_PEACE: 1, PEACE_HOLDS: 1, PEACE_AHEAD: 1 }),
    });
    e.ctx.state.campaigns.past = { attacker: 'd', target: 'r1', phase: 'closed', launch_month: START } as State['campaigns'][string];
    resolveMutualPeaces(e.ctx);
    expect(isMutualPeace(e.ctx.state, 'a', 'b'), `adjacent=${adjacent}`).toBe(!adjacent);
  }
});
