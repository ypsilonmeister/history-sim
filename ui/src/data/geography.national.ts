/** 全国版（甲斐・信濃・越後・上野・相模＋東海）の戦略地図。海岸線・河川・街道は概略。 */
import { makeGeoPath, makeProjector, makeSite, makePoly, path, type GeoSet, type Point } from './geography.ts';

const projectNational = makeProjector(37.5, 135.6, 245, 198);
// 南端を圧縮して志摩を表示範囲に収める。拠点の geo は実際の緯度経度を保持する。
const project = (lat: number, lon: number) =>
  projectNational(lat < 34.6 ? 34.6 + (lat - 34.6) / 5 : lat, lon);
const site = makeSite(project);
const poly = makePoly(project);
const geoPath = makeGeoPath(project);
const at = (lat: number, lon: number) => project(lat, lon);

const CASTLES = [
  site('owari', '清洲城', 35.217, 136.844, 'honjo', 'owari', 'left', [236, 552]),
  site('mino', '稲葉山城', 35.434, 136.782, 'honjo', 'mino', 'left', [232, 492]),
  site('mikawa', '岡崎城', 34.956, 137.159, 'honjo', 'mikawa', 'right', [330, 636]),
  site('suruga', '駿府', 34.976, 138.384, 'honjo', 'suruga', 'bottom'),
  site('kai', '躑躅ヶ崎館', 35.667, 138.575, 'honjo', 'kai', 'right'),
  site('shinano_south', '高遠城', 35.833, 138.064, 'honjo', 'shinano_south', 'left'),
  site('shinano_north', '海津城', 36.563, 138.204, 'honjo', 'shinano_north', 'left'),
  site('echigo', '春日山城', 37.155, 138.21, 'honjo', 'echigo', 'right'),
  site('kozuke', '厩橋城', 36.389, 139.06, 'honjo', 'kozuke', 'right'),
  site('sagami', '小田原城', 35.251, 139.156, 'honjo', 'sagami', 'right'),
  site('ise_south', '多気館', 34.519, 136.299, 'honjo', 'ise_south', 'left', [138, 704]),
  site('shima_tashiro', '田城城', 34.448, 136.845, 'honjo', 'shima_tashiro', 'right', [248, 699]),
];

const PLACES = [
  site('okehazama', '桶狭間', 35.058, 136.982, 'field', 'owari', 'right', [284, 600]),
  site('kawanakajima', '八幡原（川中島）', 36.578, 138.228, 'field', 'shinano_north', 'right', [556, 258]),
];

export const NATIONAL_SITES = Object.fromEntries([...CASTLES, ...PLACES].map((s) => [s.id, s]));
const via = (...ids: string[]) => path(ids.map((id) => NATIONAL_SITES[id].display));

const LAND = poly([
  [36.0, 135.6], [36.3, 136.1], [36.6, 136.6], [36.8, 137.1], [37.0, 137.6], [37.15, 138.0], [37.3, 138.4],
  [37.5, 138.7], [37.5, 140.5], [35.7, 140.5], [35.0, 140.0], [34.9, 139.85], [35.1, 139.8], [35.3, 139.65],
  [35.15, 139.4], [35.25, 139.15], [35.1, 139.1], [34.8, 138.8], [34.65, 138.85], [34.75, 138.75],
  [34.9, 138.75], [35.1, 138.5], [34.97, 138.38], [34.7, 138.25], [34.62, 138.0], [34.62, 137.7],
  [34.6, 137.3], [34.6, 136.95], [34.8, 136.9], [34.98, 136.85], [35.05, 136.75], [34.98, 136.65],
  [34.88, 136.58], [34.7, 136.53], [34.54, 136.75], [34.48, 136.9],
  [34.38, 136.93], [34.39, 136.67], [34.39, 135.6],
]);

const ellipse = (name: string, lat: number, lon: number, rx: number, ry: number) => ({ name, at: at(lat, lon), rx, ry });

