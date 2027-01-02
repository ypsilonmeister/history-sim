/** Issue #127: 全国の仮置き（令制国1つ＝地域1つ）のデータ整合（V1）。 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import takeda from '@data/national/sources/takeda.json';
import tanba from '@data/national/sources/tanba.json';
import worldData from '@data/national/world_1560.json';
import adjacency from '../../../scripts/map/national/province_adjacency.json';
import { STUB_FACTIONS, STUB_NEIGHBORS, STUB_REGIONS, STUB_SEA_EDGES, STUB_SIDECARS } from './stubs127.fixture';

const world = worldData as any;
const ADOPTED = ['採用', '注記つき採用'];
const SPLIT_LOCAL: Record<string,string> = {
  inaba_fuse_tenjin: 'inaba',
  dewa_yonezawa: 'dewa',
  dewa_yamagata: 'dewa',
  mutsu_kurokawa: 'mutsu',
  mutsu_miharu: 'mutsu',
  mutsu_odaka: 'mutsu',
  mutsu_sannohe: 'mutsu',
  dewa_hiyama: 'dewa',
  dewa_numadate: 'dewa',
  hida_hagiwara: 'hida',
  buzen_myokendake: 'buzen',
  chikugo_takao: 'chikugo',
  tamba_kuroi: 'tamba',
  harima_tatsuno: 'harima',
  bizen_tenjinyama: 'bizen',
  bitchu_tsurukubi: 'bitchu',
  hoki_kawaoka: 'hoki',

  satsuma_uchijo: 'satsuma',
  oosumi_kouyama: 'oosumi',
  hyuga_obi: 'hyuga',
  hyuga_miyakonojo: 'hyuga',
  bungo_funai: 'bungo',
  chikuzen_gakuzan: 'chikuzen',
  hizen_saga: 'hizen',
  hizen_omura: 'hizen',
  hizen_hirado: 'hizen',
  higo_hitoyoshi: 'higo',
};
/** 支配者を持つ新しい地域。G4（国の地点が単一勢力）と Issue #226 関東4家代表配置。 */
const G4_CONTROLLERS: Record<string, string> = {
  awaji: 'miyoshi',
  kazusa: 'satomi',
  awa_boso: 'satomi',
};
const KANTO_226_CONTROLLERS: Record<string, string> = {
  musashi: 'ota-iwatsuki',
  shimousa: 'chiba',
  hitachi: 'satake',
  shimotsuke: 'yuki',
};
const CONTROLLERS: Record<string, string> = {
  ...G4_CONTROLLERS,
  ...KANTO_226_CONTROLLERS,
};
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
  'miyoshi-jikkyu', 'sogo-kazumasa', 'atagi-fuyuyasu', 'miyoshi-yoshitsugu', 'kosokabe-chikayasu',
  // 2026-12-30 四国拡充（オーナー承認済み）
  'akiyama-hyogonosuke', 'ono-naoshige', 'tosa-ichijo-yasumasa', 'yoshida-shigetoshi',
];

/** 織田家臣の登録（Issue #178 の診断フォローアップ、2026-12-18）で足した人物8名。信長・信忠は基準にある。 */
const ODA_ADDED_PERSONS = [
  'shibata-katsuie', 'niwa-nagahide', 'takigawa-kazumasa', 'kinoshita-tokichiro',
  'ikeda-tsuneoki', 'mori-yoshinari', 'sakuma-nobumori', 'hayashi-hidesada',
];
/** 北条の統合（Issue #91）で足した人物15名。氏康・氏政は基準にある。 */
const HOJO_ADDED_PERSONS = [
  'hojo-ujiteru', 'hojo-genan', 'hojo-tsunashige', 'hojo-yasushige', 'zuikeiin', 'obaiin', 'matsuda-norihide',
  'toyama-tsunakage', 'tominaga-naokatsu', 'ota-yasusuke', 'ota-bungo-no-kami', 'seki-hyobu-no-jo',
  'matsuda-chikuzen-no-kami', 'naito-tsunahide', 'kano-yasumitsu',
];

