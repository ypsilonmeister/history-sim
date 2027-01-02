import { describe, expect, it } from 'vitest';
import { IncidentEngine } from '../engine/incident/index.ts';
import { factionFullLabel, factionLabel } from '../engine/integration/text.ts';
import { } from '../components/WorldCompareModal';
import projections from '@data/national/map_projection.json';
import { makeProjector } from './geography.ts';
import { CHUBU_GEO } from './geography.chubu.ts';
import { NATIONAL_GEO } from './geography.regions.ts';
import regions from './generated/national-regions.json';
import { FACTIONS } from './metadata.ts';
import { DEFAULT_WORLD_ID, getWorld, initialWorldId, localizeDeviation } from './worlds.ts';

const national = () => getWorld('national_1560')!;
const dist = (a: string, b: string) => {
  const [p, q] = [NATIONAL_GEO.sites[a].display, NATIONAL_GEO.sites[b].display];
  return Math.hypot(p[0] - q[0], p[1] - q[1]);
};

describe('世界の選択', () => {
  it('既定は全国版で、未知の ID・継承プロパティは既定に落ちる', () => {
    expect(DEFAULT_WORLD_ID).toBe('national_1560_institutions');
    expect(initialWorldId('')).toBe('national_1560_institutions');
    expect(initialWorldId('?world=national_1560')).toBe('national_1560');
    expect(initialWorldId('?world=okehazama_world')).toBe('okehazama_world');
    expect(initialWorldId('?world=nowhere')).toBe('national_1560_institutions');
    expect(initialWorldId('?world=constructor')).toBe('national_1560_institutions');
    expect(getWorld('toString')).toBeUndefined();
  });
});

describe('全国版の地図', () => {
  it('全地域に拠点があり、全 campaign の起点・目標が拠点に解決できる', () => {
    const { world } = national();
    for (const id of Object.keys(world.regions)) expect(NATIONAL_GEO.sites[id], id).toBeDefined();
    // 受け入れ線は1567-12まで（#101、DESIGN.md §11-29）。延長分は走らせない。起点・目標は地域なので、上の全地域の拠点検査が延長分も覆う。
    const accepted = structuredClone(world);
    accepted.period.end = [1567, 12];
    const run = new IncidentEngine(accepted);
    run.run();
    const campaigns = run.chronicle.filter((i) => i.kind === 'invasion_launched' || i.kind === 'retreat')
      .map((i) => run.state.campaigns[i.campaign_id!]).filter(Boolean);
    for (const c of campaigns) {
      expect(NATIONAL_GEO.sites[c.origin], c.origin).toBeDefined();
      expect(NATIONAL_GEO.sites[c.target], c.target).toBeDefined();
    }
    expect(NATIONAL_GEO.sites.kawanakajima.kind).toBe('field');
  }, 30_000);

  it('全地域に領域の面がある', () => {
    for (const id of Object.keys(national().world.regions)) expect(NATIONAL_GEO.shapes[id], id).toBeDefined();
  });

  const LOCAL = ['settsu_akutagawa', 'yamato_shigisan', 'noto_nanao', 'etchu_matsukura', 'tosa_okou', 'tosa_motoyama',
    'tosa_aki', 'tosa_nakamura', 'iyo_yuzuki', 'iyo_kurose', 'iyo_jizogatake', 'sanuki_amagiri', 'sanuki_sogo', 'awa_shozui',
    'satsuma_uchijo', 'oosumi_kouyama', 'hyuga_obi', 'hyuga_miyakonojo', 'bungo_funai', 'chikuzen_gakuzan', 'hizen_saga', 'hizen_omura', 'hizen_hirado', 'higo_hitoyoshi',
    'dewa_yonezawa', 'dewa_yamagata', 'mutsu_kurokawa', 'mutsu_miharu', 'mutsu_odaka', 'mutsu_sannohe', 'dewa_hiyama', 'dewa_numadate', 'hida_hagiwara', 'buzen_myokendake', 'chikugo_takao',
    'tamba_kuroi', 'harima_tatsuno', 'bizen_tenjinyama', 'bitchu_tsurukubi', 'hoki_kawaoka',
    'izumi_kishiwada', 'kii_kameyama', 'tajima_konosumiyama', 'mimasaka_takada', 'tsushima_kaneishi', 'ise_north_kanbe', 'sado_hamochi', 'tango_fuchu', 'bingo_kannabe', 'iwami_yamabuki', 'inaba_fuse_tenjin', 'iki_tateishi', 'iga_momochi', 'oki_kounoo'];
  const NEUTRAL = ['settsu', 'yamato'];

  it('面は生成した70地域と局地拠点54件で、世界の地域と過不足なく一致し、印が後に並ぶ', () => {
    const ids = Object.keys(national().world.regions);
    expect(Object.keys(regions.shapes)).toHaveLength(70);
    expect([...Object.keys(regions.shapes), ...LOCAL].sort()).toEqual([...ids].sort());
    expect(Object.keys(NATIONAL_GEO.shapes).sort()).toEqual([...ids].sort());
    expect(Object.keys(NATIONAL_GEO.shapes).slice(-LOCAL.length).sort()).toEqual([...LOCAL].sort());
  });

  it('境界線の両端は面のある地域か地域のない国で、海で隔てられた5島以外の全地域が線を持つ', () => {
    const ids = Object.keys(national().world.regions);
    const faces = ids.filter((id) => !LOCAL.includes(id));
    const neutral = Object.keys(regions.neutral);
    expect(neutral.sort()).toEqual([...NEUTRAL].sort());
    expect(neutral.filter((id) => ids.includes(id))).toEqual([]);
    for (const { a, b } of NATIONAL_GEO.borders!) {
      for (const end of [a, b]) expect([...faces, ...neutral], `${a}~${b}`).toContain(end);
      expect(neutral.includes(a) && neutral.includes(b), `${a}~${b}`).toBe(false);
    }
    const bordered = new Set(NATIONAL_GEO.borders!.flatMap(({ a, b }) => [a, b]));
    expect(faces.filter((id) => !bordered.has(id)).sort()).toEqual(['awaji', 'iki', 'oki', 'sado', 'tsushima']);
    expect(NATIONAL_GEO.sites.tsushima_kaneishi).toMatchObject({ kind: 'area', name: '金石屋形' });
    expect(NATIONAL_GEO.sites.tango_fuchu).toMatchObject({ kind: 'area', name: '丹後府中' });
    expect(CHUBU_GEO.borders).toBeUndefined();
  });

  it('新しい面間の25辺は共有境界と一致し、局地や海を陸辺と見なさない', () => {
    const added = new Set(['izumi', 'kii', 'tajima', 'mimasaka', 'iki', 'tsushima',
      'izu', 'ise_north', 'iga', 'sado', 'oki', 'tango']);
    const faces = new Set(Object.keys(regions.shapes));
    const modeled = new Set<string>();
    for (const a of added) {
      for (const b of national().world.regions[a].neighbors) {
        if (faces.has(b)) modeled.add([a, b].sort().join('~'));
      }
    }
    const measured = NATIONAL_GEO.borders!.filter(({ a, b }) =>
      faces.has(a) && faces.has(b) && (added.has(a) || added.has(b))).map(({ a, b }) => [a, b].sort().join('~'));
    expect(measured).toHaveLength(25);
    expect([...modeled].sort()).toEqual(measured.sort());
  });

  it('拠点の表示位置は全ペア48以上離れ、地図の範囲内', () => {
    const ids = Object.keys(NATIONAL_GEO.sites);
    ids.forEach((a, i) => ids.slice(i + 1).forEach((b) => expect(dist(a, b), `${a}-${b}`).toBeGreaterThanOrEqual(48)));
    const { north, west, latUnit, lonUnit } = projections.national;
    const project = makeProjector(north, west, latUnit, lonUnit);
    for (const id of ids) {
      const { display, marker, geo } = NATIONAL_GEO.sites[id];
      expect(marker, id).toEqual(project(...geo));
      for (const [x, y] of [display, marker!]) {
        expect(x > 0 && x < NATIONAL_GEO.width && y > 0 && y < NATIONAL_GEO.viewportHeight, id).toBe(true);
      }
    }
  });

  it('中部の芥川山城は西端の実座標と図内のコールアウトを維持する', () => {
    const { north, west, latUnit, lonUnit } = projections.chubu;
    const { marker, display: [x, y], geo } = CHUBU_GEO.sites.settsu_akutagawa;
    expect(marker).toEqual(makeProjector(north, west, latUnit, lonUnit)(...geo));
    expect(marker![0]).toBeLessThan(0);
    expect(x > 0 && x < CHUBU_GEO.width && y > 0 && y < CHUBU_GEO.viewportHeight).toBe(true);
  });

  it('全勢力が色・略称を持ち、代表点がある（代替色に落ちない）', () => {
    for (const id of Object.keys(national().world.factions)) {
      expect(FACTIONS[id], id).toBeDefined();
      expect(NATIONAL_GEO.anchors[id], id).toBeDefined();
    }
    const mains = Object.keys(national().world.factions).map((id) => FACTIONS[id].main);
    expect(new Set(mains).size).toBe(mains.length);
  });
});

