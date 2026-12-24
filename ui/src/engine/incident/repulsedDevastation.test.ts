/** 撃退された攻撃の荒廃の軽減（Issue #105、DESIGN_11 §11-83）。人工世界のみ。 */
import { describe, expect, it } from 'vitest';
import { IncidentConfig, IncidentEngine, IncidentValueError, type ConfigValues, type State } from './index.ts';
import { battleDevastation, resolveCampaignsAndBattles } from './processes.ts';
import { START, twoSides } from '../../test-fixtures/twoSides.ts';

const relief = (percent: number): Partial<ConfigValues> => ({ REPULSED_DEVASTATION_RELIEF_PERCENT: percent });
const OUTCOMES = ['defender_victory', 'stalemate', 'attacker_victory'];
const increments = (percent: number) => OUTCOMES.map((o) => battleDevastation(new IncidentConfig(relief(percent)), o));

/** a が r1 から r2 へ行軍中。守備300人に対する攻撃側の兵数で勝敗が決まる。 */
function marching(attackerTroops: number, devastation = 0): State {
  const state = twoSides({ r1: { garrison: 0 }, r2: { garrison: 300, devastation } });
  state.campaigns.c1 = {
    attacker: 'a', commander: 'head_a', origin: 'r1', target: 'r2', troops_active: attackerTroops, supply_carried: 500,
    supply_line_ok: true, phase: 'marching', contested: false, objective_outcome: null, launch_month: START,
  };
  state.persons.head_a.active_campaign_id = 'c1';
  return state;
}

/** 占領軍 c2（c）が守る r2 を、a が攻める。 */
function againstOccupier(): State {
  const state = marching(150);
  state.factions.c = { ...state.factions.a, head: 'head_c' };
  state.persons.head_c = { ...structuredClone(state.persons.head_a), faction: 'c', active_campaign_id: 'c2' };
  state.relations.push({ between: ['a', 'c'], kind: 'war' });
  Object.assign(state.regions.r2, { occupier: 'c', occupying_campaign_id: 'c2', occupation_months: 1 });
  state.campaigns.c2 = {
    attacker: 'c', commander: 'head_c', origin: 'r2', target: 'r2', troops_active: 600, supply_carried: 500,
    supply_line_ok: true, phase: 'occupying', contested: false, objective_outcome: null, launch_month: START - 1,
  };
  return state;
}

function fight(state: State, percent: number) {
  const engine = new IncidentEngine(state, { config: new IncidentConfig(relief(percent)) });
  engine.ctx.month_index = START;
  resolveCampaignsAndBattles(engine.ctx);
  const battle = engine.chronicle.find((i) => i.kind === 'battle' && i.campaign_id === 'c1')!;
  const devastation = battle.state_diffs.find((d) => d.path === 'regions.r2.devastation')!;
  return { engine, battle, devastation };
}

describe('撃退された攻撃の荒廃', () => {
  it('既定は0で、どの勝敗でも増分は10のまま', () => {
    expect(new IncidentConfig().REPULSED_DEVASTATION_RELIEF_PERCENT).toBe(0);
    expect(increments(0)).toStrictEqual([10, 10, 10]);
  });

  it('軽減は守備側の勝利だけに効く', () => {
    expect(increments(50)).toStrictEqual([5, 10, 10]);
  });

  it.each([[25, 7], [75, 2], [100, 0]])('軽減%i%%の増分は%i（切り捨て）', (percent, expected) => {
    expect(increments(percent)[0]).toBe(expected);
  });

  it.each([
    [150, 'defender_victory', 5], [3000, 'attacker_victory', 10],
  ])('合戦（攻撃%i人、%s）の増分は%i で、ほかの結果は変わらない', (troops, outcome, increment) => {
    const base = fight(marching(troops), 0);
    const eased = fight(marching(troops), 50);
    expect(base.battle.outcome.battle_outcome).toBe(outcome);
    expect(eased.devastation.after).toBe(increment);
    expect(eased.battle.outcome).toStrictEqual(base.battle.outcome);
    // 損耗・人口・疲弊を含め、荒廃の差分だけが違う
    const others = (r: typeof base) => r.battle.state_diffs.filter((d) => d !== r.devastation);
    expect(others(eased)).toStrictEqual(others(base));
    const state = structuredClone(eased.engine.state);
    state.regions.r2.devastation = base.engine.state.regions.r2.devastation;
    expect(state).toStrictEqual(base.engine.state);
  });

  it('占領軍が守って勝った場合にも効く', () => {
    const { battle, devastation } = fight(againstOccupier(), 50);
    expect(battle.roles.defender).toBe('c');
    expect(battle.outcome.battle_outcome).toBe('defender_victory');
    expect(devastation.after).toBe(5);
  });

  it('荒廃は100を超えない', () => {
    expect(fight(marching(150, 98), 50).devastation.after).toBe(100);
  });

  it('不正な値を拒否する', () => {
    for (const percent of [-1, 101, 0.5]) {
      expect(() => new IncidentConfig(relief(percent))).toThrow(IncidentValueError);
    }
  });
});
