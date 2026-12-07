/** 戦略地図の座標系。緯度1度=900、経度は cos(35.1°) 補正の等縮尺（viewBox 1000×720）。 */
export const MAP_W = 1000;
export const MAP_H = 720;
const NORTH = 35.52;
const WEST = 136.35;
const LAT_UNIT = 900;
const LON_UNIT = 736;

export type Point = [number, number];

export const projectGeo = (lat: number, lon: number): Point =>
  [(lon - WEST) * LON_UNIT, (NORTH - lat) * LAT_UNIT];

export type SiteKind = 'honjo' | 'shijo' | 'toride' | 'area' | 'offmap' | 'town' | 'field';

export interface Site {
  id: string;
  name: string;
  geo: [number, number];
  /** 密集域などで表示位置を調整した座標。真の位置は geo が保持する */
  display: Point;
  kind: SiteKind;
  /** 支配色を引く地域 id */
  region: string;
  label: 'top' | 'bottom' | 'left' | 'right';
}

const site = (id: string, name: string, lat: number, lon: number, kind: SiteKind, region: string,
  label: Site['label'] = 'bottom', display?: Point): Site =>
  ({ id, name, geo: [lat, lon], display: display ?? projectGeo(lat, lon), kind, region, label });

/** 支配状態を持つ拠点（駿河はオフマップ表示） */
export const CASTLES: Site[] = [
  site('owari', '清洲城', 35.217, 136.844, 'honjo', 'owari', 'top'),
  site('mino', '稲葉山城', 35.434, 136.782, 'honjo', 'mino', 'right'),
  site('marune', '丸根砦', 35.068, 136.96, 'toride', 'marune', 'right', [504, 416]),
  site('washizu', '鷲津砦', 35.072, 136.949, 'toride', 'washizu', 'bottom', [452, 412]),
  site('otaka', '大高城', 35.066, 136.939, 'shijo', 'otaka', 'left', [400, 424]),
  site('narumi', '鳴海城', 35.08, 136.949, 'shijo', 'narumi', 'top', [460, 362]),
  site('okazaki', '岡崎城', 34.956, 137.159, 'honjo', 'okazaki', 'right'),
  site('mikawa', '西三河', 34.985, 137.04, 'area', 'mikawa', 'bottom', [480, 540]),
  site('kaminogo', '上之郷城', 34.842, 137.213, 'shijo', 'kaminogo', 'right', [640, 625]),
  site('suruga', '駿河・駿府', 34.97, 137.69, 'offmap', 'suruga', 'bottom', [944, 400]),
];

/** 演出やラベル用の補助地点 */
export const PLACES: Site[] = [
  site('nagoya', '那古野', 35.185, 136.899, 'town', 'owari', 'right'),
  site('kariya', '刈谷', 34.989, 136.999, 'town', 'mikawa', 'right'),
  site('okehazama', '桶狭間', 35.058, 136.982, 'field', 'owari', 'right', [548, 444]),
  site('atsuta', '熱田湊', 35.127, 136.908, 'town', 'owari', 'left'),
  site('tsushima', '津島', 35.177, 136.727, 'town', 'owari', 'left'),
  site('moribe', '森部', 35.33, 136.695, 'field', 'mino', 'left'),
];

export const SITES: Record<string, Site> =
  Object.fromEntries([...CASTLES, ...PLACES].map((s) => [s.id, s]));

export const CLUSTER_IDS = ['narumi', 'washizu', 'otaka', 'marune', 'okehazama'];
/** スマホで密集帯を1つのタップ対象にする矩形（x, y, w, h） */
export const CLUSTER_RECT = { x: 375, y: 340, w: 190, h: 110 };

const poly = (pts: [number, number][]) =>
  pts.map(([lat, lon], i) => `${i ? 'L' : 'M'}${projectGeo(lat, lon).map((v) => v.toFixed(1)).join(' ')}`).join('') + 'Z';

