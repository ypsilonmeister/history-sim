import { expect, it } from 'vitest';
import { OKEHAZAMA_GEO } from '../data/geography';
import { CHUBU_GEO } from '../data/geography.chubu';
import { NATIONAL_GEO } from '../data/geography.national';
import { clampZoom, eventView, maxZoom, zoomAt } from './mapCamera';

const view = { cx: 130, cy: 70, k: 2 };
const unit = 0.25;

it('シート幅で上限を決める', () => {
  expect([NATIONAL_GEO, CHUBU_GEO, OKEHAZAMA_GEO].map(maxZoom)).toEqual([8, 4, 4]);
});

it.each([[0.1, 0.85], [3, 3], [10, 8]])('倍率 %s を制限しても中点に追従する', (requested, expected) => {
  const next = zoomAt(view, clampZoom(NATIONAL_GEO, requested), [30, -15], [50, 20], unit);
  expect(next.k).toBe(expected);
  expect((190 - next.cx) * unit * next.k).toBeCloseTo(50);
  expect((40 - next.cy) * unit * next.k).toBeCloseTo(20);
});

it('出来事を高さ28%に置き、既に拡大していれば縮めない', () => {
  const next = eventView(NATIONAL_GEO, view, [50, 70], unit, 400);
  expect(next.k).toBeCloseTo(5.2);
  expect(next.cx).toBe(50);
  expect(200 + (70 - next.cy) * unit * next.k).toBeCloseTo(400 * 0.28);
  expect(eventView(NATIONAL_GEO, { ...view, k: 7 }, [50, 70], unit, 400).k).toBe(7);
});
