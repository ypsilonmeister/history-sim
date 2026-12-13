import type { GeoSet, Point } from '../data/geography';
import type { View } from './StrategicMap';

export const maxZoom = (geo: GeoSet) => geo.width / 250;
export const clampZoom = (geo: GeoSet, k: number) => Math.max(0.85, Math.min(maxZoom(geo), k));

/** SVG 中心からの画面 px。from の下の地点を to に移す。 */
export function zoomAt(view: View, k: number, from: Point, to: Point, unit: number): View {
  return {
    cx: view.cx + from[0] / (unit * view.k) - to[0] / (unit * k),
    cy: view.cy + from[1] / (unit * view.k) - to[1] / (unit * k),
    k,
  };
}

/** 11単位の文字が約14pxになる倍率を目安に、カードの上（高さ28%）へ寄せる。 */
export function eventView(geo: GeoSet, view: View, point: Point, unit: number, svgHeight: number): View {
  const k = Math.max(view.k, clampZoom(geo, Math.max(2, 1.3 / unit)));
  return { cx: point[0], cy: point[1] + 0.22 * svgHeight / (unit * k), k };
}
