/** 交戦相手への浸透加点（INFILTRATION_WAR_BONUS、既定OFF）。人工世界のみ。 */
import { describe, expect, it } from 'vitest';
import { IncidentConfig, IncidentEngine, IncidentValueError, type InfiltrationIntent, type Relation, type State } from './index.ts';
import { evaluateDecisions } from './processes.ts';
import { recordWarAttack, setPairRelation } from './relations.ts';
import { canonicalStateHash, validateInvariants } from './state.ts';
import { anonymizedWorld, restoreMonths, timeShiftedWorld } from '../integration/transforms.ts';
import { faction, person, START, twoSides } from '../../test-fixtures/twoSides.ts';

function infiltrationWorld(relation: Relation['kind'] | null, vacantTarget = false): State {
  const s = twoSides();
  const base = structuredClone(s.persons.head_a);
  s.persons.head_a.stats.intellect = 70;
  s.persons.head_a.stats.politics = 60;
  s.persons.head_b.stats.intellect = 60;
  s.persons.agent_a = {
    ...base,
    name: 'agent_a',
    faction: 'a',
    role: 'retainer',
    active_campaign_id: null,
    stats: { leadership: 50, valor: 50, intellect: 68, politics: 60, loyalty: 80, ambition: 30 },
  };
  s.factions.a.treasury_supply = 200;
  s.factions.a.exhaustion = 0;
  s.regions.r2.garrison = 100;
  s.regions.r2.devastation = 20;
  if (vacantTarget) {
    s.regions.r2.controller = null;
  }
  s.relations = relation === null
    ? []
    : [{ between: ['a', 'b'], kind: relation }];
  return s;
}

function infiltrationIntent(state: State, bonus: number, threshold = 1, memory = 0, region = 'r2'): InfiltrationIntent | null {
  const engine = new IncidentEngine(state, {
    config: new IncidentConfig({
      INFILTRATION_WAR_BONUS: bonus,
      INFILTRATION_RESIST_MEMORY: memory,
      INFILTRATION_THRESHOLD: threshold,
    }),
  });
  engine.ctx.month_index = START;
  const [intents] = evaluateDecisions(engine.state, engine.config, engine.ctx.rng, 0, START);
  return intents.find((i): i is InfiltrationIntent => i.kind === 'infiltration' && i.actor_id === 'a' && i.target_region === region) ?? null;
}

describe('本領抵抗後の交戦加点（#226）', () => {
  const record = { actor: 'a', other: 'b', region: 'r2', head: 'head_b' };
  it('既定は有効（1）で、0・1のみ受け付ける', () => {
    expect(new IncidentConfig().INFILTRATION_RESIST_MEMORY).toBe(1);
    for (const value of [-1, 0.5, 2]) {
      expect(() => new IncidentConfig({ INFILTRATION_RESIST_MEMORY: value })).toThrow(IncidentValueError);
    }
  });

  it('交戦加点だけを外す。素点で閾値に届く場合は同じ本領を再試行できる', () => {
    const s = infiltrationWorld('war');
    s.factions.b.seat_region = 'r2';
    const base = infiltrationIntent(s, 0)!.priority_score;
    expect(infiltrationIntent(s, 10, 1, 1)!.priority_score).toBe(base + 10);
    s.seat_resistances = [record];
    expect(infiltrationIntent(s, 10, base + 1, 0)!.priority_score).toBe(base + 10);
    expect(infiltrationIntent(s, 10, base + 1, 1)).toBeNull();
    expect(infiltrationIntent(s, 10, base, 1)).toMatchObject({ target_region: 'r2', priority_score: base });
  });

  it('同じ相手の別の地域には加点が残り、通常の順位で次点に切り替えられる', () => {
    const s = infiltrationWorld('war');
    s.factions.b.seat_region = 'r2';
    s.regions.r3 = { ...s.regions.r2, garrison: s.regions.r2.garrison + 50 };
    s.regions.r1.neighbors.push('r3');
    expect(infiltrationIntent(s, 10, 1, 1)!.target_region).toBe('r2');
    s.seat_resistances = [record];
    expect(infiltrationIntent(s, 10, 1, 1, 'r3')!.target_region).toBe('r3');
  });

  it('他家が受けた抵抗では加点を外さず、交戦していないときは減点もしない', () => {
    const s = infiltrationWorld('war');
    s.factions.b.seat_region = 'r2';
    s.factions.c = faction('head_c');
    s.persons.head_c = person('c');
    s.seat_resistances = [{ ...record, actor: 'c' }];
    const base = infiltrationIntent(s, 0)!.priority_score;
    expect(infiltrationIntent(s, 10, 1, 1)!.priority_score).toBe(base + 10);
    s.seat_resistances = [record];
    s.relations[0].kind = 'hostile';
    expect(infiltrationIntent(s, 10, 1, 1)!.priority_score).toBe(infiltrationIntent(s, 0)!.priority_score);
  });
});