export const LAND = poly([
  [35.52, 136.35], [35.52, 137.71], [34.72, 137.71], [34.72, 137.4], [34.74, 137.31], [34.78, 137.34],
  [34.815, 137.3], [34.8, 137.22], [34.785, 137.1], [34.8, 137.03], [34.86, 136.99], [34.95, 136.97],
  [35.02, 136.975], [34.95, 136.945], [34.88, 136.945], [34.8, 136.97], [34.72, 136.975], [34.72, 136.9],
  [34.8, 136.85], [34.9, 136.82], [34.98, 136.835], [35.04, 136.855], [35.095, 136.87], [35.075, 136.83],
  [35.05, 136.75], [35.04, 136.68], [34.98, 136.65], [34.88, 136.57], [34.8, 136.54], [34.72, 136.53],
  [34.72, 136.35],
]);

const path = (pts: Point[]) => {
  let d = `M${pts[0][0].toFixed(1)} ${pts[0][1].toFixed(1)}`;
  for (let i = 1; i < pts.length - 1; i++) {
    const mx = (pts[i][0] + pts[i + 1][0]) / 2;
    const my = (pts[i][1] + pts[i + 1][1]) / 2;
    d += `Q${pts[i][0].toFixed(1)} ${pts[i][1].toFixed(1)} ${mx.toFixed(1)} ${my.toFixed(1)}`;
  }
  const last = pts[pts.length - 1];
  return `${d}L${last[0].toFixed(1)} ${last[1].toFixed(1)}`;
};
const geoPath = (pts: [number, number][]) => path(pts.map(([a, b]) => projectGeo(a, b)));

export const RIVERS = [
  { name: '木曽川', d: geoPath([[35.46, 137.05], [35.4, 136.95], [35.37, 136.84], [35.3, 136.74], [35.18, 136.7], [35.05, 136.73]]) },
  { name: '長良川', d: geoPath([[35.52, 136.87], [35.45, 136.8], [35.4, 136.73], [35.3, 136.68], [35.17, 136.68], [35.05, 136.71]]) },
  { name: '揖斐川', d: geoPath([[35.52, 136.56], [35.42, 136.6], [35.28, 136.65], [35.15, 136.66], [35.05, 136.69]]) },
  { name: '庄内川', d: geoPath([[35.34, 137.12], [35.25, 137.0], [35.21, 136.89], [35.16, 136.85], [35.08, 136.855]]) },
  { name: '矢作川', d: geoPath([[35.2, 137.32], [35.11, 137.2], [35.0, 137.13], [34.91, 137.07], [34.84, 137.01]]) },
];

export const MOUNTAINS = [
  { name: '養老山地', at: projectGeo(35.24, 136.49), rx: 40, ry: 130 },
  { name: '美濃山地', at: projectGeo(35.49, 137.12), rx: 220, ry: 55 },
  { name: '尾張丘陵', at: projectGeo(35.2, 137.09), rx: 70, ry: 60 },
  { name: '三河丘陵', at: projectGeo(34.99, 137.38), rx: 100, ry: 150 },
];

export const PLAINS = [
  { name: '濃尾平野', at: projectGeo(35.24, 136.76), rx: 150, ry: 150 },
  { name: '岡崎平野', at: projectGeo(34.94, 137.09), rx: 85, ry: 105 },
];

export const PROVINCES = [
  { name: '尾張', at: [292, 345] as Point },
  { name: '美濃', at: [420, 150] as Point },
  { name: '三河', at: [680, 460] as Point },
];

const via = (...ids: (string | Point)[]) =>
  path(ids.map((p) => (typeof p === 'string' ? SITES[p].display : p)));

export const ROADS = [
  { name: '東海道', d: via('suruga', [780, 520], 'okazaki', [548, 478], 'okehazama', 'narumi', 'atsuta') },
  { name: '美濃路', d: via('atsuta', 'nagoya', 'owari', [300, 210], [330, 130], 'mino') },
  { name: '津島路', d: via('tsushima', [330, 315], 'atsuta') },
  { name: '渡河路', d: via('owari', [270, 230], 'moribe', 'mino') },
];

