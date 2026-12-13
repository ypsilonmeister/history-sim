import { makeProjector, makeSite, path, type GeoSet, type Point, type Site } from './geography.ts';
import projection from '../../../data/national/map_projection.json';
import coordinates from '../../../data/national/map_sites.json';
import map from './generated/chubu-basemap.json';
import world from '../../../data/national/world_1560.json';

const { north, west, latUnit, lonUnit } = projection;
const project = makeProjector(north, west, latUnit, lonUnit);
const makeNationalSite = makeSite(project);
const site = (id: keyof typeof coordinates, name: string, kind: Site['kind'], region: string,
  label: Site['label'], display?: Point) => {
  const [lat, lon] = coordinates[id];
  return { ...makeNationalSite(id, name, lat, lon, kind, region, label, display), marker: project(lat, lon) };
};
const at = (lat: number, lon: number) => project(lat, lon);

const area = (vertices: Point[]) => path(vertices.map(([lat, lon]) => at(lat, lon))) + ' Z';

const CASTLES = [
  { ...site('settsu_akutagawa', '芥川山城', 'honjo', 'settsu_akutagawa', 'right', [75, 622]), showCastleName: true },
  { ...site('yamato_shigisan', '信貴山城', 'shijo', 'yamato_shigisan', 'right', [75, 700]), showCastleName: true },
  site('omi_north', '小谷城', 'honjo', 'omi_north', 'right'),
  site('omi_south', '観音寺城', 'honjo', 'omi_south', 'right'),
  site('echizen', '一乗谷', 'honjo', 'echizen', 'right'),
  site('wakasa', '後瀬山城', 'honjo', 'wakasa', 'right'),
  site('owari', '清洲城', 'honjo', 'owari', 'left', [236, 552]),
  site('mino', '稲葉山城', 'honjo', 'mino', 'left', [232, 492]),
  site('mikawa', '岡崎城', 'honjo', 'mikawa', 'right', [330, 636]),
  site('suruga', '駿府', 'honjo', 'suruga', 'bottom'),
  site('kai', '躑躅ヶ崎館', 'honjo', 'kai', 'right'),
  site('shinano_south', '高遠城', 'honjo', 'shinano_south', 'left'),
  site('shinano_north', '海津城', 'honjo', 'shinano_north', 'left', [474, 227]),
  site('echigo', '春日山城', 'honjo', 'echigo', 'right'),
  site('kozuke', '厩橋城', 'honjo', 'kozuke', 'right'),
  site('sagami', '小田原城', 'honjo', 'sagami', 'right'),
  site('ise_south', '多気館', 'honjo', 'ise_south', 'left', [125, 726]),
  site('shima_tashiro', '田城城', 'honjo', 'shima_tashiro', 'right', [282, 737]),
];

const PLACES = [
  site('okehazama', '桶狭間', 'field', 'owari', 'right', [284, 600]),
  site('kawanakajima', '八幡原（川中島）', 'field', 'shinano_north', 'right', [556, 258]),
];

// 仮アンカー（Issue #127、PR #130）。全国シート（別 Issue）の投影で再配置されるまでの仮置き。
// 現行の投影（中部シート）の外にある令制国は、緯度経度（map_sites.json）を投影した点を図の内側へ
// 寄せ、既存拠点と52以上離れる最寄りの空きへずらして置く。表示位置は地理を表さない。geo は真の座標。
const PROVISIONAL_NAMES: Record<string, string> = {
  tamba: '丹波', harima: '播磨', bizen: '備前', aki: '安芸', suo: '周防', nagato: '長門', izumo: '出雲',
  bingo: '備後', iwami: '石見', hoki: '伯耆', inaba: '因幡', bitchu: '備中', tosa: '土佐', iyo: '伊予',
  awa: '阿波', sanuki: '讃岐', awaji: '淡路', satsuma: '薩摩', oosumi: '大隅', hyuga: '日向', buzen: '豊前',
  bungo: '豊後', chikuzen: '筑前', chikugo: '筑後', hizen: '肥前', higo: '肥後', mutsu: '陸奥', dewa: '出羽',
  etchu: '越中', noto: '能登', kaga: '加賀', hida: '飛騨', hitachi: '常陸', shimotsuke: '下野',
  shimousa: '下総', kazusa: '上総', awa_boso: '安房', musashi: '武蔵',
};
const PROVISIONAL_GAP = 52;
const placed: Point[] = [...CASTLES, ...PLACES].map((s) => s.display);
const nearestFree = ([x0, y0]: Point): Point => {
  const [w, h] = [projection.width, projection.viewportHeight];
  const cx = Math.min(Math.max(x0, 30), w - 30);
  const cy = Math.min(Math.max(y0, 30), h - 30);
  for (let r = 0; r < 2000; r += 8) {
    const steps = Math.max(1, Math.round(r / 6));
    for (let k = 0; k < steps; k++) {
      const t = (2 * Math.PI * k) / steps;
      const x = cx + r * Math.cos(t), y = cy + r * Math.sin(t);
      if (x < 30 || x > w - 30 || y < 30 || y > h - 30) continue;
      if (placed.every(([px, py]) => Math.hypot(px - x, py - y) >= PROVISIONAL_GAP)) return [Math.round(x), Math.round(y)];
    }
  }
  throw new Error('仮アンカーの置き場が無い');
};
const siteRegions = new Set([...CASTLES, ...PLACES].map((s) => s.region));
const PROVISIONAL = Object.keys(world.regions).filter((id) => !siteRegions.has(id)).map((id) => {
  const [lat, lon] = coordinates[id as keyof typeof coordinates];
  const display = nearestFree(project(lat, lon));
  placed.push(display);
  return { ...makeNationalSite(id, PROVISIONAL_NAMES[id] ?? id, lat, lon, 'area', id, 'right', display), marker: display };
});
const PROVISIONAL_SHAPES = Object.fromEntries(PROVISIONAL.map((s) => {
  const [x, y] = s.display;
  return [s.id, `M${x - 20} ${y - 14}L${x + 20} ${y - 14}L${x + 20} ${y + 14}L${x - 20} ${y + 14}Z`];
}));

