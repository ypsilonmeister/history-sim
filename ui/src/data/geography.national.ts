import { makeProjector, makeSite, path, type GeoSet, type Point, type Site } from './geography.ts';
import projections from '../../../data/national/map_projection.json';
import coordinates from '../../../data/national/map_sites.json';
import institutionData from '../../../data/national/map_institutions.json';
import chubuShapes from './generated/chubu-shapes.json';
import world from '../../../data/national/world_1560.json';
import nationalMap from './generated/national-basemap.json';

const projection = projections.chubu;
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
  { ...site('noto_nanao', '七尾城', 'honjo', 'noto_nanao', 'left'), showCastleName: true },
  { ...site('etchu_matsukura', '松倉城', 'honjo', 'etchu_matsukura', 'right'), showCastleName: true },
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
  site('kozuke_west', '箕輪城', 'honjo', 'kozuke_west', 'left'),
  site('kozuke_north', '沼田城', 'honjo', 'kozuke_north', 'right'),
  site('kozuke_east', '金山城', 'honjo', 'kozuke_east', 'right'),
  site('sagami', '小田原城', 'honjo', 'sagami', 'right'),
  site('ise_south', '多気館', 'honjo', 'ise_south', 'left', [125, 726]),
  site('shima_tashiro', '田城城', 'honjo', 'shima_tashiro', 'right', [282, 737]),
];

const PLACES = [
  site('okehazama', '桶狭間', 'field', 'owari', 'right', [284, 600]),
  site('kawanakajima', '八幡原（川中島）', 'field', 'shinano_north', 'right', [556, 258]),
];

const PROVINCE_NAMES: Record<string, string> = {
  tamba: '丹波', harima: '播磨', bizen: '備前', aki: '安芸', suo: '周防', nagato: '長門', izumo: '出雲',
  bingo: '備後', iwami: '石見', hoki: '伯耆', inaba: '因幡', bitchu: '備中', tosa: '土佐', iyo: '伊予',
  awa: '阿波', sanuki: '讃岐', awaji: '淡路', satsuma: '薩摩', oosumi: '大隅', hyuga: '日向', buzen: '豊前',
  bungo: '豊後', chikuzen: '筑前', chikugo: '筑後', hizen: '肥前', higo: '肥後', mutsu: '陸奥', dewa: '出羽',
  etchu: '越中', noto: '能登', kaga: '加賀', hida: '飛騨', hitachi: '常陸', shimotsuke: '下野',
  shimousa: '下総', kazusa: '上総', awa_boso: '安房', musashi: '武蔵', yamashiro: '山城', kawachi: '河内',
};
const PROVINCE_SITES = Object.entries(PROVINCE_NAMES).map(([id, name]) =>
  site(id as keyof typeof coordinates, name, 'area', id, 'right'),
);

/** 四国の局地拠点（Issue #92）。全国シートにのみ置き、PROVINCE_SITES の後に足して既存拠点の表示位置を変えない。 */
const SHIKOKU_LOCAL_SITES = [
  site('tosa_okou', '岡豊城', 'honjo', 'tosa_okou', 'right'),
  site('tosa_motoyama', '本山', 'honjo', 'tosa_motoyama', 'right'),
  site('tosa_aki', '安芸城', 'honjo', 'tosa_aki', 'right'),
  site('tosa_nakamura', '中村', 'honjo', 'tosa_nakamura', 'right'),
  site('iyo_yuzuki', '湯築城', 'honjo', 'iyo_yuzuki', 'right'),
  site('iyo_kurose', '黒瀬城', 'honjo', 'iyo_kurose', 'right'),
  site('iyo_jizogatake', '地蔵嶽城', 'honjo', 'iyo_jizogatake', 'right'),
  site('sanuki_amagiri', '天霧城', 'honjo', 'sanuki_amagiri', 'right'),
  site('sanuki_sogo', '十河城', 'shijo', 'sanuki_sogo', 'right'),
  site('awa_shozui', '勝瑞', 'shijo', 'awa_shozui', 'right'),
];

