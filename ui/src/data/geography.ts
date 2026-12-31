import projection from '../../../data/national/map_projection.json';

const { north, west, latUnit, lonUnit, width: MAP_W, height: MAP_H } = projection.okehazama;

export const EVENT_PLACES: Record<string, string> = {
  'pat-1560-okehazama': 'okehazama',
  'pat-1561-moribe': 'moribe',
  'pat-1561-kawanakajima4': 'kawanakajima',
};

export const sitePoint = (geo: GeoSet, id: string): Point => geo.sites[id].marker ?? geo.sites[id].display;

export type Point = [number, number];

export const projectGeo = (lat: number, lon: number): Point =>
  [(lon - west) * lonUnit, (north - lat) * latUnit];

/** 北端・西端・縮尺から投影関数を作る（世界ごとの地図で共有）。 */
export const makeProjector = (north: number, west: number, latUnit: number, lonUnit: number) =>
  (lat: number, lon: number): Point => [(lon - west) * lonUnit, (north - lat) * latUnit];

export type SiteKind = 'honjo' | 'shijo' | 'toride' | 'area' | 'offmap' | 'town' | 'field';

export interface Site {
  id: string;
  name: string;
  geo: [number, number];
  /** 密集域などで表示位置を調整した座標。真の位置は geo が保持する */
  display: Point;
  /** 地理座標を投影した印の位置。省略時は display を使う。 */
  marker?: Point;
  kind: SiteKind;
  /** 支配色を引く地域 id */
  region: string;
  label: 'top' | 'bottom' | 'left' | 'right';
  showCastleName?: boolean;
}

export const makeSite = (project: (lat: number, lon: number) => Point) =>
  (id: string, name: string, lat: number, lon: number, kind: SiteKind, region: string,
    label: Site['label'] = 'bottom', display?: Point): Site =>
    ({ id, name, geo: [lat, lon], display: display ?? project(lat, lon), kind, region, label });
const site = makeSite(projectGeo);

/** 支配状態を持つ拠点（駿河はオフマップ表示） */
const CASTLES: Site[] = [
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

export const makePoly = (project: (lat: number, lon: number) => Point) => (pts: [number, number][]) =>
  pts.map(([lat, lon], i) => `${i ? 'L' : 'M'}${project(lat, lon).map((v) => v.toFixed(1)).join(' ')}`).join('') + 'Z';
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

export const path = (pts: Point[]) => {
  let d = `M${pts[0][0].toFixed(1)} ${pts[0][1].toFixed(1)}`;
  for (let i = 1; i < pts.length - 1; i++) {
    const mx = (pts[i][0] + pts[i + 1][0]) / 2;
    const my = (pts[i][1] + pts[i + 1][1]) / 2;
    d += `Q${pts[i][0].toFixed(1)} ${pts[i][1].toFixed(1)} ${mx.toFixed(1)} ${my.toFixed(1)}`;
  }
  const last = pts[pts.length - 1];
  return `${d}L${last[0].toFixed(1)} ${last[1].toFixed(1)}`;
};
export const makeGeoPath = (project: (lat: number, lon: number) => Point) =>
  (pts: [number, number][]) => path(pts.map(([a, b]) => project(a, b)));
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

export interface FactionAnchor {
  at: Point;
  region: string;
}

/** 勢力の代表点（関係線・人物チップの起点） */
export const FACTION_ANCHOR: Record<string, FactionAnchor> = {
  oda: { at: [364, 273], region: 'owari' },
  saito: { at: [318, 77], region: 'mino' },
  imagawa: { at: [915, 400], region: 'suruga' },
  matsudaira: { at: [610, 500], region: 'mikawa' },
};

/** 地図範囲外の地点は北端に置く */
export const GUJO_EDGE: Point = [projectGeo(35.52, 136.96)[0], 16];

export interface GeoMountain { name: string; at: Point; rx: number; ry: number }

/** 隣り合う2つの面の共有境界。province は国境、division は国の内側のゲーム用の分割線。 */
export interface GeoBorder { a: string; b: string; kind: 'province' | 'division'; d: string }

/** 開始時の史料参照のみ。領域・勢力・選択対象や作戦拠点にはならない。 */
export interface InstitutionReference {
  id: string;
  name: string;
  at: Point;
  description: string;
}

/** 世界ごとの地図（座標・地形・街道・勢力圏・地図外の注記）。 */
export interface GeoSet {
  width: number;
  overview?: boolean;
  viewportHeight: number;
  id: string;
  sites: Record<string, Site>;
  places: Site[];
  institutionRefs?: readonly InstitutionReference[];
  land: string;
  rivers: { id?: string; name: string; d: string }[];
  mountains: (GeoMountain | { name: string })[];
  terrainPaths?: { hills: string; ridges: { name: string; d: string }[] };
  plains: GeoMountain[];
  provinces: { name: string; at: Point }[];
  roads: { name: string; d: string }[];
  /** 地域 id → 勢力圏の輪郭 */
  shapes: Record<string, string>;
  /** 面の領有とは異なる、地理座標に置いた局地の印。 */
  localSiteIds?: ReadonlySet<string>;
  /** 支配に関係なく引く境界線。これを持つシートは、面ごとの輪郭を描かない。 */
  borders?: GeoBorder[];
  anchors: Record<string, FactionAnchor>;
  /** 地図外の注記（北端の矢印印）と、枠で示す地図外の領域 */
  edgeNotes: { at: Point; text: string }[];
  offmapBox: { x: number; y: number; w: number; h: number; title: string; path: string;
    labels: { x: number; y: number; text: string }[] } | null;
  /** 地名ラベルを下に下げる地点 */
  lowLabels: string[];
  note: string;
  attribution?: { name: string; url: string }[];
}

/** 発生型の「三河」は西三河・岡崎・上之郷を合わせた一国。 */
const INCIDENT_SHAPES: Record<string, string> = {
  ...TERRITORIES,
  mikawa: [TERRITORIES.mikawa, TERRITORIES.okazaki, TERRITORIES.kaminogo].join(' '),
};

export const OKEHAZAMA_GEO: GeoSet = {
  id: 'okehazama_world',
  width: MAP_W,
  viewportHeight: MAP_H,
  sites: SITES,
  places: PLACES,
  land: LAND,
  rivers: RIVERS,
  mountains: MOUNTAINS,
  plains: PLAINS,
  provinces: PROVINCES,
  roads: ROADS,
  shapes: INCIDENT_SHAPES,
  anchors: FACTION_ANCHOR,
  edgeNotes: [{ at: GUJO_EDGE, text: '郡上八幡 地図範囲外（北）' }],
  offmapBox: {
    x: 878, y: 300, w: 122, h: 200, title: '駿河（地図外）', path: 'M10 158C30 140 44 168 62 150S98 140 112 128',
    labels: [{ x: 30, y: 178, text: '三河' }, { x: 76, y: 178, text: '遠江 →' }],
  },
  lowLabels: ['okehazama'],
  note: '戦略地図として密集域の間隔を調整',
};
