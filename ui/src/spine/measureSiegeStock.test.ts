import { expect, it } from 'vitest';
import { sentToFront, stockMonths, surrenderCause } from '../../scripts/measure-siege-stock.ts';
import { IncidentConfig } from '../engine/incident/index.ts';

const cfg = new IncidentConfig({
  SUPPLY_PER_100_TROOPS: 5, SIEGE_SUPPLY_ENABLED: 1, SIEGE_MONTHS: 2, SIEGE_GARRISON_RATIO: 75,
});

it('守備側の月間消費を切り捨て、端数の在庫と在庫ゼロも次の攻囲判定月まで数える', () => {
  expect(stockMonths(39, 268, cfg)).toBe(3);
  expect(stockMonths(40, 268, cfg)).toBe(4);
  expect(stockMonths(2, 1, cfg)).toBe(2);
  expect(stockMonths(0, 1, cfg)).toBe(1);
});

it('兵糧切れ、兵数比による開城、同時成立と消費無効を分ける', () => {
  expect(surrenderCause(0, 19, 414, 779, cfg)).toBe('stock');
  expect(surrenderCause(10, 39, 414, 779, cfg)).toBe('duration');
  expect(surrenderCause(0, 39, 414, 779, cfg)).toBe('both');
  const off = new IncidentConfig({ ...cfg, SIEGE_SUPPLY_ENABLED: 0 });
  expect(stockMonths(15, 100, off)).toBeNull();
  expect(surrenderCause(0, 39, 414, 779, off)).toBe('duration');
  expect(() => surrenderCause(10, 1, 1, 100, cfg)).toThrow();
  expect(() => surrenderCause(0, NaN, 1, 100, cfg)).toThrow();
});

it('攻囲開始月の翌月から終了月までに包囲された地域が別の作戦に送った在庫だけを数える', () => {
  const supply = {
    kind: 'upkeep' as const, month: 2, cid: 'c', faction: 'f', origin: 'a', target: 'b', need: 10,
    fromOrigin: 4, fromTreasury: 6, foraged: 0, lost: 0, exhausted: false,
  };
  expect(sentToFront([
    { ...supply, month: 1 }, supply, { ...supply, origin: 'b' }, { ...supply, month: 3, fromOrigin: 2 },
    { ...supply, month: 4 },
  ], 'a', 1, 3)).toBe(6);
});
