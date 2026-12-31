import { describe, expect, it } from 'vitest';
import { ROLE_LABELS } from '../data/metadata.ts';
import { CHUBU_GEO } from '../data/geography.chubu';
import { NATIONAL_GEO } from '../data/geography.regions';
import { OWARI_GEO } from '../data/geography.owari';
import { OKEHAZAMA_GEO, FACTION_ANCHOR, SITES } from '../data/geography.ts';
import { getWorld } from '../data/worlds.ts';
import type { Incident, State } from '../engine/incident/index.ts';
import { diffChronicles } from '../engine/integration/compare.ts';
import { WORLD } from '../engine/integration/world.ts';
import type { NamingReport, PatternMatch } from '../engine/naming/index.ts';
import {
  controlHistory, cutInPoint, cutInsFor, diffUntil, factionAnchor, HEIR_LABELS, heirSummary, TERRAIN_LABELS, withoutMonthShifts,
} from './incidentView.ts';

const incident = (id: string, month: number, kind: string, roles: Incident['roles'] = {}): Incident => ({
  incident_id: id, kind, month_index: month, campaign_id: null, region_id: 'owari', roles,
  causal_links: [], pre_state_ref: {}, outcome: {}, state_diffs: [], rng_traces: [],
});
const match = (over: Partial<PatternMatch>): PatternMatch => ({
  match_id: 'm1', display_name: '合成の戦い', primary_incident_id: 'a', candidate_incident_ids: ['a', 'b'],
  status: 'exact', resolution_state: 'accepted', diffs: [], ...over,
} as PatternMatch);
const source = (chronicle: Incident[], matches: PatternMatch[]) =>
  ({ chronicle, state: WORLD, namingReport: { matches } as NamingReport });

const chronicle = [
  incident('a', 10, 'battle'),
  incident('b', 11, 'person_died', { person: 'imagawa-yoshimoto' }),
  incident('c', 11, 'control_changed'),
  incident('d', 11, 'battle'),
  incident('e', 11, 'invasion_launched'),
];

describe('cutInsFor', () => {
  it('複数月にまたがる命名は最も遅い月に1回だけ出し、構成する出来事は無名に入れない', () => {
    const run = source(chronicle, [match({})]);
    expect(cutInsFor(run, 10)).toStrictEqual([]);
    const cards = cutInsFor(run, 11);
    expect(cards.map((c) => c.type)).toStrictEqual(['exact', 'unnamed']);
    expect(cards[0]).toMatchObject({ title: '合成の戦い', fallen: ['imagawa-yoshimoto'] });
    // 同じ月の無名は1枚にまとめ、大事件でない出陣は含めない
    expect(cards[1]).toMatchObject({ events: [{ id: 'c' }, { id: 'd' }] });
  });

  it.each([['contested', '競合'], ['deferred', '判定保留']] as const)('%s は命名カードを出さず注記する', (state, note) => {
    const run = source(chronicle, [match({ resolution_state: state, primary_incident_id: 'd', candidate_incident_ids: ['d'] })]);
    const cards = cutInsFor(run, 11);
    expect(cards.map((c) => c.type)).toStrictEqual(['unnamed']);
    expect(cards[0].events).toContainEqual(expect.objectContaining({ id: 'd', note }));
  });
});

