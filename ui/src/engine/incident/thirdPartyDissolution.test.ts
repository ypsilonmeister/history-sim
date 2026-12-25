/**
 * 第三国への侵攻による同盟解消（Issue #264、DESIGN_11 §11-91）。人工世界のみ。
 * 数値はすべて仮値で、史実の主張ではない。
 */
import { describe, expect, it } from 'vitest';
import { faction, person, region, START } from '../../test-fixtures/twoSides.ts';
import {
  IncidentConfig, IncidentEngine, IncidentValueError, validateInvariants,
  type ConfigValues, type State,
} from './index.ts';
import { relationKind, warGrievance } from './relations.ts';
import { hasHouseBridge, resolveThirdPartyAllianceDissolutions } from './repertoire.ts';

const ON: Partial<ConfigValues> = { ALLIANCE_THIRD_PARTY_DISSOLUTION: 1 };

/** a（侵攻側）・b（観測者）・c（被害側）の三国。a×b は同盟、b×c は指定の関係。 */
function triangle(bcRelation: string | null = 'alliance'): State {
  const state: State = {
    period: { start: [1, 1], end: [1, 6] },
    factions: {
      a: { ...faction('head_a'), house: 'house_a' },
      b: { ...faction('head_b'), house: 'house_b' },
      c: { ...faction('head_c'), house: 'house_c' },
    },
    persons: {
      head_a: person('a'),
      head_b: person('b'),
      head_c: person('c'),
    },
    regions: {
      ra: region('a', ['rc'], { garrison: 300, mobilizable_troops: 1000, supply_stock: 500 }),
      rb: region('b', []),
      rc: region('c', ['ra'], { garrison: 200, mobilizable_troops: 100, supply_stock: 200 }),
    },
    relations: [
      { between: ['a', 'b'], kind: 'alliance' },
      ...(bcRelation ? [{ between: ['b', 'c'], kind: bcRelation }] : []),
    ],
    lineage: { parentage: {}, memberships: [], unions: [] },
    campaigns: {},
  };
  return state;
}

function runTrigger(
  state: State,
  trigger: { kind: string; attacker: string; defender: string; regionId?: string },
  overrides: Partial<ConfigValues> = ON,
  month = START,
) {
  const engine = new IncidentEngine(state, { config: new IncidentConfig(overrides), amplitude: 20, worldSeed: 7 });
  engine.ctx.month_index = month;
  const ev = engine.ctx.emit(trigger.kind, {
    regionId: trigger.regionId ?? 'rc',
    roles: { attacker: trigger.attacker, defender: trigger.defender },
  });
  resolveThirdPartyAllianceDissolutions(engine.ctx);
  validateInvariants(engine.state);
  return { engine, ev, dissolved: engine.chronicle.filter((i) => i.kind === 'alliance_dissolved') };
}

describe('設定', () => {
  it('既定は有効（1、§11-94）で、0/1 以外を拒否する', () => {
    expect(new IncidentConfig().ALLIANCE_THIRD_PARTY_DISSOLUTION).toBe(1);
    for (const bad of [-1, 2, 0.5]) {
      expect(() => new IncidentConfig({ ALLIANCE_THIRD_PARTY_DISSOLUTION: bad })).toThrow(IncidentValueError);
    }
  });

  it('無効のときは第三国への侵攻があっても解消しない', () => {
    const { engine, dissolved } = runTrigger(triangle('subordinate'), { kind: 'battle', attacker: 'a', defender: 'c' },
      { ALLIANCE_THIRD_PARTY_DISSOLUTION: 0 });
    expect(dissolved).toStrictEqual([]);
    expect(relationKind(engine.state, 'a', 'b')).toBe('alliance');
    expect(engine.rngCounters).toStrictEqual({});
  });
});