const TANBA_ADDED_PERSONS = ['naito-sokatsu', 'akai-naomasa', 'akamatsu-masahide', 'uragami-munekage', 'ukita-naoie'];
/** 浅井の薄い肉入れ（Issue #264 工程2）で足した人物3名。 */
const AZAI_THIN_PERSONS = ['isono-kazumasa', 'imai-sadakiyo', 'dodo-kuranosuke'];
/** 甲信越・若狭の薄い肉入れ（Issue #264 工程2）で足した人物3名。 */
const KOSHIN_THIN_PERSONS = ['kozaki-magogoro', 'yamagata-hidemasa', 'shirai-katsutane'];
const KINKI_THIN_PERSONS = ['horie-kagetada', 'maeba-kagesada', 'kawai-yoshimune', 'igawa-mitsunobu'];
/** 松平の薄い肉入れ（Issue #264 工程2）で足した家臣5名。 */
const MATSUDAIRA_THIN_PERSONS = [
  'sakai-tadatsugu', 'ishikawa-kazumasa', 'ishikawa-ienari', 'torii-mototada', 'okubo-tadayo',
];

/** 奥羽の仮勢力8家と人物13名（Issue #94）。件数ではなく ID 一覧の完全一致で検査する。 */
const OU_FACTIONS = ['date', 'mogami', 'ashina', 'tamura', 'soma', 'nanbu', 'ando-hiyama', 'onodera'] as const;
const OU_PERSONS = [
  'date-harumune', 'date-terumune', 'date-tanemune', 'nakano-munetoki', 'endo-motonobu',
  'mogami-yoshimori', 'mogami-yoshiaki', 'ashina-moriuji', 'tamura-takaaki', 'soma-moritane',
  'nanbu-harumasa', 'ando-chikasue', 'onodera-terumichi',
  // 奥羽人物拡充（厳密な追加ID、オーナー承認済み）
  'date-kubohime', 'inawashiro-morikuni', 'kita-nobuchika',
  'oniniwa-yoshinao', 'sakenobe-sadatsuna', 'shimizu-masayoshi',
  'tamura-gessai', 'tamura-kosaisho',
] as const;

const KYUSHU_FACTIONS = [
  'shimazu', 'shimazu-hoshu', 'hongo', 'kimotsuki', 'sagara',
  'otomo', 'munakata', 'ryuzoji', 'omura', 'matsura',
] as const;
const KYUSHU_PERSONS = [
  'shimazu-takahisa', 'shimazu-yoshihisa', 'shimazu-yoshihiro', 'shimazu-tadayoshi', 'shimazu-tadamasa',
  'shimazu-tadachika', 'hongo-tokihisa', 'kimotsuki-kanetsugu', 'sagara-yoshihi', 'otomo-yoshishige',
  'bekki-akitsura', 'munakata-ujisada', 'ryuzoji-takanobu', 'nabeshima-naoshige', 'omura-sumitada',
  'matsura-takanobu',
  // 2026-12-30 九州人物拡充（正確なID集合、オーナー承認済み）
  'fukami-yorikane', 'ichibu-kageyu', 'ishimatsu-bizen',
  'kawakami-hisaaki', 'kawakami-hisazumi', 'kimotsuki-onami',
  'koshiki-takekiyo', 'koteda-yasutsune', 'nata-fujin',
  'notomi-nobukage', 'omura-tarozaemon', 'ryuzoji-naganobu',
  'sagara-higashi-danjo', 'tsuchimochi-yoritsuna', 'usuki-akitsugu',
  'yoshida-hidetoki',
] as const;
const KANTO_FACTIONS = [
  'satake', 'oda-hitachi', 'yuki', 'nasu', 'chiba',
  'nagano-minowa', 'yura', 'numata', 'ota-iwatsuki', 'narita', 'satomi',
] as const;
const KANTO_PERSONS = [
  'satake-yoshiaki', 'satake-yoshishige', 'oda-ujiharu', 'yuki-harutomo', 'nasu-suketane',
  'ozeki-takamasu', 'chiba-tanetomi', 'chiba-kunitane', 'nagano-narimasa', 'nagano-narimori',
  'yura-narishige', 'numata-akiyasu', 'ota-sukemasa', 'narita-nagayasu', 'satomi-yoshihiro',
  'hara-tanesada', 'masaki-tokishige', 'masaki-tokitaka', 'oshima-iinosuke',
  // 2026-12-30 関東3名を先行（オーナー承認、東・水谷は検証待ち）
  'senbon-suketoshi', 'teshima-takayoshi', 'yura-myoinni',
] as const;

