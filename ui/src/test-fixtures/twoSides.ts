import type { Region, State } from '../engine/incident/index.ts';

export const region = (controller: string, neighbors: string[], extra: Partial<Region> = {}): Region => ({
  controller, occupier: null, occupying_campaign_id: null, occupation_months: 0, neighbors, terrain: 'plain',
  population: 4000, kokudaka: 1000, devastation: 0, garrison: 200, mobilizable_troops: 0, supply_stock: 50, ...extra,
});

export const faction = (head: string) => ({
  exists: true, status: 'active', head, heir_status: 'none', treasury_supply: 100, maintainable_troops: 0, exhaustion: 0,
});

export const person = (fid: string) => ({
  alive: true, faction: fid, role: 'head', active_campaign_id: null,
  stats: { ambition: 50, leadership: 50, valor: 50, intellect: 50, politics: 50, loyalty: 80 },
});

export function twoSides(overrides: Record<string, Partial<Region>> = {}): State {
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

export const START = 12; // 仮想シナリオの開始月インデックス
