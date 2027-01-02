import { describe, expect, it } from 'vitest';
import { IncidentConfig, IncidentEngine, validateInvariants, type Region, type State } from './index.ts';
import { scaleForRegion } from './processes.ts';

const region = (overrides: Partial<Region> = {}): Region => ({
  controller: 'fac_a',
  occupier: null,
  occupying_campaign_id: null,
  occupation_months: 0,
  neighbors: [],
  terrain: 'plain',
  population: 10000,
  kokudaka: 3000,
  devastation: 0,
  garrison: 500,
  mobilizable_troops: 200,
  supply_stock: 200,
  ...overrides,
});

function makeSmallSeatWar(sharePercent: number, shiftYears = 0, prefix = ''): State {
  const fA = `${prefix}fac_a`;
  const fB = `${prefix}fac_b`;
  const pA = `${prefix}per_a`;
  const pB = `${prefix}per_b`;
  const rA = `${prefix}reg_a`;
  const rB = `${prefix}reg_b`;
  const s = (n: number) => Math.floor((n * sharePercent) / 100);
  const state: State = {
    meta: { artificial: true, provisional_note: '人工検証データ（史実値ではない）' },
    period: { start: [1560 + shiftYears, 5], end: [1562 + shiftYears, 5] },
    factions: {
      [fA]: {
        exists: true, status: 'active', head: pA, heir_status: 'known', heirs: [],
        treasury_supply: s(200), maintainable_troops: s(1000), exhaustion: 0,
      },
      [fB]: {
        exists: true, status: 'active', head: pB, heir_status: 'known', heirs: [],
        treasury_supply: s(120), maintainable_troops: s(600), exhaustion: 0,
      },
    },
    persons: {
      [pA]: {
        alive: true, faction: fA, role: 'head', active_campaign_id: null,
        stats: { leadership: 82, valor: 78, intellect: 78, politics: 75, loyalty: 80, ambition: 75 },
      },
      [pB]: {
        alive: true, faction: fB, role: 'head', active_campaign_id: null,
        stats: { leadership: 65, valor: 62, intellect: 60, politics: 60, loyalty: 68, ambition: 65 },
      },
    },
    regions: {
      [rA]: region({
        controller: fA, neighbors: [rB],
        population: s(10000), kokudaka: s(3000), garrison: s(300), mobilizable_troops: s(500), supply_stock: s(200),
      }),
      [rB]: region({
        controller: fB, neighbors: [rA],
        population: s(6000), kokudaka: s(1800), garrison: s(250), mobilizable_troops: s(150), supply_stock: s(120),
      }),
    },
    relations: [{ between: [fA, fB].sort(), kind: 'war' }],
    campaigns: {},
    flags: {},
  };
  validateInvariants(state);
  return state;
}

