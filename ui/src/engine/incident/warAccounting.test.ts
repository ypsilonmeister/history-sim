/** 兵の会計（§11-34、Issue #71 戦争コア Step 1）: 臨時招集の返還・脅威床の係数・帰農の削減順。 */
import { describe, expect, it } from 'vitest';
import { IncidentConfig, IncidentEngine, IncidentValueError, type State } from './index.ts';
import * as processes from './processes.ts';
import type { ResourceProbeEvent } from './probes.ts';
import { START, twoSides } from '../../test-fixtures/twoSides.ts';

/** a が r1 から r2（b の本領）へ向けて行軍中。r2 の守備は常備 garrison と招集可能 mobilizable。 */
function marching(attackerTroops: number, r2: { garrison: number; mobilizable_troops: number }): State {
  const state = twoSides({ r1: { garrison: 0 }, r2 });
  state.regions.r2.population = 20000;
  state.campaigns.c1 = {
    attacker: 'a', commander: 'head_a', origin: 'r1', target: 'r2', troops_active: attackerTroops, supply_carried: 500,
    supply_line_ok: true, phase: 'marching', contested: false, objective_outcome: null, launch_month: START,
  };
  state.persons.head_a.active_campaign_id = 'c1';
  return state;
}

function battle(state: State, overrides: Partial<IncidentConfig> = {}, probe?: ResourceProbeEvent[]) {
  const engine = new IncidentEngine(state, { config: new IncidentConfig(overrides) });
  engine.ctx.month_index = START;
  if (probe) engine.ctx.resourceProbe = (event) => { probe.push(event); };
  processes.resolveCampaignsAndBattles(engine.ctx);
  return engine;
}

const r2Of = (engine: IncidentEngine) => engine.state.regions.r2;
const total = (e: IncidentEngine) => r2Of(e).garrison + r2Of(e).mobilizable_troops;

describe('防衛臨時招集の戦闘後返還（§11-34）', () => {
  // 防衛側が勝つ（占領されない）配置: 攻撃側は小勢
  const defended = () => marching(150, { garrison: 301, mobilizable_troops: 401 });

  it('返還 0 では招集兵の生存者全員が守備に残る', () => {
    const engine = battle(defended(), { DEFENDER_LEVY_RETURN_PERCENT: 0 });
    const outcome = engine.chronicle.find((i) => i.kind === 'battle')!.outcome;
    expect(outcome.objective_outcome).not.toBe('occupied');
    const deployed = Math.floor(401 / 2); // 即時招集100%でも招集可能なのは出撃可能兵の半数まで
    expect(r2Of(engine).mobilizable_troops).toBe(401 - deployed);
    expect(r2Of(engine).garrison).toBe(301 + deployed - Number(outcome.defender_losses));
  });

  it.each([50, 100])('返還 %i%%: 返還なしと比べて式どおりに戻り、兵の総数が保存される', (percent) => {
    const probe: ResourceProbeEvent[] = [];
    const base = battle(defended(), { DEFENDER_LEVY_RETURN_PERCENT: 0 });
    const engine = battle(defended(), { DEFENDER_LEVY_RETURN_PERCENT: percent }, probe);
    const ret = probe.find((e) => e.kind === 'levy_return');
    expect(ret).toBeDefined();
    if (ret?.kind !== 'levy_return') return;
    const outcome = engine.chronicle.find((i) => i.kind === 'battle')!.outcome;
    expect(outcome.objective_outcome).not.toBe('occupied');
    const defLosses = Number(outcome.defender_losses);
    // 招集分は出撃可能兵401人のうち200人。損耗は按分し、端数は常備側が負う
    expect(ret.deployed).toBeGreaterThan(0);
    expect(ret.levyLoss).toBe(Math.floor(defLosses * ret.deployed / (301 + ret.deployed)));
    expect(ret.returned).toBe(Math.floor((ret.deployed - ret.levyLoss) * percent / 100));
    expect(ret.returned).toBeGreaterThan(0);
    expect(r2Of(engine).mobilizable_troops).toBe(r2Of(base).mobilizable_troops + ret.returned);
    expect(r2Of(engine).garrison).toBe(r2Of(base).garrison - ret.returned);
    expect(total(engine)).toBe(total(base)); // 保存
    expect(engine.state.regions.r2.population).toBe(base.state.regions.r2.population); // 人口は按分で変わらない
  });

  it('占領された場合は返還しない', () => {
    const probe: ResourceProbeEvent[] = [];
    const state = marching(5000, { garrison: 10, mobilizable_troops: 20 });
    const base = battle(state);
    const engine = battle(state, { DEFENDER_LEVY_RETURN_PERCENT: 100 }, probe);
    expect(engine.chronicle.find((i) => i.kind === 'battle')!.outcome.objective_outcome).toBe('occupied');
    expect(probe.some((e) => e.kind === 'levy_return')).toBe(false);
    expect(engine.state).toStrictEqual(base.state);
  });

  it('同じ月の2戦目の招集は、返還後の出撃可能兵から計算される', () => {
    const twoCampaigns = () => {
      const state = defended();
      state.persons.cmd2 = { ...state.persons.head_a, role: 'retainer', active_campaign_id: 'c2' };
      state.campaigns.c2 = { ...state.campaigns.c1, commander: 'cmd2' };
      return state;
    };
    const secondDeployed = (percent: number) => {
      const probe: ResourceProbeEvent[] = [];
      battle(twoCampaigns(), { DEFENDER_LEVY_RETURN_PERCENT: percent }, probe);
      const rows = probe.filter((e) => e.kind === 'battle_resources');
      expect(rows.map((e) => e.kind === 'battle_resources' && e.campaign)).toStrictEqual(['c1', 'c2']);
      return rows.map((e) => (e.kind === 'battle_resources' ? e.deployed : -1));
    };
    const [firstBase, secondBase] = secondDeployed(0);
    const [firstReturn, secondReturn] = secondDeployed(100);
    expect(firstReturn).toBe(firstBase); // 1戦目は返還の影響を受けない
    expect(secondReturn).toBeGreaterThan(secondBase);
  });

  it('プローブの有無で状態が変わらない（返還が実際に起きるケース）', () => {
    const probe: ResourceProbeEvent[] = [];
    const withProbe = battle(defended(), { DEFENDER_LEVY_RETURN_PERCENT: 100 }, probe);
    const without = battle(defended(), { DEFENDER_LEVY_RETURN_PERCENT: 100 });
    expect(probe.some((e) => e.kind === 'levy_return' && e.returned > 0)).toBe(true);
    expect(withProbe.state).toStrictEqual(without.state);
    expect(withProbe.rngCounters).toStrictEqual(without.rngCounters);
  });
});