describe('縁の深さと引き金', () => {
  it('従属国への battle で同盟を解消して敵対・遺恨・友好度低下を適用し、乱数を引かない', () => {
    const { engine, ev, dissolved } = runTrigger(
      triangle('subordinate'),
      { kind: 'battle', attacker: 'a', defender: 'c' },
      { ...ON, AFFINITY_ENABLED: 1 },
    );
    expect(dissolved).toHaveLength(1);
    expect(dissolved[0]).toMatchObject({
      region_id: 'rc',
      roles: { faction: 'b', factions: ['a', 'b'], aggressor: 'a', victim: 'c' },
      causal_links: [ev.incident_id],
      outcome: { reason: 'third_party_aggression', trigger_kind: 'battle', tie: 'subordinate' },
    });
    expect(relationKind(engine.state, 'a', 'b')).toBe('hostile');
    expect(engine.state.affinities?.['a|b']).toBe(-engine.config.AFFINITY_DISSOLUTION_LOSS);
    expect(warGrievance(engine.state, START, 'a', 'b')).toBeGreaterThan(0);
    expect(warGrievance(engine.state, START, 'b', 'a')).toBeGreaterThan(0);
    expect(engine.rngCounters).toStrictEqual({});
  });

  it('control_changed（無血の浸透奪取など）でも発火する', () => {
    const { engine, ev, dissolved } = runTrigger(
      triangle('subordinate'),
      { kind: 'control_changed', attacker: 'a', defender: 'c' },
    );
    expect(dissolved).toHaveLength(1);
    expect(dissolved[0].causal_links).toStrictEqual([ev.incident_id]);
    expect(dissolved[0].outcome).toEqual({
      reason: 'third_party_aggression',
      trigger_kind: 'control_changed',
      tie: 'subordinate',
    });
    expect(relationKind(engine.state, 'a', 'b')).toBe('hostile');
  });

  it('防衛側（c が a を攻めた battle）や未露見の浸透開始では発火しない', () => {
    const defended = runTrigger(triangle('subordinate'), { kind: 'battle', attacker: 'c', defender: 'a' });
    expect(defended.dissolved).toStrictEqual([]);
    const secret = runTrigger(triangle('subordinate'), { kind: 'infiltration_started', attacker: 'a', defender: 'c' });
    expect(secret.dissolved).toStrictEqual([]);
  });

  it('単なる同盟（家系結合なし）では発火しない', () => {
    const { engine, dissolved } = runTrigger(triangle('alliance'), { kind: 'battle', attacker: 'a', defender: 'c' });
    expect(dissolved).toStrictEqual([]);
    expect(relationKind(engine.state, 'a', 'b')).toBe('alliance');
  });

  it('二家所属（有効期間・生存・所属勢力）の家系結合がある同盟では発火する', () => {
    const state = triangle('alliance');
    state.persons.bridge = { ...person('b'), role: 'retainer' };
    state.lineage!.memberships!.push(
      { person: 'bridge', house: 'house_c', kind: 'birth', from: null, to: null },
      { person: 'bridge', house: 'house_b', kind: 'marriage', from: START - 1, to: START + 1 },
    );
    expect(hasHouseBridge(state, 'b', 'c', START)).toBe(true);
    const { engine, dissolved } = runTrigger(state, { kind: 'battle', attacker: 'a', defender: 'c' });
    expect(dissolved).toHaveLength(1);
    expect(dissolved[0].outcome.tie).toBe('alliance_house_bridge');
    expect(relationKind(engine.state, 'a', 'b')).toBe('hostile');

    // 期限切れ・死亡・他勢力移籍なら結合しない
    const expired = structuredClone(state);
    expired.lineage!.memberships![1].to = START - 1;
    expect(hasHouseBridge(expired, 'b', 'c', START)).toBe(false);

    const dead = structuredClone(state);
    dead.persons.bridge.alive = false;
    expect(hasHouseBridge(dead, 'b', 'c', START)).toBe(false);

    const moved = structuredClone(state);
    moved.persons.bridge.faction = 'a';
    expect(hasHouseBridge(moved, 'b', 'c', START)).toBe(false);
  });

  it('有効な婚姻（union）による両家の結合で発火し、対称に判定する', () => {
    const state = triangle('alliance');
    state.persons.bride = { ...person('b'), role: 'retainer' };
    state.lineage!.memberships!.push(
      { person: 'bride', house: 'house_b', kind: 'birth', from: null, to: null },
      { person: 'head_c', house: 'house_c', kind: 'birth', from: null, to: null },
    );
    state.lineage!.unions!.push({ a: 'head_c', b: 'bride', from: START, to: null });
    expect(hasHouseBridge(state, 'b', 'c', START)).toBe(true);
    expect(hasHouseBridge(state, 'c', 'b', START)).toBe(true);
    expect(hasHouseBridge(state, 'b', 'c', START - 1)).toBe(false);

    const { dissolved } = runTrigger(state, { kind: 'battle', attacker: 'a', defender: 'c' });
    expect(dissolved).toHaveLength(1);
    expect(dissolved[0].outcome.tie).toBe('alliance_house_bridge');
  });

  it('離反家臣による parentage だけの結合は偽陽性にしない', () => {
    const state = triangle('alliance');
    state.persons.defector = { ...person('b'), role: 'retainer' };
    state.lineage!.memberships!.push(
      { person: 'head_c', house: 'house_c', kind: 'birth', from: null, to: null },
      { person: 'defector', house: 'house_b', kind: 'birth', from: null, to: null },
    );
    state.lineage!.parentage!.defector = { father: 'head_c', mother: null };
    expect(hasHouseBridge(state, 'b', 'c', START)).toBe(false);
    const { dissolved } = runTrigger(state, { kind: 'battle', attacker: 'a', defender: 'c' });
    expect(dissolved).toStrictEqual([]);
  });
});