describe('REGION_SCALE_INCOME（地域規模による定数の比例伸縮・Issue #430）', () => {
  it('T1: 境界値（既定0・kokudaka=0・base=0・標準3000・小規模・極小下限1）', () => {
    const off = new IncidentConfig({ REGION_SCALE_INCOME: 0 });
    const on = new IncidentConfig({ REGION_SCALE_INCOME: 3000 });

    expect(scaleForRegion(off, region({ kokudaka: 600 }), 200)).toBe(200);
    expect(scaleForRegion(on, region({ kokudaka: 0 }), 200)).toBe(200);
    expect(scaleForRegion(on, region({ kokudaka: 600 }), 0)).toBe(0);
    expect(scaleForRegion(on, region({ kokudaka: 3000 }), 200)).toBe(200);
    expect(scaleForRegion(on, region({ kokudaka: 600 }), 200)).toBe(40);
    expect(scaleForRegion(on, region({ kokudaka: 300 }), 200)).toBe(20);
    expect(scaleForRegion(on, region({ kokudaka: 10 }), 200)).toBe(1);
    expect(scaleForRegion(on, region({ kokudaka: 10 }), 10)).toBe(1);
  });

  it('T2: 平時12か月の分割不変性（1区画 vs 2分割で徴兵・守備・兵糧の合計が端数範囲で一致）', () => {
    const makePeace = (split: boolean): State => {
      const regions: Record<string, Region> = split
        ? {
          r1: region({ controller: 'fac_a', population: 5000, kokudaka: 1500, garrison: 100, mobilizable_troops: 0, supply_stock: 200 }),
          r2: region({ controller: 'fac_a', population: 5000, kokudaka: 1500, garrison: 100, mobilizable_troops: 0, supply_stock: 200 }),
        }
        : {
          r1: region({ controller: 'fac_a', population: 10000, kokudaka: 3000, garrison: 200, mobilizable_troops: 0, supply_stock: 400 }),
        };
      const state: State = {
        meta: { artificial: true, provisional_note: '人工検証データ（史実値ではない）' },
        period: { start: [1560, 1], end: [1560, 12] },
        factions: {
          fac_a: {
            exists: true, status: 'active', head: 'per_a', heir_status: 'known', heirs: [],
            treasury_supply: 200, maintainable_troops: 1000, exhaustion: 0,
          },
        },
        persons: {
          per_a: {
            alive: true, faction: 'fac_a', role: 'head', active_campaign_id: null,
            stats: { leadership: 70, valor: 70, intellect: 70, politics: 70, loyalty: 80, ambition: 70 },
          },
        },
        regions,
        relations: [],
        campaigns: {},
        flags: {},
      };
      validateInvariants(state);
      return state;
    };

    const sumTotals = (st: State) => {
      const regs = Object.values(st.regions);
      return {
        troops: regs.reduce((a, r) => a + r.garrison + r.mobilizable_troops, 0),
        garrison: regs.reduce((a, r) => a + r.garrison, 0),
        supply: regs.reduce((a, r) => a + r.supply_stock, 0),
        maintainable: st.factions.fac_a.maintainable_troops,
      };
    };

    const scaled = new IncidentConfig({ REGION_SCALE_INCOME: 3000 });
    const oneScaled = sumTotals(new IncidentEngine(makePeace(false), { config: scaled, worldSeed: 0, amplitude: 0 }).run());
    const twoScaled = sumTotals(new IncidentEngine(makePeace(true), { config: scaled, worldSeed: 0, amplitude: 0 }).run());
    expect(Math.abs(oneScaled.troops - twoScaled.troops)).toBeLessThanOrEqual(2);
    expect(Math.abs(oneScaled.garrison - twoScaled.garrison)).toBeLessThanOrEqual(2);
    expect(Math.abs(oneScaled.supply - twoScaled.supply)).toBeLessThanOrEqual(24);
    expect(oneScaled.maintainable).toBe(twoScaled.maintainable);

    // 比較: 規則OFFでは2分割の初月徴兵が2倍速になり差が開く（2か月時点で確認）
    const shortSingle = makePeace(false);
    const shortSplit = makePeace(true);
    shortSingle.period.end = [1560, 2];
    shortSplit.period.end = [1560, 2];
    const off = new IncidentConfig({ REGION_SCALE_INCOME: 0 });
    const oneOff = sumTotals(new IncidentEngine(shortSingle, { config: off, worldSeed: 0, amplitude: 0 }).run());
    const twoOff = sumTotals(new IncidentEngine(shortSplit, { config: off, worldSeed: 0, amplitude: 0 }).run());
    expect(twoOff.troops).toBeGreaterThan(oneOff.troops);
  });

  it('T3: 小規模拠点（20%・10%）の交戦が既定0では動かず、3000で自律侵攻・合戦・決着まで進む', () => {
    for (const share of [20, 10]) {
      const engOff = new IncidentEngine(makeSmallSeatWar(share), {
        config: new IncidentConfig({ REGION_SCALE_INCOME: 0 }), worldSeed: 0, amplitude: 0,
      });
      engOff.run();
      expect(engOff.chronicle.filter((e) => e.kind === 'invasion_launched')).toHaveLength(0);

      const engOn = new IncidentEngine(makeSmallSeatWar(share), {
        config: new IncidentConfig({ REGION_SCALE_INCOME: 3000 }), worldSeed: 0, amplitude: 0,
      });
      const endOn = engOn.run();
      const launches = engOn.chronicle.filter((e) => e.kind === 'invasion_launched');
      const battles = engOn.chronicle.filter((e) => e.kind === 'battle');
      expect(launches.length).toBeGreaterThan(0);
      expect(battles.length).toBeGreaterThan(0);
      // 200兵未満の局地戦が成立していること
      expect(launches.every((e) => Number(e.outcome?.troops) < 200)).toBe(true);
      // どちらかが制圧して決着していること
      expect(endOn.regions.reg_a.controller).toBe(endOn.regions.reg_b.controller);
    }
  });

  it('T4: 資源0（kokudaka=0）の拠点しか持たない勢力は REGION_SCALE_INCOME=3000 でも cannot_maintain_army のまま', () => {
    const state = makeSmallSeatWar(0);
    const eng = new IncidentEngine(state, {
      config: new IncidentConfig({ REGION_SCALE_INCOME: 3000 }), worldSeed: 0, amplitude: 0,
    });
    eng.run();
    expect(eng.chronicle.filter((e) => e.kind === 'invasion_launched')).toHaveLength(0);
    const firstMonth = eng.decisionLog[0].factions;
    expect(firstMonth.find((f) => f.faction === 'fac_a')?.reason).toBe('cannot_maintain_army');
    expect(firstMonth.find((f) => f.faction === 'fac_b')?.reason).toBe('cannot_maintain_army');
  });

  it('T5: 匿名化と100年移動でも REGION_SCALE_INCOME=3000 の結果が一致する（U8 契約）', () => {
    const config = new IncidentConfig({ REGION_SCALE_INCOME: 3000 });
    const base = new IncidentEngine(makeSmallSeatWar(20, 0, ''), { config, worldSeed: 0, amplitude: 0 });
    const shifted = new IncidentEngine(makeSmallSeatWar(20, 100, 'x_'), { config, worldSeed: 0, amplitude: 0 });
    const endBase = base.run();
    const endShifted = shifted.run();

    expect(base.chronicle.length).toBeGreaterThan(0);
    expect(base.chronicle.map((e) => e.kind)).toEqual(shifted.chronicle.map((e) => e.kind));
    expect(`x_${endBase.regions.reg_b.controller}`).toBe(endShifted.regions.x_reg_b.controller);
  });
});
