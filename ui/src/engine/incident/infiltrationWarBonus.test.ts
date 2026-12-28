/** 交戦相手への浸透加点（INFILTRATION_WAR_BONUS、既定OFF）。人工世界のみ。 */
import { describe, expect, it } from 'vitest';
import { IncidentConfig, IncidentEngine, IncidentValueError, type InfiltrationIntent, type Relation, type State } from './index.ts';
import { evaluateDecisions } from './processes.ts';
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