export const NATIONAL_SITES = Object.fromEntries([...CASTLES, ...PLACES, ...PROVISIONAL].map((s) => [s.id, s]));
const via = (...ids: string[]) => path(ids.map((id) => NATIONAL_SITES[id].marker));

export const NATIONAL_GEO: GeoSet = {
  id: 'national_1560',
  viewportHeight: projection.viewportHeight,
  sites: NATIONAL_SITES,
  places: PLACES,
  land: map.land,
  rivers: map.rivers,
  mountains: map.mountains,
  terrainPaths: { hills: map.hills, ridges: map.ridges },
  plains: [],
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
  // 全国版の実行区画を現行ビューポート内の概略図形で表示する。
  shapes: {
    ...map.shapes,
    settsu_akutagawa: area([[34.92, 135.60], [34.91, 135.73], [34.85, 135.75], [34.83, 135.60]]),
    yamato_shigisan: area([[34.67, 135.62], [34.66, 135.74], [34.58, 135.75], [34.56, 135.63]]),
    omi_north: area([[35.66, 136.12], [35.62, 136.37], [35.37, 136.44], [35.33, 136.19], [35.47, 136.16]]),
    omi_south: area([[35.33, 136.19], [35.37, 136.44], [35.02, 136.32], [34.91, 136.08], [35.05, 135.96]]),
    echizen: area([[36.18, 136.18], [36.13, 136.54], [35.79, 136.53], [35.62, 136.37], [35.66, 136.12], [35.85, 136.04]]),
    ...PROVISIONAL_SHAPES,
    wakasa: area([[35.48, 135.62], [35.55, 135.75], [35.62, 135.94], [35.66, 136.12], [35.51, 136.04], [35.40, 135.81], [35.42, 135.62]]),
  },
  anchors: {
    miyoshi: [112, 581],
    oda: [226, 520], saito: [222, 446], matsudaira: [346, 604], imagawa: [552, 640],
    takeda: [606, 424], uesugi: [530, 56], hojo: [672, 520],
    kitabatake: at(34.72, 136.28), kuki: at(34.62, 136.93),
    azai: at(35.51, 136.30), rokkaku: at(35.20, 136.18),
    asakura: at(36.05, 136.30), 'wakasa-takeda': at(35.54, 135.84),
    // この図の範囲外（全国シートは未実装）。地域の代表点を投影した座標で、画面の外に出る
    mori: at(34.52, 132.56), amago: at(35.28, 132.95),
  },
  edgeNotes: [],
  offmapBox: null,
  lowLabels: ['okehazama'],
  attribution: [
    { name: 'Natural Earth', url: 'https://www.naturalearthdata.com/' },
    { name: '© OpenStreetMap contributors', url: 'https://www.openstreetmap.org/copyright' },
    { name: 'NASA JPL SRTMGL1', url: 'https://doi.org/10.5067/MEaSUREs/SRTM/SRTMGL1.003' },
  ],
  note: '現代の地形を使用。勢力圏と移動を区切る無支配域はゲーム用のモデル。',
};

export type { Point };