describe('交戦相手への浸透加点（INFILTRATION_WAR_BONUS）', () => {
  it('既定は10で、負数・非整数を拒否する', () => {
    expect(new IncidentConfig().INFILTRATION_WAR_BONUS).toBe(10);
    expect(new IncidentConfig({ INFILTRATION_WAR_BONUS: 0 }).INFILTRATION_WAR_BONUS).toBe(0);
    for (const v of [-1, -10, 0.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() => new IncidentConfig({ INFILTRATION_WAR_BONUS: v })).toThrow(IncidentValueError);
    }
  });

  it('交戦状態（war）の領地への浸透評価点にのみ正確に +INFILTRATION_WAR_BONUS を足す', () => {
    const base = infiltrationIntent(infiltrationWorld('war'), 0);
    const boosted = infiltrationIntent(infiltrationWorld('war'), 10);
    expect(base).not.toBeNull();
    expect(boosted).not.toBeNull();
    expect(boosted!.priority_score - base!.priority_score).toBe(10);
  });

  it('交戦加点によって閾値に届く場合、既定0では不発・加点ありで発動する', () => {
    const base = infiltrationIntent(infiltrationWorld('war'), 0);
    expect(base).not.toBeNull();
    const threshold = base!.priority_score + 5;
    expect(infiltrationIntent(infiltrationWorld('war'), 0, threshold)).toBeNull();
    const launched = infiltrationIntent(infiltrationWorld('war'), 10, threshold);
    expect(launched).not.toBeNull();
    expect(launched!.priority_score).toBe(base!.priority_score + 10);
  });

  it.each<[string, Relation['kind'] | null]>([
    ['敵対（hostile）', 'hostile'],
    ['関係なし（null）', null],
  ])('%s では加点されない', (_label, relation) => {
    const base = infiltrationIntent(infiltrationWorld(relation), 0);
    const withBonus = infiltrationIntent(infiltrationWorld(relation), 10);
    expect(base).not.toBeNull();
    expect(withBonus).not.toBeNull();
    expect(withBonus!.priority_score).toBe(base!.priority_score);
  });

  it('無主地域（controller=null）では加点されない', () => {
    const base = infiltrationIntent(infiltrationWorld('war', true), 0);
    const withBonus = infiltrationIntent(infiltrationWorld('war', true), 10);
    expect(base).not.toBeNull();
    expect(withBonus).not.toBeNull();
    expect(withBonus!.priority_score).toBe(base!.priority_score);
  });
});

