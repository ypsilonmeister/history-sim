/** Issue #127: 全国の仮置き（令制国1つ＝地域1つ）のデータ整合（V1）。 */
import { describe, expect, it } from 'vitest';
import worldData from '@data/national/world_1560.json';
import adjacency from '../../../scripts/map/national/province_adjacency.json';
import { STUB_FACTIONS, STUB_NEIGHBORS, STUB_REGIONS, STUB_SIDECARS } from './stubs127.fixture';

const world = worldData as any;
const ADOPTED = ['採用', '注記つき採用'];
/** 支配者を持つ新しい地域。国の地点の支配候補が単一の勢力で、検証が採用したものだけ（設計 G4）。 */
const CONTROLLERS: Record<string, string> = { aki: 'mori', suo: 'mori', nagato: 'mori', izumo: 'amago' };
/** 基準ツリー（origin/main = c67ad04）の全勢力 ID（16件）と全人物 ID（110件）。 */
const BASELINE_FACTIONS = [
  'amago', 'asakura', 'azai', 'hojo', 'imagawa', 'kitabatake', 'kuki', 'matsudaira',
  'miyoshi', 'mori', 'oda', 'rokkaku', 'saito', 'takeda', 'uesugi', 'wakasa-takeda',
];
const SHIKOKU_FACTIONS = [
  'chosokabe', 'motoyama', 'aki-tosa', 'tosa-ichijo', 'kono', 'saionji-iyo', 'utsunomiya-iyo', 'kagawa-sanuki',
];
const BASELINE_PERSONS = [
  'akiyama-torashige', 'amago-haruhisa', 'amago-yoshihisa', 'amano-fujihide', 'amano-kageyasu', 'anayama-nobutada',
  'ando-morinari', 'asahina-chikanori', 'asahina-nobuoki', 'asahina-yasutomo', 'asakura-kageakira', 'asakura-kagenori',
  'asakura-yoshikage', 'azai-hisamasa', 'azai-nagamasa', 'baba-nobufusa', 'gamo-katahide', 'gamo-sadahide',
  'goto-katatoyo', 'hara-masatane', 'hara-toratane', 'hayakawa-dono', 'henmi-masatsune', 'hibino-kiyozane',
  'hineno-hironari', 'hojo-ujimasa', 'hojo-ujiyasu', 'honjo-shigenaga', 'ichijo-nobutatsu', 'ii-naochika',
  'ii-naohira', 'ii-naomori', 'ii-naotora', 'imagawa-ujizane', 'imagawa-yoshimoto', 'inaba-yoshimichi',
  'irobe-katsunaga', 'jukeini', 'kanbe-tomomori', 'kasuga-toratsuna', 'katsurayama-ujimoto', 'kawada-nagachika',
  'kikkawa-motoharu', 'kitabatake-harutomo', 'kitabatake-tomofusa', 'kitabatake-tomonori', 'kitajo-takahiro',
  'kobayakawa-takakage', 'kozukuri-tomomasa', 'kuki-joryu', 'kuki-yoshitaka', 'matsudaira-motoyasu',
  'matsunaga-hisahide', 'miura-masatoshi', 'miyoshi-nagayoshi', 'miyoshi-yoshioki', 'mori-motonari', 'mori-takamoto',
  'mori-terumoto', 'murakami-yoshikiyo', 'nagai-michiyasu', 'nagano-tomofuji', 'nagao-masakage', 'naito-masahide',
  'nakajo-fujisuke', 'naoe-kagetsuna', 'niino-chikanori', 'obata-masamori', 'obata-toramori', 'obu-masakage',
  'obu-toramasa', 'oda-nobunaga', 'oda-nobutada', 'okabe-motonobu', 'oyamada-nobushige', 'rokkaku-yoshiharu',
  'rokkaku-yoshikata', 'saigusa-masasada', 'saito-tatsuoki', 'saito-yoshitatsu', 'sanada-nobutsuna',
  'sanada-yukitsuna', 'sanjo-fujin', 'seki-morinobu', 'sekiguchi-ujizumi', 'shindo-katamori', 'shishido-takaie',
  'tada-mitsuyori', 'takanashi-masayori', 'takeda-harunobu', 'takeda-katsuyori', 'takeda-nobukado',
  'takeda-nobushige', 'takeda-nobutoyo', 'takeda-yoshinobu', 'takenaka-shigeharu', 'tsuchiya-masatsugu',
  'udono-nagateru', 'udono-ujinaga', 'udono-ujitsugu', 'uesugi-kakizaki-kageie', 'uesugi-kenshin', 'ujiie-naomoto',
  'wakasa-takeda-nobutoyo', 'wakasa-takeda-yoshimune', 'wakebe-mitsutaka', 'wakebe-mitsuyoshi', 'yamamoto-kansuke',
  'yuchinni', 'yui-mitsutsuna',
];
const HOKURIKU_FACTIONS = [
  'hatakeyama-noto', 'shiina',
];
const HOKURIKU_ADDED_PERSONS = [
  'hatakeyama-yoshitsuna', 'cho-tsugutsura', 'yusa-tsugumitsu', 'shiina-yasutane',
];
const SHIKOKU_ADDED_PERSONS = [
  'chosokabe-kunichika', 'chosokabe-motochika', 'motoyama-shigetoki', 'aki-kunitora', 'ichijo-kanesada',
  'kono-michinobu-sakyo', 'saionji-sanekiyo', 'utsunomiya-toyotsuna', 'kagawa-yukikage',
  'miyoshi-jikkyu', 'sogo-kazumasa', 'atagi-fuyuyasu', 'miyoshi-yoshitsugu',
];