describe('表示モデル', () => {
  it('独立勢力の代表点は支配地域で、支配地がなければ描かない', () => {
    const state = {
      regions: { owari: { controller: 'oda' }, mikawa: { controller: 'fac_ind_x' } },
      factions: {},
    } as unknown as State;
    expect(factionAnchor(state, 'oda')).toBe(FACTION_ANCHOR.oda.at);
    expect(factionAnchor(state, 'fac_ind_x')).toBe(SITES.mikawa.display);
    expect(factionAnchor(state, 'fac_ind_y')).toBeNull();
  });

  it('無領・庇護者なしは固定アンカーがあっても null、別領地があればその位置', () => {
    const landless = {
      regions: { owari: { controller: 'saito' }, mikawa: { controller: 'saito' } },
      factions: { oda: { exists: true } },
    } as unknown as State;
    expect(factionAnchor(landless, 'oda')).toBeNull();

    const moved = {
      regions: { owari: { controller: 'saito' }, mino: { controller: 'oda' } },
      factions: { oda: { exists: true } },
    } as unknown as State;
    expect(factionAnchor(moved, 'oda')).toBe(SITES.mino.display);
  });

  it('従属する無領勢力は宗主が本拠を持つ間は固定位置、失えば宗主の位置、宗主も無領なら null', () => {
    const base = {
      factions: {
        imagawa: { exists: true },
        matsudaira: { exists: true, overlord: 'imagawa', home_region: 'mikawa' },
      },
    };
    const withHome = {
      ...base,
      regions: { suruga: { controller: 'imagawa' }, mikawa: { controller: 'imagawa' } },
    } as unknown as State;
    expect(factionAnchor(withHome, 'matsudaira', CHUBU_GEO)).toBe(CHUBU_GEO.anchors.matsudaira.at);
    expect(factionAnchor(withHome, 'matsudaira', NATIONAL_GEO)).toBe(NATIONAL_GEO.anchors.matsudaira.at);

    const lostHome = {
      ...base,
      regions: { suruga: { controller: 'imagawa' }, mikawa: { controller: 'oda' } },
    } as unknown as State;
    expect(factionAnchor(lostHome, 'matsudaira', CHUBU_GEO)).toBe(CHUBU_GEO.anchors.imagawa.at);

    const bothLandless = {
      ...base,
      regions: { suruga: { controller: 'oda' }, mikawa: { controller: 'oda' } },
    } as unknown as State;
    expect(factionAnchor(bothLandless, 'matsudaira', CHUBU_GEO)).toBeNull();
  });

  it('名義の家は寄寓先の支配と変更に追随する', () => {
    const atKiyosu = {
      regions: { kiyosu: { controller: 'oda_yamato' }, nagoya: { controller: 'oda' } },
      factions: {
        oda: { exists: true },
        oda_yamato: { exists: true },
        shiba: { exists: true, nominal_house: { host: 'oda_yamato', lean_to: null, lean: 0 } },
      },
    } as unknown as State;
    expect(factionAnchor(atKiyosu, 'shiba', OWARI_GEO)).toBe(OWARI_GEO.anchors.shiba.at);

    const hostedByOda = {
      ...atKiyosu,
      factions: {
        ...atKiyosu.factions,
        shiba: { exists: true, nominal_house: { host: 'oda', lean_to: null, lean: 0 } },
      },
    } as unknown as State;
    expect(factionAnchor(hostedByOda, 'shiba', OWARI_GEO)).toBe(OWARI_GEO.anchors.oda.at);

    const noHost = {
      ...atKiyosu,
      factions: {
        ...atKiyosu.factions,
        shiba: { exists: true, nominal_house: { host: null, lean_to: null, lean: 0 } },
      },
    } as unknown as State;
    expect(factionAnchor(noHost, 'shiba', OWARI_GEO)).toBeNull();
  });

  it('全 GeoSet で固定アンカーの地域が対応世界の地域と地図拠点の両方にある', () => {
    const checks = [
      { name: 'okehazama', geo: OKEHAZAMA_GEO, world: getWorld('okehazama_world')!.world },
      { name: 'owari', geo: OWARI_GEO, world: getWorld('owari_1552')!.world },
      { name: 'chubu', geo: CHUBU_GEO, world: getWorld('national_1560')!.world },
      { name: 'national', geo: NATIONAL_GEO, world: getWorld('national_1560')!.world },
    ];
    for (const { name, geo, world } of checks) {
      for (const [fid, anchor] of Object.entries(geo.anchors)) {
        expect(world.regions[anchor.region], `${name}:${fid} region in world`).toBeDefined();
        expect(geo.sites[anchor.region], `${name}:${fid} region in geo.sites`).toBeDefined();
      }
    }
  });

  it('世界データとエンジンが設定する値に日本語ラベルがある', () => {
    const roles = [...Object.values(WORLD.persons).map((p) => p.role),
      'head', 'retainer', 'former_head', 'deceased', 'de_facto_leader', 'house_authority', 'exiled'];
    const heirs = [...Object.values(WORLD.factions).map((f) => f.heir_status), 'known', 'partial', 'unknown', 'none'];
    const terrains = [...Object.values(WORLD.regions).map((r) => r.terrain), 'plain', 'hill', 'mountain', 'fort'];
    expect(roles.filter((r) => !ROLE_LABELS[r])).toStrictEqual([]);
    expect(heirs.filter((h) => !HEIR_LABELS[h])).toStrictEqual([]);
    expect(terrains.filter((t) => !TERRAIN_LABELS[t])).toStrictEqual([]);
  });

  it('差と支配の移り変わりは表示月まで', () => {
    const moved = { ...incident('f', 12, 'control_changed'), state_diffs: [{ path: 'regions.owari.controller', before: 'oda', after: 'imagawa' }] };
    expect(controlHistory([moved], 'owari', 11)).toStrictEqual([]);
    expect(controlHistory([moved], 'owari', 12)).toMatchObject([{ from: 'oda', to: 'imagawa' }]);
    const diff = diffChronicles({ chronicle: [], namingReport: null }, { chronicle, namingReport: null });
    expect(diffUntil(diff, 10).added.map((i) => i.incident_id)).toStrictEqual(['a']);
  });
});