/** 期間を1582年まで延ばす準備（Issue #448）で足した後継者。 */
const SUCCESSOR_PERSONS = [
  'uesugi-kagekatsu', 'ryuzoji-masaie', 'matsura-shigenobu', 'soma-yoshitane',
  'otomo-yoshimune', 'hongo-tadatora', 'yura-kunishige', 'nanbu-nobunao',
  'ashina-morioki', 'ota-ujisuke', 'matsudaira-nobuyasu', 'oda-moriharu',
] as const;

/** 1574〜1582年に向けた織田家臣団台帳（Issue #448・#503）で足した1558年生3名と浪人1名。 */
const ODA_1582_PERSONS = ['oda-nobukatsu', 'oda-nobutaka', 'mori-nagayoshi', 'maeda-toshiie'] as const;

/** 三法師の母（Issue #384、仮の人物）。三法師は出生の予定に置く。 */
const ODA_HEIR_PERSONS = ['sanboshi-mother'] as const;

/** Issue #102 で足した河内畠山。 */
const KINAI_FACTIONS = ['hatakeyama-kawachi'] as const;
const CHUGOKU_THIN_PERSONS = ['honjo-tsunemitsu', 'yonehara-tsunahiro', 'mimura-iechika',
  // 2026-12-30 中国拡充（オーナー承認済み）
  'kawazoe-hisamori', 'ozaki-no-tsubone', 'sugihara-morishige', 'tachihara-yukitaka',
] as const;
const KINAI_PERSONS = ['hatakeyama-takamasa'] as const;