/** 勢力圏ポリゴン（河川・尾根におおよそ沿わせた戦略地図上の区分） */
export const TERRITORIES: Record<string, string> = {
  mino: 'M150 20 L620 0 L650 70 L520 120 L440 175 L330 165 L270 200 L205 195 L150 150 Z',
  owari: 'M205 195 L270 200 L330 165 L440 175 L540 190 L580 300 L575 440 L520 465 L470 450 L440 470 L380 455 L350 400 L260 420 L235 370 Z',
  mikawa: 'M520 465 L575 440 L580 300 L640 330 L560 480 L545 555 L520 640 L455 650 L440 560 L440 470 L470 450 Z',
  okazaki: 'M560 480 L640 330 L760 300 L830 420 L800 540 L690 550 L600 560 L545 555 Z',
  kaminogo: 'M545 555 L600 560 L690 550 L760 600 L720 665 L600 675 L520 640 Z',
};
export const FORT_TERRITORY_RADIUS: Record<string, number> = { narumi: 30, otaka: 30, marune: 24, washizu: 24 };

/** 勢力の代表点（関係線・人物チップの起点） */
export const FACTION_ANCHOR: Record<string, Point> = {
  oda: [364, 273], saito: [318, 77], imagawa: [915, 400], matsudaira: [610, 500],
};

export interface March { from: string; to: string; faction: string }
export const EVENT_GEO: Record<string, { at: string; marches: March[] }> = {
  'evt-1560-otaka-supply': { at: 'otaka', marches: [{ from: 'okazaki', to: 'otaka', faction: 'matsudaira' }] },
  'evt-1560-marune-washizu': { at: 'marune', marches: [{ from: 'otaka', to: 'marune', faction: 'imagawa' }, { from: 'narumi', to: 'washizu', faction: 'imagawa' }] },
  'evt-1560-okehazama': { at: 'okehazama', marches: [{ from: 'suruga', to: 'okehazama', faction: 'imagawa' }, { from: 'atsuta', to: 'okehazama', faction: 'oda' }] },
  'evt-1560-motoyasu-okazaki': { at: 'okazaki', marches: [{ from: 'otaka', to: 'okazaki', faction: 'matsudaira' }] },
  'evt-1560-imagawa-withdrawal': { at: 'narumi', marches: [{ from: 'narumi', to: 'suruga', faction: 'imagawa' }] },
  'evt-1560-motoyasu-mikawa': { at: 'mikawa', marches: [{ from: 'okazaki', to: 'mikawa', faction: 'matsudaira' }] },
  'evt-1561-yoshitatsu-death': { at: 'mino', marches: [] },
  'evt-1561-moribe': { at: 'moribe', marches: [{ from: 'owari', to: 'moribe', faction: 'oda' }] },
  'evt-1561-hostage-killing': { at: 'suruga', marches: [] },
  'evt-1561-oda-matsudaira-peace': { at: 'owari', marches: [] },
  'evt-1562-moribe-withdrawal': { at: 'moribe', marches: [{ from: 'moribe', to: 'owari', faction: 'oda' }] },
  'evt-1562-kiyosu-visit': { at: 'owari', marches: [{ from: 'okazaki', to: 'owari', faction: 'matsudaira' }] },
  'evt-1562-kaminogo': { at: 'kaminogo', marches: [{ from: 'okazaki', to: 'kaminogo', faction: 'matsudaira' }] },
  'evt-1562-hostage-exchange': { at: 'okazaki', marches: [{ from: 'suruga', to: 'okazaki', faction: 'matsudaira' }] },
  'evt-1562-morikazu-death': { at: 'gujo', marches: [] },
};

/** 地図範囲外の地点は北端に置く */
export const GUJO_EDGE: Point = [projectGeo(35.52, 136.96)[0], 16];
export const sitePoint = (id: string): Point => (id === 'gujo' ? GUJO_EDGE : SITES[id].display);
