/** 交戦相手への浸透加点（INFILTRATION_WAR_BONUS、既定OFF）。人工世界のみ。 */
import { describe, expect, it } from 'vitest';
import { IncidentConfig, IncidentEngine, IncidentValueError, type InfiltrationIntent, type Relation, type State } from './index.ts';
import { evaluateDecisions } from './processes.ts';
import { START, twoSides } from '../../test-fixtures/twoSides.ts';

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

function infiltrationIntent(state: State, bonus: number, threshold = 1): InfiltrationIntent | null {
  const engine = new IncidentEngine(state, {
    config: new IncidentConfig({
      INFILTRATION_WAR_BONUS: bonus,
      INFILTRATION_THRESHOLD: threshold,
    }),
  });
  engine.ctx.month_index = START;
  const [intents] = evaluateDecisions(engine.state, engine.config, engine.ctx.rng, 0, START);
  return intents.find((i): i is InfiltrationIntent => i.kind === 'infiltration' && i.actor_id === 'a' && i.target_region === 'r2') ?? null;
}

describe('交戦相手への浸透加点（INFILTRATION_WAR_BONUS）', () => {
  it('既定は0で、負数・非整数を拒否する', () => {
    expect(new IncidentConfig().INFILTRATION_WAR_BONUS).toBe(0);
    expect(new IncidentConfig({ INFILTRATION_WAR_BONUS: 10 }).INFILTRATION_WAR_BONUS).toBe(10);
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
