import { describe, expect, it } from 'vitest';
import { CASTLES, CLUSTER_IDS, CLUSTER_RECT, MAP_W, SITES } from './geography';
import { eventDate } from './calendar';
import { EVENT_BY_ID } from '../engine/pack';

const dist = (a: string, b: string) =>
  Math.hypot(SITES[a].display[0] - SITES[b].display[0], SITES[a].display[1] - SITES[b].display[1]);

describe('戦略地図の座標', () => {
  it('尾張南部と隣接拠点は全ペア48以上', () => {
    const ids = [...CLUSTER_IDS, 'atsuta', 'kariya', 'mikawa'];
    ids.forEach((a, i) => ids.slice(i + 1).forEach((b) => {
      expect(dist(a, b), `${a}-${b}`).toBeGreaterThanOrEqual(48);
    }));
  });

  it('密集帯の相対方位を保つ', () => {
    const [narumi, washizu, otaka, marune, okehazama] = CLUSTER_IDS.map((id) => SITES[id].display);
    expect(narumi[1]).toBeLessThan(washizu[1]);
    expect(otaka[0]).toBeLessThan(washizu[0]);
    expect(otaka[1]).toBeGreaterThan(washizu[1]);
    expect(marune[0]).toBeGreaterThan(washizu[0]);
    expect(okehazama[0]).toBeGreaterThan(marune[0]);
    expect(okehazama[1]).toBeGreaterThan(marune[1]);
  });

  it('幅390pxで単独拠点と密集帯の44pxタップ領域が重ならない', () => {
    const half = 44 / (390 / MAP_W) / 2;
    const boxes = CASTLES.filter((s) => !CLUSTER_IDS.includes(s.id) && s.id !== 'suruga')
      .map((s) => ({ id: s.id, x: s.display[0] - half, y: s.display[1] - half, w: half * 2, h: half * 2 }));
    boxes.push({ id: 'cluster', ...CLUSTER_RECT });
    boxes.forEach((a, i) => boxes.slice(i + 1).forEach((b) => {
      const overlap = a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
      expect(overlap, `${a.id}-${b.id}`).toBe(false);
    }));
  });

  it('年精度イベントは「年内」表記', () => {
    expect(eventDate(EVENT_BY_ID['evt-1562-morikazu-death'], 1562, 2)).toBe('永禄五年内');
    expect(eventDate(EVENT_BY_ID['evt-1560-okehazama'], 1560, 5)).toBe('永禄三年 五月');
  });
});
