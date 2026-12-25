/** 自領の間の守備の補強（Issue #280、DESIGN_11 §11-95）。人工世界のみ。 */
import { describe, expect, it } from 'vitest';
import {
  IncidentConfig, IncidentEngine, IncidentValueError, validateInvariants, type ConfigValues, type Region, type State,
} from './index.ts';
import { relieveGarrisons } from './processes.ts';
import { region, START, twoSides } from '../../test-fixtures/twoSides.ts';

const ON = { GARRISON_RELIEF_ENABLED: 1 };

/**
 * r0（a の後方）— r1（a の前線）— r2（b）。a と b は交戦中。人口0なので人口由来の下限は0。
 * r2 の投入可能兵は 400×75%=300。r1 は守備50・動員0なので 250 足りない。
 */
function world(overrides: Record<string, Partial<Region>> = {}): State {
  const state = twoSides();
  const base = { population: 0 };
  state.regions = {
    r0: region('a', ['r1'], { ...base, garrison: 200, mobilizable_troops: 400, ...overrides.r0 }),
    r1: region('a', ['r0', 'r2'], { ...base, garrison: 50, mobilizable_troops: 0, ...overrides.r1 }),
    r2: region('b', ['r1'], { ...base, garrison: 300, mobilizable_troops: 400, ...overrides.r2 }),
  };
  return state;
}

function relieve(state: State, config: Partial<ConfigValues> = ON) {
  const engine = new IncidentEngine(state, { config: new IncidentConfig(config) });
  engine.ctx.month_index = START;
  const total = () => Object.values(engine.state.regions)
    .reduce((sum, r) => sum + r.garrison + r.mobilizable_troops, 0);
  const before = total();
  relieveGarrisons(engine.ctx);
  validateInvariants(engine.state);
  expect(total()).toBe(before);
  return engine.state.regions;
}

describe('設定', () => {
  it('既定は無効で、0/1 以外を拒否する', () => {
    expect(new IncidentConfig().GARRISON_RELIEF_ENABLED).toBe(0);
    for (const bad of [-1, 2, 0.5]) {
      expect(() => new IncidentConfig({ GARRISON_RELIEF_ENABLED: bad })).toThrow(IncidentValueError);
    }
  });

  it('無効なら動かさない', () => {
    const r = relieve(world(), {});
    expect([r.r0.mobilizable_troops, r.r1.garrison]).toEqual([400, 50]);
  });
});

describe('補強', () => {
  it('足りない前線へ、月の上限まで隣の自領の動員可能兵を送る', () => {
    const r = relieve(world());
    expect([r.r0.garrison, r.r0.mobilizable_troops, r.r1.garrison]).toEqual([200, 300, 150]);
  });

  it('不足が月の上限より小さければ、不足の分だけ送る', () => {
    expect(relieve(world({ r1: { garrison: 270 } })).r1.garrison).toBe(300);
  });

  it('受け手の即時の動員を守りに数える', () => {
    // 守備200＋動員200の半分100＝300 で足りる
    expect(relieve(world({ r1: { garrison: 200, mobilizable_troops: 200, supply_stock: 100 } })).r0.mobilizable_troops).toBe(400);
  });

  it('隣の自領の兵を脅威に数えない', () => {
    // 敵の投入可能兵は 0。後方の 400 を脅威と数えれば送ってしまう
    expect(relieve(world({ r2: { mobilizable_troops: 0 } })).r1.garrison).toBe(50);
  });

  it('送り手は自分の守備の下限を割らない', () => {
    // r0 も r2 に接する。下限 300 に対して守備200＋動員140 なので、出せるのは 40
    const r = relieve(world({ r0: { neighbors: ['r1', 'r2'], mobilizable_troops: 140 }, r2: { neighbors: ['r0', 'r1'] } }));
    expect([r.r0.mobilizable_troops, r.r1.garrison]).toEqual([100, 90]);
  });

  it('余りの多い送り手から順に、二つの前線で重ねて数えずに分ける', () => {
    const state = world({ r0: { neighbors: ['r1', 'r3'], garrison: 0, mobilizable_troops: 150 }, r2: { neighbors: ['r1', 'r3'] } });
    state.regions.r3 = region('a', ['r0', 'r2'], { population: 0, garrison: 50, mobilizable_troops: 0 });
    const r = relieve(state);
    expect([r.r0.mobilizable_troops, r.r1.garrison, r.r3.garrison]).toEqual([0, 150, 100]);
  });

  it('1か月に2つ先へは届かない', () => {
    const state = world({ r0: { neighbors: ['r1', 'rr'], garrison: 0, mobilizable_troops: 0 } });
    state.regions.rr = region('a', ['r0'], { population: 0, garrison: 0, mobilizable_troops: 400 });
    const r = relieve(state);
    expect([r.rr.mobilizable_troops, r.r1.garrison]).toEqual([400, 50]);
  });

  it('他勢力の兵は送らない', () => {
    expect(relieve(world({ r0: { controller: 'b' } })).r1.garrison).toBe(50);
  });

  it('当主以外の人物が握る地域とは、送りも受けもしない', () => {
    const holder = { kind: 'person', person: 'someone' } as unknown as Region['resource_holder'];
    for (const rid of ['r0', 'r1']) {
      const state = world();
      const engine = new IncidentEngine(state, { config: new IncidentConfig(ON) });
      engine.ctx.month_index = START;
      engine.state.regions[rid].resource_holder = holder;
      relieveGarrisons(engine.ctx);
      expect(engine.state.regions.r1.garrison).toBe(50);
    }
  });
});
