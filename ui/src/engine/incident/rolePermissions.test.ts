/** role === 'wife' を指揮官（代将・守将）および浸透工作員から除外する（Issue #384）。 */
import { describe, expect, it } from 'vitest';
import { IncidentConfig, IncidentEngine, validateInvariants } from './index.ts';
import { freeCommanders, NON_AGENT_ROLES, NON_COMMANDER_ROLES } from './state.ts';
import { person, START, twoSides } from '../../test-fixtures/twoSides.ts';

describe('role=wife の非戦闘・非工作員制約（#384）', () => {
  it('NON_COMMANDER_ROLES と NON_AGENT_ROLES に wife が含まれる', () => {
    expect(NON_COMMANDER_ROLES).toContain('wife');
    expect(NON_AGENT_ROLES).toContain('wife');
  });

  it('freeCommanders は高能力であっても role=wife を返さない', () => {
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
    const cmds = freeCommanders(state, 'a');
    expect(cmds).not.toContain('wife_a');
    expect(cmds).toContain('retainer_a');
  });

  it('高知略の role=wife しか空きがなくても浸透工作員に選ばれない', () => {
    const state = twoSides();
    state.factions.a.treasury_supply = 500;
    state.persons.wife_a = {
      ...person('a'),
      role: 'wife',
      stats: { leadership: 95, valor: 95, intellect: 95, politics: 95, ambition: 50, loyalty: 90 },
    };
    const engine = new IncidentEngine(state, {
      config: new IncidentConfig({ INFILTRATION_THRESHOLD: 1 }),
    });
    engine.stepMonth(START);
    validateInvariants(engine.state);
    const wifeAgent = engine.chronicle.some(
      (i) => i.kind === 'infiltration_started' && i.roles?.agent === 'wife_a',
    );
    expect(wifeAgent).toBe(false);
  });
});
