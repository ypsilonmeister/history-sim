/** 全国シートの国の面と境界線。大きいので、全国版の JS には含めず、このモジュールごと遅れて読み込む（Issue #134・#156）。 */
import type { GeoBorder, GeoSet } from './geography.ts';
import { NATIONAL_BASE } from './geography.national.ts';
import regions from './generated/national-regions.json';

export const NATIONAL_GEO: GeoSet = {
  ...NATIONAL_BASE,
  // 局地拠点の印は国の面の後ろに並べ、面が後から支配されても隠れないようにする。
  shapes: { ...regions.shapes, ...NATIONAL_BASE.shapes },
  borders: regions.borders as GeoBorder[],
};
