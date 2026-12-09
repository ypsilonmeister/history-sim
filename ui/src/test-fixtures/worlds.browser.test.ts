/** fixture 世界の前提（L3）。実データの全期間を L3 で走らせないことを仕組みで確かめる。 */
import { describe, expect, it } from 'vitest';
import { validateInvariants } from '../engine/incident/index.ts';
import { toIndex } from '../engine/integration/runner.ts';
import { getWorld } from '../data/worlds.ts';
import {
  fixtureSource, independentSnapshot, MAX_FIXTURE_MONTHS, NATIONAL_SHORT, OKEHAZAMA_SHORT, shortWorld,
} from './worlds.ts';

const months = (def: { world: { period: { start: unknown; end: unknown } } }) =>
  toIndex(def.world.period.end as number[]) - toIndex(def.world.period.start as number[]) + 1;

describe('fixture 世界', () => {
  it('期間が上限（3 か月）を超える世界は作れない', () => {
    const real = getWorld('okehazama_world')!;
    expect(MAX_FIXTURE_MONTHS).toBe(3);
    expect(() => shortWorld(real, MAX_FIXTURE_MONTHS + 1)).toThrow(/3 か月まで/);
    expect(() => shortWorld(real, 0)).toThrow();
    expect(months(shortWorld(real, 3))).toBe(3);
  });

  it('実データの初期状態・地図・命名器を使い、元の世界は変えない', () => {
    const real = getWorld('okehazama_world')!;
    const before = JSON.stringify(real.world.period);
    const short = OKEHAZAMA_SHORT();
    expect(JSON.stringify(real.world.period)).toBe(before);
    expect(short.geo).toBe(real.geo);
    expect(short.registry).toBe(real.registry);
    expect(short.world.regions).toStrictEqual(real.world.regions);
    expect(months(NATIONAL_SHORT())).toBe(2);
  });

  it('INDEPENDENT_SNAPSHOT は不変条件を通り、駿河を独立勢力が支配する', () => {
    const def = independentSnapshot();
    validateInvariants(def.world);
    expect(months(def)).toBe(1);
    expect(def.world.regions.suruga.controller).toBe('fac_ind_imagawa-ujizane');
    expect(def.world.factions['fac_ind_imagawa-ujizane'].head).toBe('imagawa-ujizane');
  });

  it('fixtureSource は先頭を既定の世界にし、未知の ID を返さない', () => {
    const source = fixtureSource(OKEHAZAMA_SHORT(), NATIONAL_SHORT());
    expect(source.initialId()).toBe('okehazama_world');
    expect(source.ids()).toStrictEqual(['okehazama_world', 'national_1560']);
    expect(source.get('nope')).toBeUndefined();
    expect(source.get('toString')).toBeUndefined();
  });
});