describe('仮勢力の表示と参照事実', () => {
  const { world } = national();
  it('仮勢力は「（仮）」付き、全国版に仮勢力は残っていない', () => {
    const withStub = {
      persons: {},
      factions: { sample: { name: '試験', stub: { replace_with: 'sample', schedule: [] } } },
    };
    expect(factionLabel('sample', withStub)).toBe('試験（仮）');
    for (const [fid, f] of Object.entries(world.factions)) {
      expect(f, fid).not.toHaveProperty('stub');
    }
    expect(factionLabel('numata', world)).toBe('沼田');
    expect(factionLabel('uesugi', world)).toBe('越後長尾');
    expect(factionFullLabel('hojo', world)).toBe('北条家');
    expect(factionLabel('takeda', world)).toBe('武田');
  });

  it('全国版の参照事実はすべて日本語ラベルを持つ', () => {
    for (const f of national().reference.reference_facts) expect(national().factLabels[f.id], f.id).toBeTruthy();
    const d = { rank: [1, 0, 18740, 'uesugi_attacked_takeda_at_kawanakajima'], title: '参照事実が未達: uesugi_attacked_takeda_at_kawanakajima', detail: '' };
    expect(localizeDeviation(d, national().factLabels).title).not.toMatch(/[a-z_]{8,}/);
  });

  it('川中島の未達の見出しは照合する期間を言う（期間外の合戦の部分一致と矛盾しない）', () => {
    const id = 'uesugi_attacked_takeda_at_kawanakajima';
    const [from, to] = national().reference.reference_facts.find((f) => f.id === id)!.params.window as number[];
    const year = Math.floor((from - 1) / 12);
    const month = (index: number) => ((index - 1) % 12) + 1;
    expect(national().factLabels[id]).toContain(`${year}年${month(from)}〜${month(to)}月`);
  });
});