describe('脅威床の係数（§11-34）', () => {
  const floors = (percent: number | undefined) => {
    const probe: ResourceProbeEvent[] = [];
    const engine = new IncidentEngine(twoSides({ r2: { mobilizable_troops: 800 } }),
      { config: new IncidentConfig(percent === undefined ? {} : { RESERVE_THREAT_FLOOR_PERCENT: percent }) });
    engine.ctx.resourceProbe = (e) => { probe.push(e); };
    processes.mobilizeReserves(engine.ctx);
    return probe.find((e) => e.kind === 'reserve_release' && e.rid === 'r1');
  };

  it('100 は現行の下限（800 × 75% = 600）と一致する', () => {
    expect(floors(undefined)).toMatchObject({ threatFloor: 600, floor: 600 });
    expect(floors(100)).toMatchObject({ threatFloor: 600, floor: 600 });
  });
  it('0 は人口由来の下限だけになる', () => {
    expect(floors(0)).toMatchObject({ threatFloor: 0, floor: 200, populationFloor: 200 });
  });
  it('中間値は整数式どおり: floor(floor(800 × 75 / 100) × p / 100)', () => {
    expect(floors(50)).toMatchObject({ threatFloor: 300, floor: 300 });
    expect(floors(33)).toMatchObject({ threatFloor: 198, floor: 200 });
  });
  it('別の相手と交戦中でも、隣の自領の兵は脅威に数えない（§11-96）', () => {
    // r2 を a の領地にし、a と b は交戦のまま。r1 の隣は自領だけになる
    const probe: ResourceProbeEvent[] = [];
    const engine = new IncidentEngine(twoSides({ r2: { controller: 'a', mobilizable_troops: 800 } }));
    engine.ctx.resourceProbe = (e) => { probe.push(e); };
    processes.mobilizeReserves(engine.ctx);
    expect(probe.find((e) => e.kind === 'reserve_release' && e.rid === 'r1')).toMatchObject({ threatFloor: 0 });
  });
});

