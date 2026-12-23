/** 「中部」シート。地形は大きいので、このモジュールごと必要になるまで読み込まない（Issue #156）。 */
import type { GeoSet } from './geography.ts';
import { CHUBU_BASE } from './geography.national.ts';
import terrain from './generated/chubu-terrain.json';

export const CHUBU_GEO: GeoSet = {
  ...CHUBU_BASE,
  land: terrain.land,
  rivers: terrain.rivers,
  mountains: terrain.mountains,
  terrainPaths: { hills: terrain.hills, ridges: terrain.ridges },
};