describe('全国の仮置き（Issue #127）', () => {
  it('仮置きは31件で、支配者ありは7件、無支配は24件', () => {
    expect(STUB_REGIONS).toHaveLength(31);
    expect(new Set(STUB_REGIONS).size).toBe(31);
    for (const id of STUB_REGIONS) expect(world.regions, id).toHaveProperty(id);
    const owned = STUB_REGIONS.filter((id) => world.regions[id].controller !== null);
    expect(Object.fromEntries(owned.map((id) => [id, world.regions[id].controller]))).toEqual(CONTROLLERS);
    expect(STUB_REGIONS.length - owned.length).toBe(24);
  });

  it('資源は全域で仮値、面地形は飛騨・土佐のみ山地で、全31地域に provisional: true と appraised_kokudaka が付き、峠・川の障害は置かない', () => {
    for (const id of STUB_REGIONS) {
      const { controller: _c, neighbors: _n, crossings, appraised_kokudaka: ak, resource_bases, ...rest } = world.regions[id];
      const split = Object.values(SPLIT_LOCAL).includes(id);
      const draftBases: Record<string, string[]> = {
        shimousa: ['hara-tanesada'], kazusa: ['masaki-tokishige', 'masaki-tokitaka'],
      };
      // #264: 仮資源値と家臣拠点を混同しない。候補3件だけを個別に検査。
      expect(resource_bases, id).toEqual(draftBases[id]);
      const pct = id === 'tosa' ? 60 : split ? 90 : 100;
      expect(rest, id).toEqual({
        occupier: null, occupying_campaign_id: null, occupation_months: 0, terrain: ['hida', 'tosa'].includes(id) ? 'mountain' : 'plain',
        population: (10000 * pct) / 100, kokudaka: (3000 * pct) / 100, devastation: 0,
        garrison: (500 * pct) / 100, mobilizable_troops: (200 * pct) / 100, supply_stock: (200 * pct) / 100, provisional: true,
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
      if (!stubSet.has(id)) {
        const addedProvisional = ['izumi', 'kii', 'tajima', 'mimasaka', 'iki', 'tsushima', 'ise_north', 'iga', 'sado', 'oki', 'tango'];
        if (addedProvisional.includes(id)) expect(r.provisional, id).toBe(true);
        else expect(r, id).not.toHaveProperty('provisional');
      }
    }
    for (const sc of Object.values(STUB_SIDECARS)) {
      expect(sc.meta).toMatchObject({ issue: 127, provisional: true, basis: 'model' });
      expect(sc.meta.note).toContain('史実の推定値ではない');
    }
  });

  it('勢力・人物は基準の全 ID 集合と四国・北陸・九州・丹波・奥羽・関東・中国追加分の完全一致で欠落が無く、毛利・尼子は通常勢力に移る', () => {
    expect(Object.keys(world.factions).sort()).toEqual([...BASELINE_FACTIONS, ...SHIKOKU_FACTIONS, ...HOKURIKU_FACTIONS, ...KYUSHU_FACTIONS, ...OU_FACTIONS, ...KANTO_FACTIONS, ...KINAI_FACTIONS, 'miki', 'tajiri', 'akai', 'akamatsu-tatsuno', 'uragami', 'mimura', 'yukawa-hidaka', 'yamana-tajima', 'miura-mimasaka', 'so-tsushima', 'kanbe-ise', 'honma-hamochi', 'isshiki-tango', 'yamana-inaba', 'tateishi-iki', 'momochi-iga', 'oki-kounoo'].sort());
    expect(Object.keys(world.persons).sort()).toEqual([...BASELINE_PERSONS, ...SHIKOKU_ADDED_PERSONS, ...HOKURIKU_ADDED_PERSONS, ...KYUSHU_PERSONS, ...TANBA_ADDED_PERSONS, ...OU_PERSONS, ...KANTO_PERSONS, ...KINAI_PERSONS, ...HOJO_ADDED_PERSONS, ...ODA_ADDED_PERSONS, ...AZAI_THIN_PERSONS, ...MATSUDAIRA_THIN_PERSONS, ...KOSHIN_THIN_PERSONS, ...KINKI_THIN_PERSONS, ...CHUGOKU_THIN_PERSONS, ...SUCCESSOR_PERSONS, ...ODA_1582_PERSONS, ...ODA_HEIR_PERSONS, 'miki-yoshiyori', 'tajiri-chikatane', 'yukawa-naomitsu', 'yamana-suketoyo', 'miura-sadakatsu', 'so-yoshishige'].sort());

    expect(STUB_FACTIONS).toEqual([]);
    for (const id of ['mori', 'amago']) {
      expect(world.factions[id].stub).toBeUndefined();
      expect(world.factions[id], id).toMatchObject({
        exists: true, status: 'active', treasury_supply: 200, maintainable_troops: 0,
        exhaustion: 0,
      });
    }
    for (const id of TANBA_ADDED_PERSONS) {
      expect(['mori', 'amago'], id).not.toContain(world.persons[id].faction);
    }
    expect(world.relations.filter((r: any) => r.between.some((f: string) => ['mori', 'amago'].includes(f))))
      .toEqual([{ between: ['amago', 'mori'], kind: 'hostile' }, { between: ['mori', 'otomo'], kind: 'hostile' }]);
  });

  it('各地域は、採用系の地点を1件以上持つ。支配者は国の地点の単一の支配候補と検証の採用に基づく（保留は入らない）', () => {
    for (const sc of Object.values(STUB_SIDECARS)) {
      for (const [id, info] of Object.entries<any>(sc.regions)) {
        const adopted = sc.places.filter((p: any) => p.placed_in === id && ADOPTED.includes(p.verdict));
        expect(adopted.length, id).toBeGreaterThan(0);
        expect(Object.values<number>(info.adopted_places).reduce((a, b) => a + b, 0), id).toBeGreaterThan(0);
        expect(info.controller, id).toBe(world.regions[id].controller);
        if (info.controller !== null) {
          if (id in G4_CONTROLLERS) {
            const point = sc.places.find((p: any) => p.id === id || (p.placed_in === id && p.kind === 'province'));
            expect(point?.verdict, id).toSatisfy((v: string) => ADOPTED.includes(v));
            expect(Object.values(point.candidates), id).toContain(info.controller);
          } else {
            const backed = sc.places.some(
              (p: any) => ADOPTED.includes(p.verdict) && Object.values(p.candidates ?? {}).includes(info.controller),
            );
            expect(backed, id).toBe(true);
          }
        }
      }
    }
  });

  it('隣接は対称で、新しい地域どうしの辺は CODH の国の接し方の表と海路に一致する', () => {
    const stubs = new Set(STUB_REGIONS);
    for (const id of STUB_REGIONS) for (const n of world.regions[id].neighbors) expect(world.regions[n].neighbors, `${id}-${n}`).toContain(id);
    const table = new Set((adjacency.edges as { a: string; b: string }[])
      .filter((e) => stubs.has(e.a) && stubs.has(e.b)).map((e) => [e.a, e.b].sort().join('~')));
    const mine = new Set(STUB_REGIONS.flatMap((id) => world.regions[id].neighbors.filter((n: string) => stubs.has(n)).map((n: string) => [id, n].sort().join('~'))));
    expect([...mine].sort()).toEqual([...table, ...STUB_SEA_EDGES].sort());
  });

  it('既存×新規の辺は、世界にある辺と excluded_edges（計測つき）で、国の接し方の表と過不足なく対応する', () => {
    const stubs = new Set(STUB_REGIONS);
    const mixed = Object.entries<any>(world.regions).filter(([id]) => !stubs.has(id))
      .flatMap(([id, r]) => r.neighbors.filter((n: string) => stubs.has(n)).map((n: string) => [id, n].sort().join('~')));
    const fromTable = Object.entries(STUB_NEIGHBORS).flatMap(([id, ns]) => ns.map((n) => [id, n].sort().join('~')));
    // 九州の局地↔親の辺は歴史的な国境・経路の主張ではなく、追加された抽象的な接続。
    const promotedContacts = ['bitchu~mimasaka', 'bizen~mimasaka', 'harima~mimasaka', 'harima~tajima', 'hoki~mimasaka', 'inaba~mimasaka', 'inaba~tajima', 'tajima~tamba', 'tamba~tango'];
    expect(mixed.sort()).toEqual([...fromTable, ...promotedContacts, ...Object.entries(SPLIT_LOCAL).map(([id,p]) => [id,p].sort().join('~'))].sort());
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

/** 同一地点の圏間再利用として重複を許す地点 ID と理由（V3）。衝突改名で解消すべき別地点は入れない。 */
const ALLOWED_PLACE_ID_OVERLAPS: Record<string, { files: string[]; reason: string }> = {
  kaizu: { files: ['takeda.json', 'uesugi.json'], reason: '同一の城（信濃・海津城）の武田・上杉双方からの参照' },
  kozuki: { files: ['mori.json', 'stubs_chugoku.json', 'stubs_tanba.json', 'tanba.json'], reason: '同一の城（播磨・上月城）の W-164 既存 ID 再利用（中国側注記に明記、tanba.json と mori.json は各バッチの正本台帳）' },
  kurushima: { files: ['mori.json', 'shikoku.json', 'stubs_chugoku.json', 'stubs_shikoku.json'], reason: '同一の地点（伊予・来島）の中国・四国双方からの参照（mori.json・shikoku.json は各バッチの正本台帳）' },
  masuyama: { files: ['hokuriku.json', 'stubs_hokuriku.json', 'uesugi.json'], reason: '同一の城（越中・増山城）の北陸・上杉双方からの参照（hokuriku.json は北陸側の正本台帳）' },
  matsukura: { files: ['hokuriku.json', 'stubs_hokuriku.json', 'uesugi.json'], reason: '同一の城（越中・松倉城）の北陸・上杉双方からの参照（hokuriku.json は北陸側の正本台帳）' },
  mayabashi: { files: ['kanto.json', 'stubs_kanto.json', 'uesugi.json'], reason: '同一の城（上野・厩橋城）の関東・上杉双方からの参照（kanto.json は関東側の正本台帳）' },
  moji: { files: ['kyushu.json', 'mori.json', 'stubs_chugoku.json', 'stubs_kyushu.json'], reason: '同一の城（豊前・門司城）の中国・九州双方からの参照（mori.json・kyushu.json は各バッチの正本台帳）' },
  noshima: { files: ['mori.json', 'shikoku.json', 'stubs_chugoku.json', 'stubs_shikoku.json'], reason: '同一の地点（伊予・能島）の中国・四国双方からの参照（mori.json・shikoku.json は各バッチの正本台帳）' },
  toyama: { files: ['hokuriku.json', 'stubs_hokuriku.json', 'uesugi.json'], reason: '同一の城（越中・富山城）の北陸・上杉双方からの参照（hokuriku.json は北陸側の正本台帳）' },
};

const REPO_ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const OLD_ID_TOKEN = /(?<![a-z0-9_-])(funai|toishi)(?![a-z0-9_-])/gi;

describe('丹波・播磨・備前の地点 ID 改名と衝突検査（Issue #78・#89、V3）', () => {
  it('改名先と残す側の ID・地名・地域が設計どおり対応し、丹波側で旧 ID が残るのは draft_id だけ', () => {
    const tanbaStubPlaces = [...STUB_SIDECARS.tanba.places, ...STUB_SIDECARS.tanba.boundary_or_existing_places];
    const funaiStub = tanbaStubPlaces.find((p: any) => p.id === 'funai-tamba');
    const toishiStub = tanbaStubPlaces.find((p: any) => p.id === 'toishi-bizen');
    expect(funaiStub).toMatchObject({ id: 'funai-tamba', draft_id: 'funai', name: '船井郡', province: '丹波', placed_in: 'tamba' });
    expect(toishiStub).toMatchObject({ id: 'toishi-bizen', draft_id: 'toishi', name: '砥石城', province: '備前', placed_in: 'bizen' });
    expect(tanbaStubPlaces.some((p: any) => p.id === 'funai' || p.id === 'toishi')).toBe(false);

    // 正本台帳 tanba.json も新 ID を使い、旧 ID は draft_id だけに残す
    const tanbaCastles = (tanba as any).castles as any[];
    expect(tanbaCastles.find((c) => c.id === 'funai-tamba')).toMatchObject({
      id: 'funai-tamba', draft_id: 'funai', name: '船井郡', province: '丹波', parent_region: 'tamba',
    });
    expect(tanbaCastles.find((c) => c.id === 'toishi-bizen')).toMatchObject({
      id: 'toishi-bizen', draft_id: 'toishi', name: '砥石城', province: '備前', parent_region: 'bizen',
    });
    expect(tanbaCastles.some((c) => c.id === 'funai' || c.id === 'toishi')).toBe(false);

    // 残す側（九州の府内・武田の戸石城）は維持する
    expect(STUB_SIDECARS.kyushu.places.find((p: any) => p.id === 'funai-bungo')).toMatchObject({
      id: 'funai-bungo', name: '府内', province: '豊後', placed_in: 'bungo',
    });
    expect((takeda.castles as any[]).find((c) => c.id === 'toishi')).toMatchObject({
      id: 'toishi', name: '戸石城', parent_region: 'shinano_south',
    });

    // stubs_tanba.json と tanba.json のうち旧 ID が残ってよいのは原本照合用の draft_id だけ
    const strippedStub = structuredClone(STUB_SIDECARS.tanba);
    for (const p of [...strippedStub.places, ...strippedStub.boundary_or_existing_places]) {
      if (p.id === 'funai-tamba' || p.id === 'toishi-bizen') delete p.draft_id;
    }
    expect(JSON.stringify(strippedStub).match(OLD_ID_TOKEN)).toBeNull();

    const strippedLedger = structuredClone(tanba as any);
    for (const c of strippedLedger.castles) {
      if (c.id === 'funai-tamba' || c.id === 'toishi-bizen') delete c.draft_id;
    }
    for (const r of strippedLedger.meta.id_renames) delete r.draft_id;
    expect(JSON.stringify(strippedLedger).match(OLD_ID_TOKEN)).toBeNull();
  });

  it('stubs_tanba.json と正本台帳 tanba.json の地点35件が1対1対応し、種別変更の差が明示どおり', () => {
    const stubPlaces = [...STUB_SIDECARS.tanba.places, ...STUB_SIDECARS.tanba.boundary_or_existing_places];
    const ledgerPlaces = (tanba as any).castles as any[];
    expect(stubPlaces.map((p: any) => p.id).sort()).toEqual(ledgerPlaces.map((p) => p.id).sort());
    const verdictMap: Record<string, string> = { 採用: 'adopted', 注記つき採用: 'adopted_with_note', 保留: 'held', 格下げ: 'downgraded' };
    const etMap: Record<string, string> = { official_summary: 'official_secondary', secondary_wiki: 'compiled', unverified: 'unverified' };
    const etDiffs: Record<string, [string, string]> = {};
    for (const sp of stubPlaces) {
      const lp = ledgerPlaces.find((p) => p.id === sp.id);
      expect(lp.verdict, sp.id).toBe(verdictMap[sp.verdict]);
      const expectedEt = etMap[sp.evidence_type];
      if (lp.evidence_type !== expectedEt) etDiffs[sp.id] = [expectedEt, lp.evidence_type];
    }
    expect(etDiffs).toEqual({
      'toishi-bizen': ['compiled', 'unverified'],
      'takayama-settsu': ['official_secondary', 'compiled'],
    });
  });

  it('世界データ・地図・辞書・トレース目標・世界線レコードに旧 ID の誤参照が無い', () => {
    const checked = [
      'data/national/world_1560.json',
      'data/national/trace_targets.json',
      'data/national/patterns.json',
      'data/national/map_sites.json',
      'data/national/reference.json',
      'docs/worldline/national_1560.md',
    ];
    for (const rel of checked) {
      const text = readFileSync(join(REPO_ROOT, rel), 'utf-8');
      expect(text.match(OLD_ID_TOKEN), rel).toBeNull();
    }
  });

  it('出典台帳全体の地点・城郭 ID の圏間重複は、理由つきの許可表と一致する', () => {
    const sourcesDir = join(REPO_ROOT, 'data/national/sources');
    const seen = new Map<string, string[]>();
    for (const file of readdirSync(sourcesDir).filter((f) => f.endsWith('.json')).sort()) {
      const doc = JSON.parse(readFileSync(join(sourcesDir, file), 'utf-8'));
      for (const key of ['places', 'boundary_or_existing_places', 'castles'] as const) {
        for (const item of doc[key] ?? []) {
          if (typeof item?.id !== 'string') continue;
          const files = seen.get(item.id) ?? [];
          files.push(file);
          seen.set(item.id, files);
        }
      }
    }
    // 同一バッチの仮置き（stubs_*.json）と正本の台帳の並存だけを除いた圏間重複を検査する
    const STUB_AND_LEDGER = [['stubs_tanba.json', 'tanba.json'], ['stubs_chugoku.json', 'mori.json'], ['stubs_hokuriku.json', 'hokuriku.json'], ['stubs_shikoku.json', 'shikoku.json'], ['stubs_kyushu.json', 'kyushu.json'], ['stubs_ou.json', 'ou.json'], ['stubs_kanto.json', 'kanto.json']];
    const overlaps = Object.fromEntries(
      [...seen.entries()]
        .filter(([, files]) => files.length > 1 && !(files.length === 2 && STUB_AND_LEDGER.some((pair) => pair.every((f) => files.includes(f)))))
        .map(([id, files]) => [id, files.sort()]),
    );
    const expected = Object.fromEntries(
      Object.entries(ALLOWED_PLACE_ID_OVERLAPS).map(([id, entry]) => {
        expect(entry.reason.length, id).toBeGreaterThan(0);
        return [id, [...entry.files].sort()];
      }),
    );
    expect(overlaps).toEqual(expected);
  });
});