describe('帰農の削減順（§11-34）', () => {
  /** r1: 守備隊 700・出撃可能兵 100。隣接の敵 r2 の出撃可能兵 400 → 脅威床 300。維持上限は人口で決まる。 */
  const crowded = (extra: Partial<IncidentConfig> = {}) => {
    const state = twoSides({ r1: { garrison: 700, mobilizable_troops: 100, population: 7000 }, r2: { mobilizable_troops: 400 } });
    const probe: ResourceProbeEvent[] = [];
    const engine = new IncidentEngine(state, { config: new IncidentConfig(extra) });
    engine.ctx.month_index = START;
    engine.ctx.resourceProbe = (e) => { probe.push(e); };
    processes.advanceEconomyAndSupply(engine.ctx);
    return { engine, probe };
  };

  it('0 は従来どおり出撃可能兵から先に減る', () => {
    const { engine, probe } = crowded();
    const d = probe.find((e) => e.kind === 'disbanded' && e.rid === 'r1');
    expect(d).toMatchObject({ mobile: 25, garrison: 0, garrisonSurplus: 0 });
    expect(engine.state.regions.r1.mobilizable_troops).toBe(75);
  });

  it('1 は下限を超える守備隊から先に減り、出撃可能兵は残る', () => {
    const { engine, probe } = crowded({ DISBAND_GARRISON_SURPLUS_FIRST: 1 });
    const d = probe.find((e) => e.kind === 'disbanded' && e.rid === 'r1');
    expect(d).toMatchObject({ mobile: 0, garrison: 25, garrisonSurplus: 25, garrisonBelowFloor: 0 });
    expect(engine.state.regions.r1.mobilizable_troops).toBe(100);
    expect(engine.state.regions.r1.garrison).toBe(675);
  });

  it('下限を超える守備隊が無ければ従来と同じ順になる', () => {
    const state = twoSides({ r1: { garrison: 300, mobilizable_troops: 500, population: 7000 }, r2: { mobilizable_troops: 400 } });
    const run = (flag: number) => {
      const engine = new IncidentEngine(state, { config: new IncidentConfig({ DISBAND_GARRISON_SURPLUS_FIRST: flag }) });
      engine.ctx.month_index = START;
      processes.advanceEconomyAndSupply(engine.ctx);
      return engine.state.regions.r1;
    };
    expect(run(1)).toStrictEqual(run(0));
  });

  it('地域への配分は従来と同一（総数だけが、地域の中の内訳だけが変わる）', () => {
    const a = crowded();
    const b = crowded({ DISBAND_GARRISON_SURPLUS_FIRST: 1 });
    const sum = (e: IncidentEngine) => e.state.regions.r1.garrison + e.state.regions.r1.mobilizable_troops;
    expect(sum(b.engine)).toBe(sum(a.engine));
  });
});

describe('設定の検証と決定性（§11-34）', () => {
  it.each([
    { DEFENDER_LEVY_RETURN_PERCENT: -1 }, { DEFENDER_LEVY_RETURN_PERCENT: 101 }, { DEFENDER_LEVY_RETURN_PERCENT: 1.5 },
    { RESERVE_THREAT_FLOOR_PERCENT: -1 }, { RESERVE_THREAT_FLOOR_PERCENT: 101 },
    { DISBAND_GARRISON_SURPLUS_FIRST: 2 }, { DISBAND_GARRISON_SURPLUS_FIRST: -1 },
  ])('範囲外 %j は例外', (bad) => {
    expect(() => new IncidentConfig(bad)).toThrow(IncidentValueError);
  });
  it('未知のキーは例外', () => {
    expect(() => new IncidentConfig({ DEFENDER_LEVY_RETURN_PERCENTT: 1 } as never)).toThrow(IncidentValueError);
  });
  it('同じ設定・同じシードで状態・年代記・乱数カウンターが一致する', () => {
    const cfg = { DEFENDER_LEVY_RETURN_PERCENT: 50, RESERVE_THREAT_FLOOR_PERCENT: 50, DISBAND_GARRISON_SURPLUS_FIRST: 1 };
    const run = () => {
      const engine = new IncidentEngine(twoSides({ r2: { mobilizable_troops: 800 } }),
        { worldSeed: 3, amplitude: 20, config: new IncidentConfig(cfg) });
      for (let m = START; m < START + 12; m++) engine.stepMonth(m);
      return engine;
    };
    const x = run(); const y = run();
    expect(y.state).toStrictEqual(x.state);
    expect(y.chronicle).toStrictEqual(x.chronicle);
    expect(y.rngCounters).toStrictEqual(x.rngCounters);
  });
});
