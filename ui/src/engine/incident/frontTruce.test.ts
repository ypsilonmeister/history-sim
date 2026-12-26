import { expect, it } from 'vitest';
import { twoSides, person, faction, region } from '../../test-fixtures/twoSides.ts';
import { restoreMonths, timeShiftedWorld } from '../integration/transforms.ts';
import { IncidentConfig, IncidentEngine, IncidentValueError, validateInvariants } from './index.ts';
import { evaluateDecisions } from './processes.ts';
import { evaluateIntents, expireTruces, resolveHostileSoftening, resolveWarTruces } from './repertoire.ts';
import { setPairRelation, warGrievance } from './relations.ts';

const on = { WAR_STALEMATE_MONTHS: 4, HOSTILE_SOFTEN_MONTHS: 4, TRUCE_DURATION_MONTHS: 3 };
function setup(kind = 'war', options = {}) {
  const world = twoSides();
  world.relations = [{ between: ['b', 'a'], kind }];
  const e = new IncidentEngine(world, { config: new IncidentConfig({ ...on, ...options }) });
  e.ctx.month_index = 17; // 開始は 1年1月 = 13
  return e.ctx;
}

it('期間・回数の下限と整数を検証する', () => {
  for (const key of [...Object.keys(on), 'WAR_STALEMATE_MIN_BATTLES_EACH', 'FRONT_SUPPRESSION_RECENT_MONTHS']) {
    for (const value of [-1, 0.5, Number.MAX_SAFE_INTEGER + 1]) {
      expect(() => new IncidentConfig({ [key]: value })).toThrow(IncidentValueError);
    }
  }
  expect(() => new IncidentConfig({ TRUCE_DURATION_MONTHS: 0 })).toThrow();
  expect(() => new IncidentConfig({ WAR_STALEMATE_MIN_BATTLES_EACH: 0 })).toThrow();
});

it('OFF では関係に管理値を足さず年代記も変えない', () => {
  for (const kind of ['war', 'hostile', 'truce']) {
    const ctx = setup(kind, { WAR_STALEMATE_MONTHS: 0, HOSTILE_SOFTEN_MONTHS: 0 });
    const before = structuredClone(ctx.state);
    expireTruces(ctx);
    resolveWarTruces(ctx);
    resolveHostileSoftening(ctx);
    expect(ctx.state).toStrictEqual(before);
    expect(ctx.chronicle).toEqual([]);
  }
});

function battle(ctx: ReturnType<typeof setup>, attacker: string, result = 'stalemate') {
  ctx.emit('battle', { roles: { attacker, defender: attacker === 'a' ? 'b' : 'a' }, outcome: { battle_outcome: result } });
}

it('W1 は両側2回ずつを要求し、満了で遺恨なく敵対に移る', () => {
  const ctx = setup();
  ctx.month_index = 16;
  for (const a of ['a', 'a', 'b']) battle(ctx, a);
  resolveWarTruces(ctx);
  ctx.month_index++;
  resolveWarTruces(ctx);
  expect(ctx.state.relations[0].kind).toBe('war');
  battle(ctx, 'b', 'defender_victory');
  resolveWarTruces(ctx);
  expect(ctx.chronicle.at(-1)?.outcome).toMatchObject({ reason: 'stalemate', expires_month: 20 });
  ctx.month_index = 19;
  expireTruces(ctx);
  expect(ctx.state.relations[0].kind).toBe('truce');
  ctx.month_index++;
  expireTruces(ctx);
  expect(ctx.state.relations[0]).toMatchObject({ kind: 'hostile', last_month: 20 });
  expect(warGrievance(ctx.state, 20, 'a', 'b')).toBe(0);
  expect(warGrievance(ctx.state, 20, 'b', 'a')).toBe(0);
});

it('進展で両側の攻撃回数をリセットし、後続の攻撃を辞書順で保持する', () => {
  const ctx = setup();
  battle(ctx, 'a');
  battle(ctx, 'b', 'attacker_victory');
  battle(ctx, 'b');
  resolveWarTruces(ctx);
  expect(ctx.state.relations[0].war_progress).toEqual({ last_month: 17, attacks_a: [], attacks_b: [17] });
  ctx.month_index++;
  ctx.emit('control_changed', { roles: { attacker: 'a', defender: 'b' } });
  resolveWarTruces(ctx);
  expect(ctx.state.relations[0].war_progress).toEqual({ last_month: 18, attacks_a: [], attacks_b: [] });
});

