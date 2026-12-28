/** 敗戦時の非参戦家臣の忠誠低下軽減と、人物調略の門（既定OFF）。人工世界のみ。 */
import { describe, expect, it } from 'vitest';
import { IncidentConfig, IncidentEngine, IncidentValueError, type ConfigValues, type State } from './index.ts';
import { applyBattleLoyalty } from './loyalty.ts';
import { evaluateDecisions } from './processes.ts';
import { resolveIntrigues } from './repertoire.ts';
import { START, twoSides } from '../../test-fixtures/twoSides.ts';

function withRetainers(): State {
  const s = twoSides();
  const base = structuredClone(s.persons.head_a);
  s.persons.cmdr_a = {
    ...base, name: 'cmdr_a', faction: 'a', role: 'retainer', active_campaign_id: null,
    stats: { leadership: 60, valor: 60, intellect: 60, politics: 60, loyalty: 70, ambition: 40 },
  };
  s.persons.stay_a = {
    ...base, name: 'stay_a', faction: 'a', role: 'retainer', active_campaign_id: null,
    stats: { leadership: 50, valor: 50, intellect: 50, politics: 50, loyalty: 70, ambition: 30 },
  };
  s.persons.target_b = {
    ...base, name: 'target_b', faction: 'b', role: 'retainer', active_campaign_id: null,
    stats: { leadership: 40, valor: 40, intellect: 20, politics: 40, loyalty: 50, ambition: 50 },
  };
  return s;
}

describe('敗戦時の非参戦家臣の忠誠低下軽減', () => {
  it('既定は50で、不正な値を拒否する', () => {
    expect(new IncidentConfig().LOYALTY_DEFEAT_BYSTANDER_RELIEF_PERCENT).toBe(50);
    for (const v of [-1, 101, 0.5]) {
      expect(() => new IncidentConfig({ LOYALTY_DEFEAT_BYSTANDER_RELIEF_PERCENT: v })).toThrow(IncidentValueError);
    }
  });

  it.each([
    [0, 67, 67],
    [50, 67, 69],
    [100, 67, 70],
  ])('軽減%i%%では指揮官=%i・非参戦=%i（LOYALTY_DEFEAT_LOSS=3）', (relief, expectedCmdr, expectedStay) => {
    const engine = new IncidentEngine(withRetainers(), {
      config: new IncidentConfig({ LOYALTY_DEFEAT_BYSTANDER_RELIEF_PERCENT: relief }),
    });
    engine.ctx.month_index = START;
    applyBattleLoyalty(engine.ctx, [], 'a', ['cmdr_a', 'stay_a'], false, 'b-1', 'cmdr_a');
    expect(engine.state.persons.cmdr_a.stats.loyalty).toBe(expectedCmdr);
    expect(engine.state.persons.stay_a.stats.loyalty).toBe(expectedStay);
  });

  it('勝利側には影響しない', () => {
    const engine = new IncidentEngine(withRetainers(), {
      config: new IncidentConfig({ LOYALTY_DEFEAT_BYSTANDER_RELIEF_PERCENT: 100 }),
    });
    engine.ctx.month_index = START;
    applyBattleLoyalty(engine.ctx, [], 'a', ['cmdr_a', 'stay_a'], true, 'b-1', 'cmdr_a');
    expect(engine.state.persons.cmdr_a.stats.loyalty).toBe(72);
    expect(engine.state.persons.stay_a.stats.loyalty).toBe(72);
  });
});

describe('人物調略の門（INTRIGUE_PERSON_GATE）', () => {
  it('既定は2で、不正な値を拒否する', () => {
    expect(new IncidentConfig().INTRIGUE_PERSON_GATE).toBe(2);
    for (const v of [-1, 5, 1.5]) {
      expect(() => new IncidentConfig({ INTRIGUE_PERSON_GATE: v })).toThrow(IncidentValueError);
    }
  });

  function setup(adjacent: boolean, enemy: boolean): State {
    const s = withRetainers();
    if (!adjacent) {
      s.regions.r1.neighbors = [];
      s.regions.r2.neighbors = [];
    }
    s.relations = enemy ? [{ between: ['a', 'b'], kind: 'hostile' }] : [];
    s.persons.head_a.stats.intellect = 95;
    s.persons.head_b.stats.intellect = 20;
    s.factions.a.treasury_supply = 500;
    s.factions.a.exhaustion = 0;
    return s;
  }

  function intrigueTargets(gate: number, adjacent: boolean, enemy: boolean): string[] {
    const cfg: Partial<ConfigValues> = { INTRIGUE_PERSON_GATE: gate };
    const engine = new IncidentEngine(setup(adjacent, enemy), { config: new IncidentConfig(cfg) });
    engine.ctx.month_index = START;
    const [intents] = evaluateDecisions(engine.state, engine.config, engine.ctx.rng, 0, START);
    return intents
      .filter((d) => d.kind === 'intrigue' && d.actor_id === 'a' && d.target_kind === 'person')
      .map((d) => (d.kind === 'intrigue' ? d.target_id : ''));
  }

  it.each([
    [0, false, false, true],
    [1, false, true, false],
    [1, true, false, true],
    [2, true, false, false],
    [2, false, true, true],
    [3, false, false, false],
    [3, true, false, true],
    [3, false, true, true],
    [4, true, false, false],
    [4, false, true, false],
    [4, true, true, true],
  ])('gate=%i adj=%s enemy=%s -> allowed=%s', (gate, adj, enemy, allowed) => {
    const targets = intrigueTargets(gate, adj, enemy);
    expect(targets.includes('target_b')).toBe(allowed);
  });

  it('解決時にも門が効き、条件外なら実行を拒否する', () => {
    const engine = new IncidentEngine(setup(false, false), {
      config: new IncidentConfig({ INTRIGUE_PERSON_GATE: 2 }),
    });
    engine.ctx.month_index = START;
    resolveIntrigues(engine.ctx, [{
      kind: 'intrigue', actor_id: 'a', deciding_head_id: 'head_a', target_kind: 'person', target_id: 'target_b', priority_score: 100,
    }]);
    expect(engine.chronicle.some((e) => e.kind === 'intrigue_succeeded')).toBe(false);
    expect(engine.chronicle.some((e) => e.kind === 'intrigue_failed')).toBe(false);
  });
});