/** 九州の局地本拠。国の面を割り当てず、全国シートだけに表示する。 */
const KYUSHU_LOCAL_SITES = [
  site('satsuma_uchijo', '鹿児島内城', 'honjo', 'satsuma_uchijo', 'right'),
  site('oosumi_kouyama', '高山城', 'honjo', 'oosumi_kouyama', 'right'),
  site('hyuga_obi', '飫肥城', 'honjo', 'hyuga_obi', 'right'),
  site('hyuga_miyakonojo', '都城', 'honjo', 'hyuga_miyakonojo', 'right'),
  site('bungo_funai', '府内', 'honjo', 'bungo_funai', 'right'),
  site('chikuzen_gakuzan', '岳山城', 'honjo', 'chikuzen_gakuzan', 'right'),
  site('hizen_saga', '佐嘉', 'honjo', 'hizen_saga', 'right'),
  site('hizen_omura', '大村', 'honjo', 'hizen_omura', 'right'),
  site('hizen_hirado', '平戸', 'honjo', 'hizen_hirado', 'right'),
  site('higo_hitoyoshi', '人吉', 'honjo', 'higo_hitoyoshi', 'right'),
];

// 奥羽8家の局地本拠。国の面を割り当てない。
const OU_LOCAL_SITES = [
  site('dewa_yonezawa', '米沢城', 'honjo', 'dewa_yonezawa', 'right'),
  site('dewa_yamagata', '山形城', 'honjo', 'dewa_yamagata', 'right'),
  site('mutsu_kurokawa', '黒川城', 'honjo', 'mutsu_kurokawa', 'right'),
  site('mutsu_miharu', '三春城', 'honjo', 'mutsu_miharu', 'right'),
  site('mutsu_odaka', '小高城', 'honjo', 'mutsu_odaka', 'right'),
  site('mutsu_sannohe', '三戸城', 'honjo', 'mutsu_sannohe', 'right'),
  site('dewa_hiyama', '檜山城', 'honjo', 'dewa_hiyama', 'right'),
  site('dewa_numadate', '沼館城', 'honjo', 'dewa_numadate', 'right'),
  site('hida_hagiwara', '萩原周辺', 'area', 'hida_hagiwara', 'right'),
  site('buzen_myokendake', '妙見岳城', 'honjo', 'buzen_myokendake', 'right'),
  site('chikugo_takao', '鷹尾城', 'honjo', 'chikugo_takao', 'right'),
];

// 丹波・播磨・山陽山陰の局地。河岡は城址の位置未確定につき、旧村の代表点で示す。
const WESTERN_LOCAL_SITES = [
  site('tamba_kuroi', '黒井城', 'honjo', 'tamba_kuroi', 'right'),
  site('harima_tatsuno', '龍野古城（鶏籠山）', 'honjo', 'harima_tatsuno', 'right'),
  site('bizen_tenjinyama', '天神山城', 'honjo', 'bizen_tenjinyama', 'right'),
  site('bitchu_tsurukubi', '成羽鶴首城', 'honjo', 'bitchu_tsurukubi', 'right'),
  site('hoki_kawaoka', '河岡周辺', 'area', 'hoki_kawaoka', 'right'),
];

// 追加面の札は既存の局地点の後に割り付け、従来の引き出し線を動かさない。
const ADDED_FACES = Object.entries({
  izumi: '和泉', kii: '紀伊', tajima: '但馬', mimasaka: '美作', iki: '壱岐', tsushima: '対馬',
  izu: '伊豆', ise_north: '北伊勢', iga: '伊賀', sado: '佐渡', oki: '隠岐', tango: '丹後',
}).map(([id, name]) => site(id as keyof typeof coordinates, name, 'area', id, 'right'));