it('W2 は窓の端の攻撃を含み、隣接がなく窓を抜けた月に成立する', () => {
  const ctx = setup();
  ctx.month_index = 13;
  battle(ctx, 'a');
  resolveWarTruces(ctx);
  ctx.state.regions.r1.neighbors = ctx.state.regions.r2.neighbors = [];
  ctx.month_index = 17;
  resolveWarTruces(ctx);
  expect(ctx.state.relations[0].kind).toBe('war');
  ctx.month_index++;
  resolveWarTruces(ctx);
  expect(ctx.chronicle.at(-1)?.outcome.reason).toBe('no_contact');
});

it.each(['war', 'truce'])('固定停戦は満了せず、崩壊で %s を整理する', kind => {
  const ctx = setup(kind);
  expireTruces(ctx);
  expect(ctx.state.relations[0].kind).toBe(kind);
  ctx.state.regions.r1.controller = 'b';
  resolveWarTruces(ctx);
  expect(ctx.state.relations).toEqual([]);
  expect(ctx.chronicle[0].outcome).toEqual({ relation: null, previous: kind, reason: 'collapsed' });
});

it.each(['intrigue_exposed', 'infiltration_exposed', 'intrigue_succeeded', 'intrigue_failed'])(
  '%s のうち露見だけが冷却を止める', kind => {
    const ctx = setup('hostile');
    ctx.emit(kind, { roles: { actor: 'a', target_faction: 'b' } });
    resolveHostileSoftening(ctx);
    if (kind.endsWith('exposed')) expect(ctx.state.relations[0].last_month).toBe(17);
    else expect(ctx.chronicle.at(-1)?.outcome.reason).toBe('hostile_cooled');
  });

it('新たな敵対の遺恨が消えるまで冷却を待つ', () => {
  const ctx = setup();
  setPairRelation(ctx, [], 'a', 'b', 'hostile');
  ctx.month_index += 4;
  resolveHostileSoftening(ctx);
  expect(ctx.state.relations[0].last_month).toBe(17);
  ctx.month_index += 4;
  resolveHostileSoftening(ctx);
  expect(ctx.state.relations).toEqual([]);
});

it('共通強敵で半期に和解し、敵対中の拒否記憶から同盟候補に戻る', () => {
  const ctx = setup('hostile', { ALLIANCE_REFUSAL_MEMORY: 1 });
  const s = ctx.state;
  s.factions.c = faction('head_c');
  s.persons.head_c = person('c');
  s.regions.r3 = region('c', [], { garrison: 2000 });
  for (const a of ['a', 'b']) s.relations.push({ between: [a, 'c'], kind: 'war' });
  s.alliance_refusals = [{ proposer: 'a', target: 'b', target_head: 'head_b', hostile: true,
    common_enemy: true, adjacent_threat: true }];
  const candidates = () => {
    const targets: string[] = [];
    evaluateIntents(s, ctx.config, ctx.rng, 0, ctx.month_index, undefined, (fid, plans) => {
      if (fid === 'a') targets.push(...plans[0].ranked.map(c => c.target));
      return new Map();
    });
    return targets;
  };
  ctx.month_index = 15;
  expect(candidates()).not.toContain('b');
  resolveHostileSoftening(ctx);
  expect(ctx.chronicle[0].outcome.reason).toBe('hostile_reconciled');
  expect(candidates()).toContain('b');
});