it('完全一致は地点の印、次に地域の拠点を使う', () => {
  const [exact, unnamed] = cutInsFor(source(chronicle, [match({ pattern_id: 'pat-1560-okehazama' })]), 11);
  if (exact.type !== 'exact') throw new Error('完全一致の fixture が必要');
  expect(cutInPoint(exact, NATIONAL_GEO)).toEqual(NATIONAL_GEO.sites.okehazama.marker);
  expect(cutInPoint(exact, OKEHAZAMA_GEO)).toEqual(SITES.okehazama.display);
  const moribe = { ...exact, patternId: 'pat-1561-moribe', region: 'mino' };
  expect(cutInPoint(moribe, NATIONAL_GEO)).toEqual(NATIONAL_GEO.sites.mino.marker);
  expect(cutInPoint({ ...moribe, region: null }, NATIONAL_GEO)).toBeNull();
  expect(cutInPoint({ ...exact, type: 'partial' }, NATIONAL_GEO)).toBeNull();
  expect(cutInPoint(unnamed, NATIONAL_GEO)).toBeNull();
});

it('違いの一覧は、断絶・死亡の時期がずれただけのものを落とす', () => {
  const world = (exists: Record<string, boolean>, alive: Record<string, boolean>) => ({
    factions: Object.fromEntries(Object.entries(exists).map(([k, v]) => [k, { exists: v }])),
    persons: Object.fromEntries(Object.entries(alive).map(([k, v]) => [k, { alive: v }])),
  }) as unknown as State;
  // imagawa と yoshimoto は両方の世界で失われ、月だけが違う。child は片方の世界にしかいない
  const base = world({ imagawa: false, takeda: true }, { yoshimoto: false, shingen: true });
  const now = world({ imagawa: false, takeda: false }, { yoshimoto: false, shingen: false, child: true });
  const changed = { regions: ['suruga'], factions: ['imagawa', 'takeda'], persons: ['child', 'shingen', 'yoshimoto'] };
  expect(withoutMonthShifts(changed, base, now))
    .toStrictEqual({ regions: ['suruga'], factions: ['takeda'], persons: ['shingen'] });
});

describe('後継の表示', () => {
  const state = (faction: object, persons: Record<string, object> = {}) => ({
    factions: { f: { exists: true, head: 'head', heir_status: 'known', heirs: [], ...faction } },
    persons: {
      head: { alive: true, faction: 'f' }, son: { alive: true, faction: 'f' },
      dead: { alive: false, faction: 'f' }, away: { alive: true, faction: 'g' }, ...persons,
    },
  }) as unknown as Pick<State, 'factions' | 'persons'>;

  it('当主になった人、死者、他家にいる人は後継に出さない', () => {
    expect(heirSummary(state({ heirs: ['head', 'dead', 'away', 'son'] }), 'f'))
      .toStrictEqual({ label: '決まっている', heirs: ['son'] });
  });

  it('跡を継げる人が残らないときは「決まっている」と言わない', () => {
    expect(heirSummary(state({ heirs: ['head'] }), 'f')).toStrictEqual({ label: '未定', heirs: [] });
    expect(heirSummary(state({ heirs: ['head'], heir_status: 'partial' }), 'f')).toStrictEqual({ label: '不明', heirs: [] });
    expect(heirSummary(state({ heir_status: 'none' }), 'f')).toStrictEqual({ label: 'なし', heirs: [] });
  });

  it('断絶した家は後継を出さない', () => {
    expect(heirSummary(state({ exists: false, head: null, heirs: ['son'] }), 'f')).toBeNull();
  });
});
