/** LORD_COMMAND_CAP_PERCENT で合戦の指揮掌握上限を勢力決断者（当主・実権者）の統率で頭打ちにする（Issue #313）。 */
import { describe, expect, it } from 'vitest';
import { IncidentConfig, IncidentEngine, IncidentValueError, validateInvariants } from './index.ts';
import { battlePowers } from './processes.ts';
import { person, START, twoSides } from '../../test-fixtures/twoSides.ts';

function makeScenario(lordBStats: { leadership: number; valor: number; intellect: number } | null) {
  const state = twoSides({
    r1: { garrison: 1000, mobilizable_troops: 1200, supply_stock: 500 },
    r2: { garrison: 800, mobilizable_troops: 0, supply_stock: 500 },
  });
  state.persons.head_a.stats = { ambition: 95, leadership: 45, valor: 40, intellect: 50, politics: 50, loyalty: 80 };
  state.persons.head_a.active_campaign_id = 'c1';
  if (lordBStats === null) {
    state.factions.b.head = null;
    delete state.persons.head_b;
  } else {
    state.persons.head_b.stats = { ambition: 50, politics: 50, loyalty: 80, ...lordBStats };
  }
  state.persons.retainer_b = {
    ...person('b'),
    role: 'retainer',
    stats: { ambition: 40, leadership: 80, valor: 80, intellect: 60, politics: 50, loyalty: 90 },
  };
  state.campaigns.c1 = {
    attacker: 'a', origin: 'r1', target: 'r2', commander: 'head_a',
    troops_active: 1000, supply_carried: 300, supply_line_ok: true,
    phase: 'marching', launch_month: START - 1, contested: false,
    objective_outcome: null, last_incident_id: 'init',
  };
  return state;
}

describe('当主統率による組織掌握上限（#313 / LORD_COMMAND_CAP_PERCENT）', () => {
  it('既定は 200 で、負数や非整数は拒否する', () => {
    expect(new IncidentConfig().LORD_COMMAND_CAP_PERCENT).toBe(200);
    expect(() => new IncidentConfig({ LORD_COMMAND_CAP_PERCENT: -1 })).toThrow(IncidentValueError);
    expect(() => new IncidentConfig({ LORD_COMMAND_CAP_PERCENT: 1.5 })).toThrow(IncidentValueError);
  });

  it('battlePowers は defLimitLeadership / atkLimitLeadership が指揮官統率を下回るときだけ掌握上限を絞る', () => {
    const cfg = new IncidentConfig();
    const atkStats = { leadership: 40, valor: 30, intellect: 50, politics: 50, ambition: 90, loyalty: 70 };
    const defStats = { leadership: 76, valor: 81, intellect: 54, politics: 55, ambition: 55, loyalty: 71 };

    const uncapped = battlePowers(cfg, {
      atkTroops: 1185, atkStats, atkHasSupply: true,
      defTroops: 800, defStats, defHasSupply: true, defense: 0,
    });
    const highCap = battlePowers(cfg, {
      atkTroops: 1185, atkStats, atkHasSupply: true,
      defTroops: 800, defStats, defHasSupply: true, defense: 0,
      defLimitLeadership: 60, // 60 * 24 = 1440 >= 800 なので無影響
    });
    const weakLordCap = battlePowers(cfg, {
      atkTroops: 1185, atkStats, atkHasSupply: true,
      defTroops: 800, defStats, defHasSupply: true, defense: 0,
      defLimitLeadership: 2, // 2 * 24 = 48 << 800 なので大幅低下
    });

    expect(highCap.defEff).toBe(uncapped.defEff);
    expect(uncapped.defEff).toBeGreaterThan(uncapped.atkPower);
    expect(weakLordCap.defEff).toBeLessThan(uncapped.atkPower);
  });

  it('極端に弱い当主（統率1）と強い守将の組では、CAP=200 で防衛側が大軍を掌握できず攻撃側が勝つ', () => {
    const offEngine = new IncidentEngine(makeScenario({ leadership: 1, valor: 1, intellect: 1 }), {
      config: new IncidentConfig({ LORD_COMMAND_CAP_PERCENT: 0 }),
    });
    offEngine.stepMonth(START);
    validateInvariants(offEngine.state);
    const offBattle = offEngine.chronicle.find((i) => i.kind === 'battle');
    expect(offBattle?.roles?.defender_commander).toBe('retainer_b');
    expect(offBattle?.outcome?.battle_outcome).toBe('defender_victory');

    const onEngine = new IncidentEngine(makeScenario({ leadership: 1, valor: 1, intellect: 1 }), {
      config: new IncidentConfig({ LORD_COMMAND_CAP_PERCENT: 200 }),
    });
    onEngine.stepMonth(START);
    validateInvariants(onEngine.state);
    const onBattle = onEngine.chronicle.find((i) => i.kind === 'battle');
    expect(onBattle?.roles?.defender_commander).toBe('retainer_b');
    expect(onBattle?.outcome?.battle_outcome).toBe('attacker_victory');
  });

  it('通常の当主（統率30）と強い守将の組では、800兵の防衛は CAP=200 で無影響', () => {
    const offEngine = new IncidentEngine(makeScenario({ leadership: 30, valor: 30, intellect: 40 }), {
      config: new IncidentConfig({ LORD_COMMAND_CAP_PERCENT: 0 }),
    });
    offEngine.stepMonth(START);
    const onEngine = new IncidentEngine(makeScenario({ leadership: 30, valor: 30, intellect: 40 }), {
      config: new IncidentConfig({ LORD_COMMAND_CAP_PERCENT: 200 }),
    });
    onEngine.stepMonth(START);
    const offBattle = offEngine.chronicle.find((i) => i.kind === 'battle');
    const onBattle = onEngine.chronicle.find((i) => i.kind === 'battle');
    expect(onBattle?.outcome).toEqual(offBattle?.outcome);
  });

  it('当主不在（headless）の勢力では頭打ちが誤発火しない', () => {
    const offEngine = new IncidentEngine(makeScenario(null), {
      config: new IncidentConfig({ LORD_COMMAND_CAP_PERCENT: 0 }),
    });
    offEngine.stepMonth(START);
    const onEngine = new IncidentEngine(makeScenario(null), {
      config: new IncidentConfig({ LORD_COMMAND_CAP_PERCENT: 200 }),
    });
    onEngine.stepMonth(START);
    const offBattle = offEngine.chronicle.find((i) => i.kind === 'battle');
    const onBattle = onEngine.chronicle.find((i) => i.kind === 'battle');
    expect(onBattle?.outcome).toEqual(offBattle?.outcome);
  });
});
