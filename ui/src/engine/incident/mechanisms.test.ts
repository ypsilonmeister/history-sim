/** 人工世界で、機構ごとの成立例と「条件を1つ外すと起きない例」を調べる（固有名・史実の年は使わない）。 */
import { describe, expect, it } from 'vitest';
import { IncidentConfig, IncidentEngine, type Region, type State } from './index';
import * as processes from './processes';

const region = (controller: string, neighbors: string[], extra: Partial<Region> = {}): Region => ({
  controller, occupier: null, occupying_campaign_id: null, occupation_months: 0, neighbors, terrain: 'plain',
  population: 4000, kokudaka: 1000, devastation: 0, garrison: 200, mobilizable_troops: 0, supply_stock: 50, ...extra,
});

const faction = (head: string) => ({
  exists: true, status: 'active', head, heir_status: 'none', treasury_supply: 100, maintainable_troops: 0, exhaustion: 0,
});

const person = (fid: string) => ({
  alive: true, faction: fid, role: 'head', active_campaign_id: null,
  stats: { ambition: 50, leadership: 50, valor: 50, intellect: 50, politics: 50, loyalty: 80 },
});

function twoSides(overrides: Record<string, Partial<Region>> = {}): State {
  return {
    period: { start: [1, 1], end: [3, 12] },
    factions: { a: faction('head_a'), b: faction('head_b') },
    persons: { head_a: person('a'), head_b: person('b') },
    regions: {
      r1: region('a', ['r2'], { garrison: 600, ...overrides.r1 }),
      r2: region('b', ['r1'], overrides.r2),
    },
    relations: [{ between: ['a', 'b'], kind: 'war' }],
    campaigns: {},
  };
}

const START = 12; // 1年1月

describe('動員と復興', () => {
  const mobilize = (state: State) => {
    const engine = new IncidentEngine(state);
    processes.mobilizeReserves(engine.ctx);
    return engine.state.regions;
  };

  it('下限を超える守備隊を、月の上限まで出撃可能兵に移す', () => {
    const regions = mobilize(twoSides());
    expect([regions.r1.garrison, regions.r1.mobilizable_troops]).toStrictEqual([500, 100]);
    // 下限（人口上限 400 の半分）以下は移さない
    expect([regions.r2.garrison, regions.r2.mobilizable_troops]).toStrictEqual([200, 0]);
  });

  it('隣接する敵の投入可能兵が守備隊以上なら移さない。敵でなければ下限は人口上限の半分', () => {
    const threatened = twoSides({ r2: { mobilizable_troops: 800 } });
    expect(mobilize(threatened).r1.garrison).toBe(600);
    expect(mobilize({ ...threatened, relations: [] }).r1.garrison).toBe(500);
  });

  it('地域の並び順を変えても同じ（隣接地域は移す前の値を読む）', () => {
    const state = twoSides({ r1: { mobilizable_troops: 300 }, r2: { garrison: 400, mobilizable_troops: 300 } });
    const reversed = { ...state, regions: Object.fromEntries(Object.entries(state.regions).reverse()) };
    expect(mobilize(reversed)).toStrictEqual(mobilize(state));
    expect([mobilize(state).r1.garrison, mobilize(state).r2.garrison]).toStrictEqual([500, 300]);
  });

  it('作戦の目標地域は戦禍が回復しない', () => {
    const state = twoSides({ r1: { devastation: 20 }, r2: { devastation: 20 } });
    state.campaigns.c1 = {
      attacker: 'a', commander: 'head_a', origin: 'r1', target: 'r2', troops_active: 300, supply_carried: 100,
      supply_line_ok: true, phase: 'marching', contested: false, objective_outcome: null, launch_month: START,
    };
    state.persons.head_a = { ...person('a'), active_campaign_id: 'c1' };
    const engine = new IncidentEngine(state, { config: new IncidentConfig() });
    engine.ctx.month_index = START;
    processes.advanceEconomyAndSupply(engine.ctx);
    expect([engine.state.regions.r1.devastation, engine.state.regions.r2.devastation]).toStrictEqual([19, 20]);
  });
});
