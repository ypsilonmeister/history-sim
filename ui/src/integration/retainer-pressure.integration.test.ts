import { describe, expect, it } from 'vitest';
import { toIndex } from '../engine/integration/runner.ts';
import { invasionDecisionMaker } from '../engine/incident/state.ts';
import { runWithNaming } from './realRuns.ts';
import { person, twoSides } from '../test-fixtures/twoSides.ts';

describe('家臣団の外圧による継承の月末状態（Issue #103）', () => {
  it.each(['authority_transfer', 'next_heir', 'restoration'])('%s', (mode) => {
    const world = twoSides();
    const start = toIndex(world.period.start);
    world.relations = [];
    world.factions.a.heirs = ['heir'];
    world.persons.heir = { ...person('a'), role: 'retainer' };
    if (mode === 'next_heir') {
      world.factions.a.heirs.push('backup');
      world.persons.backup = { ...person('a'), role: 'retainer' };
    }
    for (const id of ['one', 'two']) {
      world.persons[id] = {
        ...person('a'), role: 'retainer',
        retainer_pressure_profile: {
          faction: 'a', independent_authority: true, support: { head: 'head_a', successor: 'heir' },
        },
      };
    }
    const run = runWithNaming(world, {
      enableNaming: false,
      end: start + 3,
      interventions: [{
        kind: 'kill_person', month_index: start + 2, person_id: mode === 'authority_transfer' ? 'head_a' : 'heir',
      }],
    });
    expect(run.abortedOnInvariantViolation).toBeFalsy();
    expect(run.timeline.getStateAtMonth(start).factions.a.retainer_pressure_progress)
      .toMatchObject({ months: 1, last_month: start });
    const changes = run.chronicle.filter((i) => i.kind === 'abdication');
    expect(changes).toHaveLength(1);
    expect(changes[0]).toMatchObject({ month_index: start + 1, outcome: { trigger: 'retainer_pressure' } });
    const transferred = run.timeline.getStateAtMonth(start + 1);
    expect(transferred.factions.a).toMatchObject({ head: 'heir', de_facto_leader: 'head_a', retainer_pressure_progress: null });
    expect(transferred.persons.head_a).toMatchObject({ alive: true, faction: 'a' });
    expect(invasionDecisionMaker(transferred, 'a')).toBe('head_a');

    const afterDeath = run.timeline.getStateAtMonth(start + 2);
    const [head, authority] = mode === 'authority_transfer' ? ['heir', 'heir']
      : mode === 'next_heir' ? ['backup', 'head_a'] : ['head_a', 'head_a'];
    expect(afterDeath.factions.a.head).toBe(head);
    expect(invasionDecisionMaker(afterDeath, 'a')).toBe(authority);
  });
});
