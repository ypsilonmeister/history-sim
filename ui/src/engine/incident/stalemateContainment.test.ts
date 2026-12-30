/** 動的膠着牽制（CONTAINMENT: STALEMATE_CONTAIN_*）。既定 0（無効）、人工世界のみ。 */
import { describe, expect, it } from 'vitest';
import {
  IncidentConfig,
  IncidentEngine,
  IncidentValueError,
  InvariantViolationError,
  validateInvariants,
  type ConfigValues,
  type State,
} from './index.ts';
import { evaluateDecisions } from './processes.ts';
import { anonymizedWorld } from '../integration/transforms.ts';
import { START, twoSides } from '../../test-fixtures/twoSides.ts';

function containmentWorld(): State {
  const s = twoSides();
  s.factions.a.maintainable_troops = 1000;
  s.factions.b.maintainable_troops = 1000;
  s.regions.r1.garrison = 600;
  s.regions.r1.mobilizable_troops = 500;
  s.regions.r1.supply_stock = 300;
  s.regions.r2.garrison = 400;
  s.regions.r2.supply_stock = 200;
  s.persons.head_a.stats = { ...s.persons.head_a.stats, leadership: 80, valor: 80, intellect: 80, politics: 70 };
  s.persons.head_b.stats = { ...s.persons.head_b.stats, leadership: 70, valor: 70, intellect: 70, politics: 60 };
  s.relations = [{ between: ['a', 'b'], kind: 'war' }];
  return s;
}

function evalScore(
  state: State,
  overrides: Partial<ConfigValues>,
  hook?: (c: { attacker: string; target: string }) => number,
): number | null {
  const engine = new IncidentEngine(state, { config: new IncidentConfig(overrides) });
  engine.ctx.month_index = START;
  let captured: number | null = null;
  evaluateDecisions(
    engine.state,
    engine.config,
    engine.ctx.rng,
    0,
    START,
    hook,
    (ev) => {
      if (ev.attacker === 'a' && ev.target === 'r2') captured = ev.score;
    },
  );
  return captured;
}