// 金石は1560年の屋形、丹後府中の座標は国分寺跡の代表点。城郭を示す印にしない。
const ADDED_LOCAL_SITES = [
  site('izumi_kishiwada', '岸和田城', 'shijo', 'izumi_kishiwada', 'right'),
  site('kii_kameyama', '亀山城', 'honjo', 'kii_kameyama', 'right'),
  site('tajima_konosumiyama', '此隅山城', 'honjo', 'tajima_konosumiyama', 'right'),
  site('mimasaka_takada', '高田城', 'honjo', 'mimasaka_takada', 'right'),
  site('tsushima_kaneishi', '金石屋形', 'area', 'tsushima_kaneishi', 'right'),
  site('ise_north_kanbe', '神戸城', 'shijo', 'ise_north_kanbe', 'right'),
  site('sado_hamochi', '羽茂城', 'honjo', 'sado_hamochi', 'right'),
  site('tango_fuchu', '丹後府中', 'area', 'tango_fuchu', 'right'),
  site('bingo_kannabe', '神辺城', 'shijo', 'bingo_kannabe', 'right'),
  site('iwami_yamabuki', '山吹城', 'shijo', 'iwami_yamabuki', 'left'),
  site('inaba_fuse_tenjin', '布施天神山城', 'honjo', 'inaba_fuse_tenjin', 'right'),
  site('iki_tateishi', '立石周辺', 'area', 'iki_tateishi', 'left'),
  site('iga_momochi', '百地砦', 'shijo', 'iga_momochi', 'left'),
  site('oki_kounoo', '国府尾城', 'honjo', 'oki_kounoo', 'right'),
];

const CHUBU_SITES = Object.fromEntries([...CASTLES, ...PLACES].map((s) => [s.id, s]));
const via = (...ids: string[]) => path(ids.map((id) => CHUBU_SITES[id].marker));

