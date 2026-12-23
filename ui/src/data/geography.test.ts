import { describe, expect, it } from 'vitest';
import { CHUBU_GEO } from './geography.chubu';
import { NATIONAL_GEO } from './geography.national';
import { worlds } from './worlds';
import { EVENT_PLACES, SITES } from './geography';

/** 尾張南部の密集帯 */
const CLUSTER_IDS = ['narumi', 'washizu', 'otaka', 'marune', 'okehazama'];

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
});

it('出来事の対応表は登録済みのパターンと地点を参照する', () => {
  const ids = Object.values(worlds()).flatMap(({ registry }) => registry.patterns.map((p) => p.pattern_id));
  for (const [pattern, place] of Object.entries(EVENT_PLACES)) {
    expect(ids).toContain(pattern);
    expect(SITES[place] ?? CHUBU_GEO.sites[place] ?? NATIONAL_GEO.sites[place]).toBeDefined();
  }
});