describe('攻め返してこない交戦相手への加点（INFILTRATION_UNANSWERED_WAR_POINTS、#448）', () => {
  const MONTH = 200;
  /** own: a が最後に攻めた月、answered: b が最後に攻めた月、since: 戦の始まり（いずれも MONTH から何か月前か）。 */
  function score(opts: { points?: number; bonus?: number; own?: number; answered?: number; since?: number;
    kind?: Relation['kind']; edit?: (s: State) => void } = {}): number {
    const s = infiltrationWorld(opts.kind ?? 'war');
    const attacks = [['a', opts.own ?? 1], ['b', opts.answered]] as const;
    s.relations[0].since_month = MONTH - (opts.since ?? 180);
    if (s.relations[0].kind === 'war') {
      s.relations[0].last_attacks = attacks.filter(([, ago]) => ago !== undefined)
        .map(([actor, ago]) => ({ actor, month_index: MONTH - ago! }));
    }
    opts.edit?.(s);
    const engine = new IncidentEngine(s, { config: new IncidentConfig({
      INFILTRATION_THRESHOLD: 1, INFILTRATION_WAR_BONUS: opts.bonus ?? 10, INFILTRATION_UNANSWERED_WAR_POINTS: opts.points ?? 1,
    }) });
    engine.ctx.month_index = MONTH;
    const [intents] = evaluateDecisions(engine.state, engine.config, engine.ctx.rng, 0, MONTH);
    return intents.find((i): i is InfiltrationIntent => i.kind === 'infiltration' && i.actor_id === 'a')!.priority_score;
  }
  const added = (opts: Parameters<typeof score>[0] = {}) => score(opts) - score({ ...opts, points: 0 });

  it('既定は1で、負数・非整数を拒否する', () => {
    expect(new IncidentConfig().INFILTRATION_UNANSWERED_WAR_POINTS).toBe(1);
    for (const v of [-1, 0.5, Number.NaN]) {
      expect(() => new IncidentConfig({ INFILTRATION_UNANSWERED_WAR_POINTS: v })).toThrow(IncidentValueError);
    }
  });

  it.each([[11, 0], [12, 1], [59, 4], [60, 5], [120, 10], [180, 10]])(
    '相手の最後の攻めから%iか月なら%i点。上限は交戦加点と同じ', (answered, points) => {
      expect(added({ answered })).toBe(points);
    });

  it('一度も攻め返されていなければ、戦の始まりから数える', () => {
    expect(added({ since: 36 })).toBe(3);
    expect(added({ since: 36, answered: 100 })).toBe(3);
  });

  it('自分が最近攻めていなければ足さない', () => {
    const window = new IncidentConfig().REASON_WINDOW_MONTHS;
    expect(added({ own: window })).toBe(10);
    expect(added({ own: window + 1 })).toBe(0);
    expect(added({ edit: (s) => { s.relations[0].last_attacks = []; } })).toBe(0);
  });

  it('支配する石高の合計が相手より小さい家には足さない', () => {
    expect(added({ edit: (s) => { s.regions.r2.kokudaka = s.regions.r1.kokudaka; } })).toBe(10);
    expect(added({ edit: (s) => { s.regions.r2.kokudaka = s.regions.r1.kokudaka + 1; } })).toBe(0);
  });

  it('交戦中でなければ、また交戦加点が0なら足さない', () => {
    expect(added({ kind: 'hostile' })).toBe(0);
    expect(added({ bonus: 0 })).toBe(0);
  });

  it('本領の抵抗を覚えている相手には足さない', () => {
    expect(added({ edit: (s) => {
      s.factions.b.seat_region = 'r2';
      s.seat_resistances = [{ actor: 'a', other: 'b', region: 'r2', head: 'head_b' }];
    } })).toBe(0);
  });

  it('攻めた月を家ごとに1件だけ残し、戦が終われば消える。0なら残さない', () => {
    const run = (points: number) => {
      const engine = new IncidentEngine(infiltrationWorld(null), {
        config: new IncidentConfig({ INFILTRATION_UNANSWERED_WAR_POINTS: points }) });
      const { ctx } = engine;
      const at = (month: number, f: () => void) => { ctx.month_index = month; f(); };
      at(START, () => recordWarAttack(ctx, 'a', 'b')); // 交戦中でなければ残さない
      expect(engine.state.relations).toEqual([]);
      at(START + 1, () => setPairRelation(ctx, [], 'a', 'b', 'war'));
      at(START + 2, () => recordWarAttack(ctx, 'a', 'b'));
      at(START + 3, () => recordWarAttack(ctx, 'b', 'a'));
      at(START + 4, () => recordWarAttack(ctx, 'a', 'b'));
      return engine;
    };
    const on = run(1);
    expect(on.state.relations[0]).toEqual({ between: ['a', 'b'], kind: 'war', since_month: START + 1,
      last_attacks: [{ actor: 'b', month_index: START + 3 }, { actor: 'a', month_index: START + 4 }] });
    expect(() => validateInvariants(on.state)).not.toThrow();
    setPairRelation(on.ctx, [], 'a', 'b', 'hostile');
    expect(on.state.relations[0]).not.toHaveProperty('last_attacks');
    expect(run(0).state.relations[0]).toEqual({ between: ['a', 'b'], kind: 'war' });
  });

  it('壊れた記録を拒否する', () => {
    const broken = (kind: Relation['kind'], last_attacks: Relation['last_attacks']) => {
      const s = infiltrationWorld(kind);
      s.relations[0].last_attacks = last_attacks;
      return () => validateInvariants(s);
    };
    const e = (actor: string, month_index: number) => ({ actor, month_index });
    expect(broken('war', [e('a', 1), e('b', 2)])).not.toThrow();
    expect(broken('hostile', [e('a', 1)])).toThrow();
    expect(broken('war', [e('a', 1), e('a', 2)])).toThrow();
    expect(broken('war', [e('c', 1)])).toThrow();
    expect(broken('war', [e('a', 1.5)])).toThrow();
  });

  /** a が b を攻めて退く盤面。 */
  function pressing(): State {
    const s = twoSides({
      r1: { garrison: 3000, mobilizable_troops: 2000, supply_stock: 900 }, r2: { garrison: 800, mobilizable_troops: 0 },
    });
    Object.assign(s.factions.a, { treasury_supply: 5000, maintainable_troops: 9000 });
    return s;
  }
  const config = { INFILTRATION_THRESHOLD: 999 };
  const advance = (engine: IncidentEngine, from: number, to: number) => {
    for (let m = from; m <= to; m++) engine.stepMonth(m);
  };

  it('履歴なしの保存から再開しても、攻めた月と次の月以降が一致する', () => {
    const engine = new IncidentEngine(pressing(), { config: new IncidentConfig(config) });
    advance(engine, START + 1, START + 4);
    expect(engine.state.relations[0].last_attacks).toEqual([{ actor: 'a', month_index: START + 2 }]);
    const resumed = IncidentEngine.fromSnapshot(engine.toSnapshot(false));
    expect(resumed.state.relations).toEqual(engine.state.relations);
    for (const e of [engine, resumed]) advance(e, START + 5, START + 10);
    expect(canonicalStateHash(resumed.state)).toBe(canonicalStateHash(engine.state));
  });

  it('無効で再開すると記録を捨てる', () => {
    const s = infiltrationWorld('war');
    s.relations[0].last_attacks = [{ actor: 'a', month_index: 5 }];
    const off = new IncidentEngine(s, { config: new IncidentConfig({ INFILTRATION_UNANSWERED_WAR_POINTS: 0 }) });
    expect(off.state.relations[0]).not.toHaveProperty('last_attacks');
  });

  it('名前を匿名にしても、100年ずらしても、記録が付いて回る', () => {
    const s = infiltrationWorld('war');
    s.relations[0].last_attacks = [{ actor: 'a', month_index: 40 }, { actor: 'b', month_index: 20 }];
    const anon = anonymizedWorld(s);
    const between = anon.world.relations[0].between;
    expect(anon.world.relations[0].last_attacks!.map((e) => between.indexOf(e.actor))).toEqual([0, 1]);
    expect(between).not.toContain('a');
    const shifted = timeShiftedWorld(s, 100).world;
    expect(shifted.relations[0].last_attacks!.map((e) => e.month_index)).toEqual([1240, 1220]);
    expect(restoreMonths(shifted, 100).relations).toEqual(s.relations);
  });
});