it('占領自領の奪還だけは他方面の戦争で止めない', () => {
  const ctx = setup();
  const s = ctx.state;
  s.factions.c = faction('head_c');
  s.persons.head_c = person('c');
  s.regions.r3 = region('a', ['r1'], { occupier: 'c' });
  s.regions.r1.neighbors.push('r3');
  s.factions.a.maintainable_troops = 2500;
  Object.assign(s.regions.r1, { mobilizable_troops: 2000, supply_stock: 500 });
  s.campaigns.old = { attacker: 'b', commander: 'head_b', origin: 'r2', target: 'r1', phase: 'completed',
    troops_active: 0, supply_carried: 0, supply_line_ok: false, contested: false, objective_outcome: null,
    launch_month: 13, last_incident_id: null };
  const evaluated = (months: number) => {
    const targets: string[] = [];
    evaluateDecisions(s, new IncidentConfig({ FRONT_SUPPRESSION_RECENT_MONTHS: months, FRONT_NEGLIGIBLE_PERCENT: 0 }),
      ctx.rng, 0, 17, undefined, e => targets.push(e.target));
    return targets;
  };
  expect(evaluated(0)).not.toContain('r3');
  expect(evaluated(12)).toContain('r3');
  s.regions.r3.controller = 'c';
  expect(evaluated(12)).not.toContain('r3');
});

it('戦況の月配列を検証し、年号シフトと履歴なし再開で保つ', () => {
  const e = new IncidentEngine(twoSides(), { config: new IncidentConfig(on) });
  e.run(null, 13);
  const p = e.state.relations[0].war_progress!;
  p.attacks_a.push(13);
  const shifted = timeShiftedWorld(e.state).world;
  expect(shifted.relations[0].war_progress?.attacks_a).toEqual([1213]);
  expect(restoreMonths(shifted)).toEqual(e.state);
  const next = IncidentEngine.fromSnapshot(e.toSnapshot(false));
  expect(next.run()).toEqual(e.run());
  p.attacks_b.push(0.5);
  expect(() => validateInvariants(e.state)).toThrow();
});

it.each(['occupying', 'besieging', 'marching'])('膠着中の作戦 %s は進軍だけを停戦で撤収させる', phase => {
  const ctx = setup();
  ctx.state.campaigns.c = {
    attacker: 'a', commander: 'head_a', origin: 'r1', target: 'r2', phase,
    troops_active: 300, supply_carried: 50, supply_line_ok: true, contested: false,
    objective_outcome: null, launch_month: 16, last_incident_id: null,
  };
  ctx.state.persons.head_a.active_campaign_id = 'c';
  for (const a of ['a', 'b', 'a', 'b']) battle(ctx, a);
  resolveWarTruces(ctx);
  if (phase === 'marching') {
    expect(ctx.state.relations[0].kind).toBe('truce');
    expect(ctx.state.campaigns.c.objective_outcome).toBe('aborted_truce_formed');
    expect(ctx.chronicle.at(-1)?.causal_links).toEqual([ctx.chronicle.at(-2)?.incident_id]);
  } else {
    expect(ctx.state.relations[0].kind).toBe('war');
    expect(ctx.state.campaigns.c.phase).toBe(phase);
  }
});

it.each(['war', 'hostile'])('浸透中は %s を維持する', kind => {
  const ctx = setup(kind);
  ctx.state.infiltrations = { x: { actor: 'b', target_faction: 'a', target_region: 'r1',
    phase: 'active', start_month: 16, months_active: 1, agent: 'agent', progress: 1 } };
  for (const a of ['a', 'b', 'a', 'b']) battle(ctx, a);
  resolveWarTruces(ctx);
  ctx.month_index++;
  resolveHostileSoftening(ctx);
  expect(ctx.state.relations[0].kind).toBe(kind);
});

it('履歴なしの再保存でも反復交戦の窓を引き継ぎ、窓外の合戦は残さない', () => {
  const e = new IncidentEngine(twoSides());
  e.run(null, 13);
  battle(e.ctx, 'a');
  const snap = e.toSnapshot(false);
  expect(snap.chronicle).toEqual([]);
  const resumed = IncidentEngine.fromSnapshot(snap);
  expect([...resumed.ctx.battlesSince(12)]).toEqual([...e.ctx.battlesSince(12)]);
  expect(resumed.toSnapshot(false)).toEqual(snap);
  resumed.run(null, 13 + e.config.BATTLE_HOSTILE_WINDOW_MONTHS);
  expect(resumed.toSnapshot(false).recent_battles?.some(b => b.month_index === 13) ?? false).toBe(false);
});