/** 中部シートから地形の4項目を除いた定義。地形は geography.chubu.ts が足す（全国版の読み込みに含めない）。 */
export const CHUBU_BASE: Omit<GeoSet, 'land' | 'rivers' | 'mountains' | 'terrainPaths'> = {
  id: 'national_1560',
  width: projection.width,
  viewportHeight: projection.viewportHeight,
  sites: CHUBU_SITES,
  places: PLACES,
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
    { name: '中山道', d: via('mino', 'shinano_south', 'shinano_north', 'kozuke_west') },
    { name: '北国路', d: via('shinano_north', 'echigo') },
    { name: '三国路', d: via('echigo', 'kozuke_north') },
  ],
  // 全国版の実行区画を現行ビューポート内の概略図形で表示する。
  shapes: {
    ...chubuShapes,
    settsu_akutagawa: area([[34.92, 135.60], [34.91, 135.73], [34.85, 135.75], [34.83, 135.60]]),
    yamato_shigisan: area([[34.67, 135.62], [34.66, 135.74], [34.58, 135.75], [34.56, 135.63]]),
    noto_nanao: area([[37.06, 136.91], [37.06, 137.04], [36.98, 137.04], [36.98, 136.91]]),
    etchu_matsukura: area([[36.80, 137.37], [36.80, 137.50], [36.72, 137.50], [36.72, 137.37]]),
    omi_north: area([[35.66, 136.12], [35.62, 136.37], [35.37, 136.44], [35.33, 136.19], [35.47, 136.16]]),
    omi_south: area([[35.33, 136.19], [35.37, 136.44], [35.02, 136.32], [34.91, 136.08], [35.05, 135.96]]),
    echizen: area([[36.18, 136.18], [36.13, 136.54], [35.79, 136.53], [35.62, 136.37], [35.66, 136.12], [35.85, 136.04]]),
    wakasa: area([[35.48, 135.62], [35.55, 135.75], [35.62, 135.94], [35.66, 136.12], [35.51, 136.04], [35.40, 135.81], [35.42, 135.62]]),
  },
  anchors: {
    miyoshi: { at: [112, 581], region: 'settsu_akutagawa' },
    oda: { at: [226, 520], region: 'owari' },
    saito: { at: [222, 446], region: 'mino' },
    matsudaira: { at: [346, 604], region: 'mikawa' },
    imagawa: { at: [552, 640], region: 'suruga' },
    takeda: { at: [606, 424], region: 'kai' },
    uesugi: { at: [530, 56], region: 'echigo' },
    hojo: { at: [672, 520], region: 'sagami' },
    kitabatake: { at: at(34.72, 136.28), region: 'ise_south' },
    kuki: { at: at(34.62, 136.93), region: 'shima_tashiro' },
    azai: { at: at(35.51, 136.30), region: 'omi_north' },
    rokkaku: { at: at(35.20, 136.18), region: 'omi_south' },
    asakura: { at: at(36.05, 136.30), region: 'echizen' },
    'wakasa-takeda': { at: at(35.54, 135.84), region: 'wakasa' },
    'hatakeyama-noto': { at: at(37.08, 136.98), region: 'noto_nanao' },
    shiina: { at: at(36.82, 137.43), region: 'etchu_matsukura' },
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


const overview = projections.national;
const overviewProject = makeProjector(overview.north, overview.west, overview.latUnit, overview.lonUnit);
const fromChubu = ([x, y]: Point) => overviewProject(north - y / latUnit, west + x / lonUnit);

// 印は実座標に置き、選択用の表示点だけをずらして間隔を確保する。
const occupied: Point[] = [];
function overviewSite(site: Site): Site {
  const marker = overviewProject(...site.geo);
  const gap = 48;
  for (let radius = site.showCastleName || site.id === 'shinano_north' ? 24 : 0; radius <= overview.width; radius += 12) {
    const count = radius ? Math.ceil(2 * Math.PI * radius / 12) : 1;
    for (let i = 0; i < count; i++) {
      const angle = 2 * Math.PI * i / count;
      const display: Point = [marker[0] + radius * Math.cos(angle), marker[1] + radius * Math.sin(angle)];
      const [x, y] = display;
      if (x < gap || x > overview.width - gap || y < gap || y > overview.height - gap) continue;
      if (occupied.some(([a, b]) => Math.hypot(a - x, b - y) < gap)) continue;
      occupied.push(display);
      return { ...site, marker, display, showCastleName: site.showCastleName || site.id === 'shinano_north' };
    }
  }
  throw new Error(`全国シートに ${site.id} の表示位置を取れない`);
}

const overviewSites = Object.fromEntries([...CASTLES, ...PLACES, ...PROVINCE_SITES, ...SHIKOKU_LOCAL_SITES, ...KYUSHU_LOCAL_SITES, ...OU_LOCAL_SITES, ...WESTERN_LOCAL_SITES, ...ADDED_FACES, ...ADDED_LOCAL_SITES].map((source) => {
  const site = overviewSite(source);
  return [site.id, site];
}));

// 支配地域を持たない勢力の全国シート代表点は、本拠の座標から取る（Issue #93・#96）。
// 近接する拠点は実座標を保ったまま、当主の札が重ならないよう表示位置だけをずらす。
const LANDLESS_HQ_SITES: Record<string, keyof typeof coordinates> = {
  shimazu: 'kagoshima-uchijo',
  'shimazu-hoshu': 'obi',
  hongo: 'miyakonojo',
  kimotsuki: 'kouyama',
  sagara: 'hitoyoshi',
  otomo: 'funai-bungo',
  munakata: 'gakuzan',
  ryuzoji: 'saga',
  omura: 'omura',
  matsura: 'hirado',
  satake: 'hitachi-ota',
  'oda-hitachi': 'oda-hitachi-castle',
  yuki: 'yuki',
  nasu: 'karasuyama',
  chiba: 'motosakura',
  'nagano-minowa': 'minowa',
  yura: 'kanayama-ota',
  numata: 'numata',
  'ota-iwatsuki': 'iwatsuki',
  narita: 'oshi',
  // 奥羽の仮勢力（Issue #94）。本拠の区画は置かず、城の座標だけを使う。
  date: 'yonezawa',
  mogami: 'yamagata',
  ashina: 'kurokawa-aizu',
  tamura: 'miharu',
  soma: 'odaka',
  nanbu: 'sannohe',
  'ando-hiyama': 'hiyama',
  onodera: 'numadate',
};
const LANDLESS_ANCHOR_OFFSETS: Partial<Record<string, Point>> = {
  'shimazu-hoshu': [26, 8],
  hongo: [-8, -22],
  'nagano-minowa': [-18, 8],
  numata: [-6, -18],
  yura: [-4, -18],
  narita: [-6, 12],
  'ota-iwatsuki': [16, 18],
  yuki: [-12, -10],
  'oda-hitachi': [16, 6],
};
// 本拠地点が属する国（stubs_kyushu.json / kanto.json）。#124 の固定アンカーは対応地域の支配で有効になるため、
// 本拠を持つ無領勢力のアンカーには本拠の国を対応付ける。表示専用で支配の主張ではない。
const LANDLESS_HQ_REGIONS: Partial<Record<string, string>> = {
  shimazu: 'satsuma',
  'shimazu-hoshu': 'hyuga',
  hongo: 'hyuga',
  kimotsuki: 'oosumi',
  sagara: 'higo',
  otomo: 'bungo',
  munakata: 'chikuzen',
  ryuzoji: 'hizen',
  omura: 'hizen',
  matsura: 'hizen',
  satake: 'hitachi',
  'oda-hitachi': 'hitachi',
  yuki: 'shimousa',
  nasu: 'shimotsuke',
  chiba: 'shimousa',
  numata: 'kozuke_north',
  'ota-iwatsuki': 'musashi',
  narita: 'musashi',
  // 奥羽8家の本拠は陸奥・出羽に属する（stubs_ou.json の placed_in）。両国は無支配のままなので、固定アンカーは使われない。
  date: 'dewa',
  mogami: 'dewa',
  ashina: 'mutsu',
  tamura: 'mutsu',
  soma: 'mutsu',
  nanbu: 'mutsu',
  'ando-hiyama': 'dewa',
  onodera: 'dewa',
};

const overviewAnchors = Object.fromEntries(Object.entries(world.factions).map(([id, faction]) => {
  const held = Object.entries(world.regions).find(([, region]) => region.controller === id);
  const region = held ? held[0] : (faction as { home_region?: string }).home_region!;
  if (held) return [id, { at: overviewSites[held[0]].marker!, region }];
  const chubu = CHUBU_BASE.anchors[id];
  if (chubu) return [id, { at: fromChubu(chubu.at), region }];
  const hq = LANDLESS_HQ_SITES[id];
  if (hq) {
    const [x, y] = overviewProject(...(coordinates[hq] as [number, number]));
    const [dx, dy] = LANDLESS_ANCHOR_OFFSETS[id] ?? [0, 0];
    return [id, { at: [x + dx, y + dy] as Point, region: LANDLESS_HQ_REGIONS[id] ?? region }];
  }
  return [id, { at: fromChubu(CHUBU_BASE.anchors[id].at), region }];
}));

// 局地拠点は一国や郡の支配を示さないので、面ではなく実座標を中心とする印を置く（境界線は引かない）。
const LOCAL_SITES = ['settsu_akutagawa', 'yamato_shigisan', 'noto_nanao', 'etchu_matsukura',
  ...SHIKOKU_LOCAL_SITES.map(({ id }) => id), ...KYUSHU_LOCAL_SITES.map(({ id }) => id), ...OU_LOCAL_SITES.map(({ id }) => id),
  ...WESTERN_LOCAL_SITES.map(({ id }) => id), ...ADDED_LOCAL_SITES.map(({ id }) => id)];
// 国の面が後から支配されても印が隠れないよう、印は面の後ろに並べる（塗りはこの順に描く）。
const localMarks = Object.fromEntries(LOCAL_SITES.map((id) => {
  const [x, y] = overviewSites[id].marker!;
  return [id, `M${x - 12} ${y - 9}L${x + 12} ${y - 9}L${x + 12} ${y + 9}L${x - 12} ${y + 9}Z`];
}));

const overviewVia = (...ids: string[]) => path(ids.map((id) => overviewSites[id].marker!));
/** 全国シートから国の面と境界線を除いた定義。それらは geography.regions.ts が足す（全国版の読み込みに含めない）。 */
export const NATIONAL_BASE: GeoSet = {
  ...CHUBU_BASE,
  width: overview.width,
  viewportHeight: overview.height,
  overview: true,
  land: nationalMap.land,
  rivers: nationalMap.rivers,
  mountains: [],
  terrainPaths: { hills: nationalMap.hills, ridges: [] },
  shapes: localMarks,
  localSiteIds: new Set(LOCAL_SITES),
  // 空でも境界線を持つシートとして扱う（面の並び順に塗り、面ごとの輪郭を描かない）。
  borders: [],
  sites: overviewSites,
  places: PLACES.map(({ id }) => overviewSites[id]),
  institutionRefs: institutionData.records.map(ref => ({
    id: ref.id, name: ref.name, at: overviewProject(...(ref.coordinates as Point)),
    description: `${institutionData.as_of}史料参考：${ref.affiliation}・${ref.role}。${ref.position} 領有・兵力・現在の存続を表さない。`,
  })),
  provinces: [],
  anchors: overviewAnchors,
  roads: [
    { name: '東海道', d: overviewVia('owari', 'mikawa', 'suruga', 'sagami') },
    { name: '美濃路', d: overviewVia('owari', 'mino') },
    { name: '甲州路', d: overviewVia('suruga', 'kai', 'shinano_south') },
    { name: '中山道', d: overviewVia('mino', 'shinano_south', 'shinano_north', 'kozuke_west') },
    { name: '北国路', d: overviewVia('shinano_north', 'echigo') },
    { name: '三国路', d: overviewVia('echigo', 'kozuke_north') },
  ],
  attribution: [
    { name: 'Natural Earth', url: 'https://www.naturalearthdata.com/' },
    { name: 'NOAA ETOPO 2022', url: 'https://www.ncei.noaa.gov/products/etopo-global-relief-model' },
    { name: '「国土数値情報（行政区域データ・大正9年）」（国土交通省）を加工して作成',
      url: 'https://nlftp.mlit.go.jp/ksj/gml/datalist/KsjTmplt-N03-2015.html' },
    { name: '国土数値情報の利用規約', url: 'https://nlftp.mlit.go.jp/ksj/other/agreement_02.html' },
    { name: '『日本歴史地名大系』地名項目データセット（CODH作成、CC BY 4.0、河岡村の代表点）', url: 'https://doi.org/10.20676/00000448' },
    { name: 'CODH『日本歴史地名大系』施設・地点項目データセット（CC BY 4.0、鷹尾城跡ほかの座標を使用）', url: 'https://doi.org/10.20676/00000456' },
    { name: '奈良文化財研究所 全国遺跡報告総覧（美作高田城跡の座標）', url: 'https://heritagemap.nabunken.go.jp/statistic/73901-%E9%AB%98%E7%94%B0%E5%9F%8E%E8%B7%A1.html' },
  ],
  note: '現代の地形を使用。境界は1920年の郡界を束ねて推定した国境。細い線は国の内側のゲーム用の区分。勢力色の丸は局地拠点（大きさは領地の広さを表さない）。一国全域の支配を意味しない。◇は開始時（1560-05）の制度拠点の史料参考で、領有や兵力を表さない。暫定の無支配表示は帰属未設定。移動は世界データの隣接で決まる。',
};

export type { Point };