describe('動的膠着牽制（STALEMATE_CONTAIN_*）', () => {
  it('既定は無効（0）で、負数や非整数を拒む', () => {
    const cfg = new IncidentConfig();
    expect(cfg.STALEMATE_CONTAIN_MIN_REPULSES).toBe(0);
    expect(cfg.STALEMATE_CONTAIN_MIN_GARRISON).toBe(350);
    expect(cfg.STALEMATE_CONTAIN_MIN_INTELLECT).toBe(65);
    expect(cfg.STALEMATE_CONTAIN_PENALTY).toBe(50);
    for (const key of [
      'STALEMATE_CONTAIN_MIN_REPULSES',
      'STALEMATE_CONTAIN_MIN_GARRISON',
      'STALEMATE_CONTAIN_MIN_INTELLECT',
      'STALEMATE_CONTAIN_PENALTY',
    ] as const) {
      for (const bad of [-1, 1.5, Number.NaN]) {
        expect(() => new IncidentConfig({ [key]: bad })).toThrow(IncidentValueError);
      }
    }
  });

  it('無効時は repulse_counts があっても評価点を変えない', () => {
    const s = containmentWorld();
    s.repulse_counts = { 'a->r2:b': 10 };
    const off = evalScore(s, { STALEMATE_CONTAIN_MIN_REPULSES: 0 });
    const clean = containmentWorld();
    const base = evalScore(clean, { STALEMATE_CONTAIN_MIN_REPULSES: 0 });
    expect(off).not.toBeNull();
    expect(off).toBe(base);
  });

  it('撃退累計・守備・知略の3条件を満たす正面だけ減点し、外れれば自動復帰する', () => {
    const baseWorld = containmentWorld();
    const baseScore = evalScore(baseWorld, { STALEMATE_CONTAIN_MIN_REPULSES: 4 });
    expect(baseScore).not.toBeNull();

    // 撃退 3 回では未発動
    const r3 = containmentWorld();
    r3.repulse_counts = { 'a->r2:b': 3 };
    expect(evalScore(r3, { STALEMATE_CONTAIN_MIN_REPULSES: 4 })).toBe(baseScore);

    // 撃退 4 回 + 守備 400 + 知略 70 → -50 減点（CONTAINMENT 発動）
    const r4 = containmentWorld();
    r4.repulse_counts = { 'a->r2:b': 4 };
    expect(evalScore(r4, { STALEMATE_CONTAIN_MIN_REPULSES: 4 })).toBe(baseScore! - 50);

    // 守備が閾値未満に落ちれば自動解除
    const lowGar = containmentWorld();
    lowGar.repulse_counts = { 'a->r2:b': 4 };
    lowGar.regions.r2.garrison = 349;
    const lowGarBase = containmentWorld();
    lowGarBase.regions.r2.garrison = 349;
    expect(evalScore(lowGar, { STALEMATE_CONTAIN_MIN_REPULSES: 4 }))
      .toBe(evalScore(lowGarBase, { STALEMATE_CONTAIN_MIN_REPULSES: 4 }));

    // 当主の知略が閾値未満に下がれば自動解除（代替わり相当）
    const lowInt = containmentWorld();
    lowInt.repulse_counts = { 'a->r2:b': 4 };
    lowInt.persons.head_b.stats.intellect = 64;
    const lowIntBase = containmentWorld();
    lowIntBase.persons.head_b.stats.intellect = 64;
    expect(evalScore(lowInt, { STALEMATE_CONTAIN_MIN_REPULSES: 4 }))
      .toBe(evalScore(lowIntBase, { STALEMATE_CONTAIN_MIN_REPULSES: 4 }));
  });

  it('invasionScore フックと加算で合成され、地域支配の交代で撃退累計が消去される', () => {
    const s = containmentWorld();
    s.repulse_counts = { 'a->r2:b': 4 };
    const base = evalScore(containmentWorld(), { STALEMATE_CONTAIN_MIN_REPULSES: 4 });
    const withHook = evalScore(s, { STALEMATE_CONTAIN_MIN_REPULSES: 4 }, () => 7);
    expect(withHook).toBe(base! - 50 + 7);

    const engine = new IncidentEngine(s, { config: new IncidentConfig({ STALEMATE_CONTAIN_MIN_REPULSES: 4 }) });
    engine.ctx.set([], 'regions', 'r2', 'controller', 'a');
    expect(engine.state.repulse_counts?.['a->r2:b']).toBeUndefined();
  });

  it('無効で開くと既存の repulse_counts を削除し、不変条件検査で不正値を拒む', () => {
    const s = containmentWorld();
    s.repulse_counts = { 'a->r2:b': 2 };
    const off = new IncidentEngine(s, { config: new IncidentConfig({ STALEMATE_CONTAIN_MIN_REPULSES: 0 }) });
    expect(off.state.repulse_counts).toBeUndefined();

    const valid = containmentWorld();
    valid.repulse_counts = { 'a->r2:b': 2 };
    expect(() => validateInvariants(valid)).not.toThrow();

    for (const bad of [
      { 'unknown->r2:b': 1 },
      { 'a->unknown:b': 1 },
      { 'a->r2:unknown': 1 },
      { 'a->r2:a': 1 },
      { 'a->r2:b': 0 },
      { 'a->r2:b': -1.5 },
      { 'a->r2:b': '2' as unknown as number },
      { bad_key: 1 },
    ]) {
      const w = containmentWorld();
      w.repulse_counts = bad as unknown as Record<string, number>;
      expect(() => validateInvariants(w)).toThrow(InvariantViolationError);
    }
  });

  it('実戦の撃退（repulsed）で repulse_counts が加算される', () => {
    const s = containmentWorld();
    s.regions.r1.garrison = 500;
    s.regions.r1.mobilizable_troops = 500;
    s.regions.r1.supply_stock = 400;
    s.regions.r2.garrison = 900;
    s.persons.head_a.stats = { ...s.persons.head_a.stats, leadership: 40, valor: 40 };
    s.persons.head_b.stats = { ...s.persons.head_b.stats, leadership: 90, valor: 90 };
    const engine = new IncidentEngine(s, {
      config: new IncidentConfig({ STALEMATE_CONTAIN_MIN_REPULSES: 2, INVASION_THRESHOLD: -200 }),
    });
    engine.run();
    const repulsedBattles = engine.chronicle.filter(
      (i) => i.kind === 'battle' && i.roles.attacker === 'a' && i.region_id === 'r2' && i.outcome.objective_outcome === 'repulsed',
    ).length;
    expect(repulsedBattles).toBeGreaterThan(0);
    expect(engine.state.repulse_counts?.['a->r2:b']).toBe(repulsedBattles);
  });

  it('anonymizedWorld で repulse_counts のキー内 ID を匿名化する', () => {
    const s = containmentWorld();
    s.repulse_counts = { 'a->r2:b': 3 };
    const { world: anon, maps } = anonymizedWorld(s);
    const expectedKey = `${maps.factions.a}->${maps.regions.r2}:${maps.factions.b}`;
    expect(anon.repulse_counts).toEqual({ [expectedKey]: 3 });
  });
});
