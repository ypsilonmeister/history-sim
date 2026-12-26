import { describe, expect, it } from 'vitest';
import { placeBox, REGION_OFFSETS } from './chipLayout.ts';

const bounds = { width: 1000, height: 1000 };
const base = { x: 500, y: 500, hw: 50, hh: 12 };

describe('名札の配置', () => {
  it('空いていれば元の位置に置く', () => {
    expect(placeBox(base, REGION_OFFSETS, 1, [], bounds)).toMatchObject({ offset: [0, 0], free: true });
  });

  it('重なる名札を避けてずらす', () => {
    const placed = [{ ...base }];
    const { box, free } = placeBox(base, REGION_OFFSETS, 1, placed, bounds);
    expect(free).toBe(true);
    expect(Math.abs(box.x - base.x) >= 100 || Math.abs(box.y - base.y) >= 24).toBe(true);
  });

  it('地図の外へはみ出す位置は使わない', () => {
    const edge = { x: 60, y: 500, hw: 50, hh: 12 };
    const { box } = placeBox(edge, [[0, 0], [-68, 0], [68, 0]], 1, [{ ...edge }], bounds);
    expect(box.x - box.hw).toBeGreaterThanOrEqual(0);
  });

  it('空きが無ければ重なりの最も小さい位置を返す', () => {
    const placed = [{ x: 500, y: 500, hw: 400, hh: 400 }, { x: 500, y: 500, hw: 50, hh: 12 }];
    const result = placeBox(base, [[0, 0], [0, 26]], 1, placed, bounds);
    expect(result).toMatchObject({ offset: [0, 26], free: false });
  });
});