const KYUSHU_FACTIONS = [
  'shimazu', 'shimazu-hoshu', 'hongo', 'kimotsuki', 'sagara',
  'otomo', 'munakata', 'ryuzoji', 'omura', 'matsura',
] as const;
const KYUSHU_PERSONS = [
  'shimazu-takahisa', 'shimazu-yoshihisa', 'shimazu-yoshihiro', 'shimazu-tadayoshi', 'shimazu-tadamasa',
  'shimazu-tadachika', 'hongo-tokihisa', 'kimotsuki-kanetsugu', 'sagara-yoshihi', 'otomo-yoshishige',
  'bekki-akitsura', 'munakata-ujisada', 'ryuzoji-takanobu', 'nabeshima-naoshige', 'omura-sumitada',
  'matsura-takanobu',
] as const;

describe('全国の仮置き（Issue #127）', () => {
  it('新しい地域は38件で、支配者ありは4件、無支配は34件', () => {
    expect(STUB_REGIONS).toHaveLength(38);
    expect(new Set(STUB_REGIONS).size).toBe(38);
    for (const id of STUB_REGIONS) expect(world.regions, id).toHaveProperty(id);
    const owned = STUB_REGIONS.filter((id) => world.regions[id].controller !== null);
    expect(Object.fromEntries(owned.map((id) => [id, world.regions[id].controller]))).toEqual(CONTROLLERS);
    expect(STUB_REGIONS.length - owned.length).toBe(34);
  });

  it('資源・地形は全地域で同じテンプレート値（basis=model）で、全38地域に provisional: true と appraised_kokudaka が付き、峠・川の障害は置かない', () => {
    for (const id of STUB_REGIONS) {
      const { controller: _c, neighbors: _n, crossings, appraised_kokudaka: ak, ...rest } = world.regions[id];
      expect(rest, id).toEqual({
        occupier: null, occupying_campaign_id: null, occupation_months: 0, terrain: 'plain', population: 10000,
        kokudaka: 3000, devastation: 0, garrison: 500, mobilizable_troops: 200, supply_stock: 200, provisional: true,
      });
      expect(Number.isSafeInteger(ak) && ak > 0, id).toBe(true);
      if (crossings !== undefined) {
        for (const [nid, val] of Object.entries<any>(crossings)) {
          const obs = typeof val === 'object' && val !== null ? val.obstacle : val;
          expect(obs, `${id}~${nid}`).toBe('none');
        }
      }
    }
    const stubSet = new Set(STUB_REGIONS);
    for (const [id, r] of Object.entries<any>(world.regions)) {
      if (!stubSet.has(id)) expect(r, id).not.toHaveProperty('provisional');
    }
    for (const sc of Object.values(STUB_SIDECARS)) {
      expect(sc.meta).toMatchObject({ issue: 127, provisional: true, basis: 'model' });
      expect(sc.meta.note).toContain('史実の推定値ではない');
    }
  });

  it('勢力・人物は基準の全 ID 集合と四国・北陸・九州追加分の完全一致で欠落が無く、mori・amago の仮勢力契約を維持する', () => {
    expect(Object.keys(world.factions).sort()).toEqual([...BASELINE_FACTIONS, ...SHIKOKU_FACTIONS, ...HOKURIKU_FACTIONS, ...KYUSHU_FACTIONS].sort());
    expect(Object.keys(world.persons).sort()).toEqual([...BASELINE_PERSONS, ...SHIKOKU_ADDED_PERSONS, ...HOKURIKU_ADDED_PERSONS, ...KYUSHU_PERSONS].sort());
    for (const id of STUB_FACTIONS) {
      expect(world.factions[id], id).toMatchObject({
        exists: true, status: 'active', treasury_supply: 200, maintainable_troops: 0,
        exhaustion: 0, stub: { replace_with: id, schedule: [] },
      });
    }
    expect(world.relations.filter((r: any) => r.between.some((f: string) => STUB_FACTIONS.includes(f)))).toEqual([]);
  });

  it('各地域は、採用系の地点を1件以上持つ。支配者は国の地点の単一の支配候補と検証の採用に基づく（保留は入らない）', () => {
    for (const sc of Object.values(STUB_SIDECARS)) {
      for (const [id, info] of Object.entries<any>(sc.regions)) {
        const adopted = sc.places.filter((p: any) => p.placed_in === id && ADOPTED.includes(p.verdict));
        expect(adopted.length, id).toBeGreaterThan(0);
        expect(Object.values<number>(info.adopted_places).reduce((a, b) => a + b, 0), id).toBeGreaterThan(0);
        expect(info.controller, id).toBe(world.regions[id].controller);
        if (info.controller !== null) {
          const point = sc.places.find((p: any) => p.id === id);
          expect(point?.verdict, id).toSatisfy((v: string) => ADOPTED.includes(v));
          expect(Object.values(point.candidates), id).toContain(info.controller);
        }
      }
    }
  });

  it('隣接は対称で、新しい地域どうしの辺は CODH の国の接し方の表と一致する', () => {
    const stubs = new Set(STUB_REGIONS);
    for (const id of STUB_REGIONS) for (const n of world.regions[id].neighbors) expect(world.regions[n].neighbors, `${id}-${n}`).toContain(id);
    const table = new Set((adjacency.edges as { a: string; b: string }[])
      .filter((e) => stubs.has(e.a) && stubs.has(e.b)).map((e) => [e.a, e.b].sort().join('~')));
    const mine = new Set(STUB_REGIONS.flatMap((id) => world.regions[id].neighbors.filter((n: string) => stubs.has(n)).map((n: string) => [id, n].sort().join('~'))));
    expect([...mine].sort()).toEqual([...table].sort());
  });

  it('既存×新規の辺は、世界にある辺と excluded_edges（計測つき）で、国の接し方の表と過不足なく対応する', () => {
    const stubs = new Set(STUB_REGIONS);
    const mixed = Object.entries<any>(world.regions).filter(([id]) => !stubs.has(id))
      .flatMap(([id, r]) => r.neighbors.filter((n: string) => stubs.has(n)).map((n: string) => [id, n].sort().join('~')));
    const fromTable = Object.entries(STUB_NEIGHBORS).flatMap(([id, ns]) => ns.map((n) => [id, n].sort().join('~')));
    expect(mixed.sort()).toEqual(fromTable.sort());
    const excluded = Object.values(STUB_SIDECARS).flatMap((s) => s.meta.excluded_edges as any[]);
    for (const e of excluded) {
      expect(world.regions[e.a].neighbors, `${e.a}~${e.b}`).not.toContain(e.b);
      expect(world.regions[e.b].neighbors, `${e.a}~${e.b}`).not.toContain(e.a);
      expect(e.reason.length, `${e.a}~${e.b}`).toBeGreaterThan(0);
      expect(e.measured_in.length, `${e.a}~${e.b}`).toBeGreaterThan(0);
    }
    // 外した辺と世界の辺を足すと、国の接し方の表のうち既存×新規の辺になる（信濃は新しい国ごとの側の割り当てを含む）

    expect(excluded.map((e) => [e.a, e.b].sort().join('~')).sort()).toEqual([
      'echizen~kaga', 'harima~settsu_akutagawa', 'hida~shinano_south', 'kai~musashi', 'musashi~shinano_south',
      'settsu_akutagawa~tamba',
    ]);

  });
});
