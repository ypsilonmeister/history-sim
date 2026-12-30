/** NON_COMBATANT_WIFE_ENABLED=1 で role === 'wife' を指揮官（代将・守将）および浸透工作員から除外する（Issue #384）。 */
import { describe, expect, it } from 'vitest';
import { IncidentConfig, IncidentEngine, IncidentValueError, validateInvariants } from './index.ts';
import { freeCommanders, isNonAgentRole } from './state.ts';
import { person, START, twoSides } from '../../test-fixtures/twoSides.ts';

describe('role=wife の非戦闘・非工作員制約（#384）', () => {
  it('既定は 0（無効）で、0/1 以外は拒否する', () => {
    expect(new IncidentConfig().NON_COMBATANT_WIFE_ENABLED).toBe(0);
    expect(() => new IncidentConfig({ NON_COMBATANT_WIFE_ENABLED: 2 })).toThrow(IncidentValueError);
    expect(() => new IncidentConfig({ NON_COMBATANT_WIFE_ENABLED: -1 })).toThrow(IncidentValueError);
  });

  it('excludeWife=true のとき freeCommanders と isNonAgentRole は高能力の role=wife を除外する', () => {
    const state = twoSides();
    state.persons.wife_a = {
      ...person('a'),
      role: 'wife',
      stats: { leadership: 99, valor: 99, intellect: 99, politics: 99, ambition: 50, loyalty: 90 },
    };
    state.persons.retainer_a = {
      ...person('a'),
      role: 'retainer',
      stats: { leadership: 40, valor: 40, intellect: 40, politics: 40, ambition: 30, loyalty: 80 },
    };
    expect(freeCommanders(state, 'a', false)).toContain('wife_a');
    expect(freeCommanders(state, 'a', true)).not.toContain('wife_a');
    expect(freeCommanders(state, 'a', true)).toContain('retainer_a');
    expect(isNonAgentRole('wife', false)).toBe(false);
    expect(isNonAgentRole('wife', true)).toBe(true);
  });

  it('NON_COMBATANT_WIFE_ENABLED=1 では高知略の role=wife しか空きがなくても浸透工作員に選ばれない', () => {
    const state = twoSides();
    state.factions.a.treasury_supply = 500;
    state.persons.wife_a = {
      ...person('a'),
      role: 'wife',
      stats: { leadership: 95, valor: 95, intellect: 95, politics: 95, ambition: 50, loyalty: 90 },
    };
    const engine = new IncidentEngine(state, {
      config: new IncidentConfig({ INFILTRATION_THRESHOLD: 1, NON_COMBATANT_WIFE_ENABLED: 1 }),
    });
    engine.stepMonth(START);
    validateInvariants(engine.state);
    const wifeAgent = engine.chronicle.some(
      (i) => i.kind === 'infiltration_started' && i.roles?.agent === 'wife_a',
    );
    expect(wifeAgent).toBe(false);
  });
});