describe('抑制条件・順序・stepMonth 統合', () => {
  it('定着期間中・行動不能・仮勢力の観測者では発火しない', () => {
    const settling = triangle('subordinate');
    settling.factions.b.independent_since_month = START;
    expect(runTrigger(settling, { kind: 'battle', attacker: 'a', defender: 'c' }).dissolved).toStrictEqual([]);

    const minor = triangle('subordinate');
    minor.persons.head_b.minor = true;
    expect(runTrigger(minor, { kind: 'battle', attacker: 'a', defender: 'c' }).dissolved).toStrictEqual([]);

    const stubObserver = triangle('subordinate');
    stubObserver.factions.b.stub = { replace_with: 'x', schedule: [] };
    expect(runTrigger(stubObserver, { kind: 'battle', attacker: 'a', defender: 'c' }).dissolved).toStrictEqual([]);

    const stubAggressor = triangle('subordinate');
    stubAggressor.factions.a.stub = { replace_with: 'x', schedule: [] };
    expect(runTrigger(stubAggressor, { kind: 'battle', attacker: 'a', defender: 'c' }).dissolved).toStrictEqual([]);
  });

  it('同月に複数の被害国がある場合は1回だけ解消し、被害国 ID の辞書順先頭を記録する', () => {
    const state = triangle('subordinate');
    state.factions.d = { ...faction('head_d'), house: 'house_d' };
    state.persons.head_d = person('d');
    state.regions.rd = region('d', ['ra']);
    state.relations.push({ between: ['b', 'd'], kind: 'subordinate' });

    const engine = new IncidentEngine(state, { config: new IncidentConfig(ON) });
    engine.ctx.month_index = START;
    // d を先に記録しても、被害国 ID 順で c が選ばれる
    engine.ctx.emit('battle', { regionId: 'rd', roles: { attacker: 'a', defender: 'd' } });
    const firstC = engine.ctx.emit('battle', { regionId: 'rc', roles: { attacker: 'a', defender: 'c' } });
    engine.ctx.emit('control_changed', { regionId: 'rc', roles: { attacker: 'a', defender: 'c' } });
    resolveThirdPartyAllianceDissolutions(engine.ctx);

    const dissolved = engine.chronicle.filter((i) => i.kind === 'alliance_dissolved');
    expect(dissolved).toHaveLength(1);
    expect(dissolved[0].roles.victim).toBe('c');
    expect(dissolved[0].causal_links).toStrictEqual([firstC.incident_id]);
    expect(relationKind(engine.state, 'a', 'b')).toBe('hostile');
  });

  it('victim が最後の領地を失う同月でも、崩壊解消より先に第三国侵攻の解消が発火する', () => {
    const state = triangle('subordinate');
    // a の rc への侵攻で c が無領になるよう、rc の守備を弱くして a の兵を厚くする
    state.regions.rc.garrison = 50;
    state.regions.rc.mobilizable_troops = 0;
    state.regions.ra.mobilizable_troops = 1000;
    state.persons.head_a.stats.ambition = 100;
    state.persons.head_a.stats.command = 100;
    state.persons.head_a.stats.valor = 100;
    state.relations.push({ between: ['a', 'c'], kind: 'hostile' });
    state.factions.a.maintainable_troops = 1500;
    const engine = new IncidentEngine(state, { config: new IncidentConfig({ ...ON, INVASION_THRESHOLD: -999 }), worldSeed: 0 });
    engine.run([1, 1], [1, 4]);
    const dissolved = engine.chronicle.filter((i) => i.kind === 'alliance_dissolved');
    expect(dissolved.length).toBeGreaterThanOrEqual(1);
    expect(dissolved[0].outcome.reason).toBe('third_party_aggression');
    expect(relationKind(engine.state, 'a', 'b')).toBe('hostile');
    // 被害国 c の同盟解消（collapsed）より前、または同時期に発火している
    const cLost = engine.chronicle.find((i) => i.kind === 'control_changed' && i.roles.defender === 'c');
    if (cLost) {
      const triggerIdx = engine.chronicle.findIndex((i) => i.kind === 'battle' && i.roles.defender === 'c');
      expect(dissolved[0].month_index).toBe(engine.chronicle[triggerIdx].month_index);
    }
  });
});