export const NATIONAL_GEO: GeoSet = {
  id: 'national_1560',
  sites: NATIONAL_SITES,
  places: PLACES,
  land: LAND,
  rivers: [
    { name: '木曽川', d: geoPath([[35.9, 137.45], [35.6, 137.3], [35.4, 137.0], [35.3, 136.75], [35.05, 136.72]]) },
    { name: '天竜川', d: geoPath([[36.0, 138.0], [35.7, 137.95], [35.3, 137.85], [34.9, 137.8], [34.65, 137.8]]) },
    { name: '富士川', d: geoPath([[35.7, 138.45], [35.45, 138.5], [35.2, 138.62], [35.1, 138.65]]) },
    { name: '千曲川', d: geoPath([[36.1, 138.55], [36.3, 138.45], [36.57, 138.25], [36.8, 138.35], [37.05, 138.4]]) },
    { name: '利根川', d: geoPath([[36.75, 139.0], [36.4, 139.2], [36.15, 139.55], [35.9, 140.0], [35.75, 140.5]]) },
  ],
  mountains: [
    ellipse('飛騨山脈', 36.3, 137.6, 55, 60),
    ellipse('木曽山脈', 35.7, 137.7, 38, 45),
    ellipse('赤石山脈', 35.5, 138.2, 40, 50),
    ellipse('関東山地', 36.0, 138.85, 45, 35),
    ellipse('越後山脈', 37.0, 139.0, 50, 55),
  ],
  plains: [
    ellipse('濃尾平野', 35.24, 136.8, 55, 60),
    ellipse('関東平野', 36.0, 139.7, 95, 75),
    ellipse('越後平野', 37.5, 138.9, 70, 40),
  ],
  provinces: [
    { name: '尾張', at: at(35.28, 137.05) },
    { name: '美濃', at: at(35.8, 136.9) },
    { name: '三河', at: at(35.0, 137.45) },
    { name: '遠江', at: at(34.85, 137.9) },
    { name: '駿河', at: at(35.0, 138.55) },
    { name: '甲斐', at: at(35.55, 138.65) },
    { name: '信濃', at: at(36.2, 137.95) },
    { name: '越後', at: at(37.0, 138.65) },
    { name: '上野', at: at(36.5, 139.2) },
    { name: '相模', at: at(35.4, 139.35) },
  ],
  roads: [
    { name: '東海道', d: via('owari', 'mikawa', 'suruga', 'sagami') },
    { name: '美濃路', d: via('owari', 'mino') },
    { name: '甲州路', d: via('suruga', 'kai', 'shinano_south') },
    { name: '中山道', d: via('mino', 'shinano_south', 'shinano_north', 'kozuke') },
    { name: '北国路', d: via('shinano_north', 'echigo') },
    { name: '三国路', d: via('echigo', 'kozuke') },
  ],
  shapes: {
    mino: poly([[35.95, 136.55], [36.0, 137.4], [35.5, 137.6], [35.35, 137.2], [35.33, 136.68], [35.6, 136.4]]),
    owari: poly([[35.33, 136.68], [35.35, 137.2], [35.15, 137.3], [34.95, 137.02], [34.72, 136.95], [34.9, 136.8], [35.05, 136.72]]),
    mikawa: poly([[35.25, 137.3], [35.3, 137.7], [35.05, 137.75], [34.65, 137.4], [34.75, 137.1], [34.95, 137.05], [35.15, 137.3]]),
    suruga: poly([[35.3, 137.7], [35.4, 138.0], [35.4, 138.7], [35.2, 138.85], [34.95, 138.6], [34.65, 138.2], [34.6, 137.7]]),
    kai: poly([[35.95, 138.3], [35.9, 138.95], [35.55, 138.95], [35.4, 138.7], [35.4, 138.4], [35.6, 138.25]]),
    shinano_south: poly([[36.1, 137.6], [36.1, 138.15], [35.6, 138.3], [35.4, 138.0], [35.4, 137.55]]),
    shinano_north: poly([[36.9, 137.8], [36.9, 138.4], [36.7, 138.6], [36.4, 138.55], [36.1, 138.5], [36.1, 137.6]]),
    echigo: poly([[37.6, 137.9], [37.6, 139.0], [37.0, 139.0], [36.9, 138.6], [36.9, 137.8]]),
    kozuke: poly([[36.9, 138.6], [36.8, 139.2], [36.5, 139.6], [36.1, 139.5], [36.0, 138.85], [36.1, 138.55], [36.4, 138.55]]),
    sagami: poly([[36.0, 139.3], [36.1, 139.7], [36.0, 140.4], [35.5, 140.4], [35.0, 139.9], [35.1, 139.1], [35.4, 138.95], [35.55, 138.95]]),
    ise_south: poly([[34.72, 136.12], [34.72, 136.39], [34.55, 136.47], [34.44, 136.30], [34.48, 136.13]]),
    shima_tashiro: poly([[34.51, 136.80], [34.47, 136.89], [34.41, 136.88], [34.41, 136.79]]),
  },
  anchors: {
    oda: [226, 520], saito: [222, 446], matsudaira: [346, 604], imagawa: [552, 640],
    takeda: [606, 424], uesugi: [530, 56], hojo: [672, 520],
    kitabatake: [133, 656], kuki: [263, 675],
  },
  edgeNotes: [],
  offmapBox: null,
  lowLabels: ['okehazama'],
  note: '海岸線・河川・街道は概略',
};

export type { Point };
