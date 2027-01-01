import type { GeoSet, Point } from '../data/geography';
import type { View } from './StrategicMap';

export const maxZoom = (geo: GeoSet) => geo.width / 250;
/** 11単位の文字が約14px、地域と人物の名札が約10pxになる倍率。 */
export const readable = (unit: number) => Math.max(2, 1.3 / unit);
/** 低いスマホでは、上限まで拡大しても名札が読めないことがある。unit を渡すと、読める倍率までは許す。 */
export const clampZoom = (geo: GeoSet, k: number, unit = 1) => Math.max(0.85, Math.min(Math.max(maxZoom(geo), readable(unit)), k));


/** SVG 中心からの画面 px。from の下の地点を to に移す。 */
export function zoomAt(view: View, k: number, from: Point, to: Point, unit: number): View {
  return {
    cx: view.cx + from[0] / (unit * view.k) - to[0] / (unit * k),
    cy: view.cy + from[1] / (unit * view.k) - to[1] / (unit * k),
    k,
  };
}

/** 名札が読める倍率で、カードの上（高さ28%）へ寄せる。 */
export function eventView(geo: GeoSet, view: View, point: Point, unit: number, svgHeight: number): View {
  const k = Math.max(view.k, clampZoom(geo, readable(unit), unit));
  return { cx: point[0], cy: point[1] + 0.22 * svgHeight / (unit * k), k };
}
