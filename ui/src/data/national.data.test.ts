/** 全国版の第1単位（Issue #46、DESIGN.md §11-19）のデータ整合と、4軸ゲート・予定・西進の確認。 */
import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import baseReference from '@data/integration/okehazama_reference.json';
import baseWorld from '@data/integration/okehazama_world.json';
import baseTargets from '@data/integration/trace_targets.json';
import evalExtra from '@data/national/naming_eval_cases.json';
import patternExtra from '@data/national/patterns.json';
import referenceData from '@data/national/reference.json';
import imagawa from '@data/national/sources/imagawa.json';
import matsudaira from '@data/national/sources/matsudaira.json';
import hokuriku from '@data/national/sources/hokuriku.json';
import kanto from '@data/national/sources/kanto.json';
import kinai from '@data/national/sources/kinai.json';
import ise from '@data/national/sources/ise.json';
import mori from '@data/national/sources/mori.json';
import kyushu from '@data/national/sources/kyushu.json';
import omi from '@data/national/sources/omi.json';
import ou from '@data/national/sources/ou.json';
import stubsKyushu from '@data/national/sources/stubs_kyushu.json';
import stubsOu from '@data/national/sources/stubs_ou.json';
import stubsTanba from '@data/national/sources/stubs_tanba.json';
import abdication from '@data/national/sources/abdication.json';
import background12 from '@data/national/sources/background12.json';
import successors from '@data/national/sources/successors.json';
import oda1582 from '@data/national/sources/oda_1582.json';
import odaHeirs from '@data/national/sources/oda_heirs.json';
import appraisal from '@data/national/sources/appraisal.json';
import hojo from '@data/national/sources/hojo.json';
import oda from '@data/national/sources/oda.json';
import saito from '@data/national/sources/saito.json';
import seats from '@data/national/sources/seats.json';
import shikoku from '@data/national/sources/shikoku.json';
import takeda from '@data/national/sources/takeda.json';
import tanba from '@data/national/sources/tanba.json';
import terrain from '@data/national/sources/terrain.json';
import { CHUBU_GEO } from './geography.chubu';
import { NATIONAL_GEO } from './geography.regions';
import { makeProjector } from './geography';
import { factionAnchor } from '../adapter/incidentView';
import mapSites from '@data/national/map_sites.json';
import mapProjection from '@data/national/map_projection.json';
import uesugi from '@data/national/sources/uesugi.json';
import { STUB_NEIGHBORS, STUB_REGIONS } from './stubs127.fixture';
import { compareTraceRuns, type GateRunRow } from '../../scripts/compare-trace-runs';
import targetData from '@data/national/trace_targets.json';
import worldData from '@data/national/world_1560.json';
import patternBase from '@data/patterns/s0_patterns.json';
import { IncidentEngine, monthIndex, validateInvariants, type State } from '../engine/incident/index';
import { evaluateHeirs } from '../engine/incident/lineage';
import { freeCommanders } from '../engine/incident/state';
import { routeOf } from '../engine/incident/terrain';
import { buildRegistry, mergePatternData } from '../engine/naming/index';
import { mergeEvalCases } from '../engine/integration/gates';
import { } from '../engine/integration/referenceFacts';
import { } from '../engine/integration/trace';

const world = worldData as any;
/**
 * 後継者の束（#448、sources/successors.json）を除いた盤面。
 * 地域ごとの配置一覧は束より前の判定なので、こちらと照合する。束そのものは successors.data.test.ts が照合する。
 */
const SUCCESSOR_IDS = new Set(successors.records.filter((r) => r.kind === 'person').map((r) => r.id));
const worldBeforeSuccessors = structuredClone(world);
for (const id of SUCCESSOR_IDS) {
  delete worldBeforeSuccessors.persons[id];
  delete worldBeforeSuccessors.lineage.parentage[id];
}
worldBeforeSuccessors.lineage.memberships = world.lineage.memberships.filter((m: any) => !SUCCESSOR_IDS.has(m.person));
const base = baseWorld as any;
const CHUGOKU_ACTIVE_REGIONS = ['aki', 'suo', 'nagato', 'izumo', 'iwami', 'bingo'];
const SIDECARS = [takeda, uesugi, hojo, saito, imagawa, ise, omi, kinai, tanba, mori, kyushu, shikoku, hokuriku, ou, kanto, oda, matsudaira, background12, successors, oda1582, odaHeirs] as any[];
/** つむぎの判定案と裁定を反映したサイドカー。上杉は W-173 の判定を反映済み（Issue #87）。北条は未判定（not_reviewed_here）。 */
const REVIEWED = [takeda, uesugi, hojo, saito, imagawa, ise, omi, kinai, tanba, mori, kyushu, shikoku, hokuriku, ou, kanto, oda, matsudaira, background12, successors, oda1582, odaHeirs] as any[];
/** 上野は Issue #159（2026-12-16 裁定、R-07）で西・北・東の3地域に分けた。 */
const BACKGROUND_FACES = ['izumi', 'kii', 'tajima', 'mimasaka', 'iki', 'tsushima', 'izu', 'ise_north', 'iga', 'sado', 'oki', 'tango'];
const BACKGROUND_LOCAL = ['izumi_kishiwada', 'kii_kameyama', 'tajima_konosumiyama', 'mimasaka_takada', 'tsushima_kaneishi', 'ise_north_kanbe', 'sado_hamochi', 'tango_fuchu', 'iga_momochi', 'oki_kounoo'];
const NEW_REGIONS = ['kai', 'shinano_south', 'shinano_north', 'echigo', 'kozuke_west', 'kozuke_north', 'kozuke_east', 'sagami'];
const OMI_REGIONS = ['omi_north', 'omi_south', 'echizen', 'wakasa'];
const SHIKOKU_LOCAL_REGIONS = [
  'tosa_okou', 'tosa_motoyama', 'tosa_aki', 'tosa_nakamura',
  'iyo_yuzuki', 'iyo_kurose', 'iyo_jizogatake',
  'sanuki_amagiri', 'sanuki_sogo', 'awa_shozui',
];
const KYUSHU_LOCAL = [
  ['satsuma_uchijo', 'satsuma', 'shimazu', 'kagoshima-uchijo'],
  ['oosumi_kouyama', 'oosumi', 'kimotsuki', 'kouyama'],
  ['hyuga_obi', 'hyuga', 'shimazu-hoshu', 'obi'],
  ['hyuga_miyakonojo', 'hyuga', 'hongo', 'miyakonojo'],
  ['bungo_funai', 'bungo', 'otomo', 'funai-bungo'],
  ['chikuzen_gakuzan', 'chikuzen', 'munakata', 'gakuzan'],
  ['hizen_saga', 'hizen', 'ryuzoji', 'saga'],
  ['hizen_omura', 'hizen', 'omura', 'omura'],
  ['hizen_hirado', 'hizen', 'matsura', 'hirado'],
  ['higo_hitoyoshi', 'higo', 'sagara', 'hitoyoshi'],
] as const;
const KYUSHU_LOCAL_REGIONS = KYUSHU_LOCAL.map(([id]) => id);
const OU_LOCAL = [
  ['dewa_yonezawa', 'dewa', 'date', 'yonezawa'],
  ['dewa_yamagata', 'dewa', 'mogami', 'yamagata'],
  ['mutsu_kurokawa', 'mutsu', 'ashina', 'kurokawa-aizu'],
  ['mutsu_miharu', 'mutsu', 'tamura', 'miharu'],
  ['mutsu_odaka', 'mutsu', 'soma', 'odaka'],
  ['mutsu_sannohe', 'mutsu', 'nanbu', 'sannohe'],
  ['dewa_hiyama', 'dewa', 'ando-hiyama', 'hiyama'],
  ['dewa_numadate', 'dewa', 'onodera', 'numadate'],
] as const;
const OU_LOCAL_REGIONS = OU_LOCAL.map(([id]) => id);
const SHIKOKU_STUB_FACTIONS = [
  'chosokabe', 'motoyama', 'aki-tosa', 'tosa-ichijo', 'kono', 'saionji-iyo', 'utsunomiya-iyo', 'kagawa-sanuki',
];
const NEW_FACTIONS = ['takeda', 'uesugi', 'hojo'];
const STATS = ['ambition', 'intellect', 'leadership', 'loyalty', 'politics', 'valor'];
/** 斎藤の既存2名は縦切りと同じ人物だが、判定の記録は saito.json にある */
const saitoRoster = Object.fromEntries(['saito-yoshitatsu', 'saito-tatsuoki'].map((id) => [id, true]));
/** 上杉の仮勢力の予定だった出来事の記録。世界には置かず、史料の記録として残す（§11-59）。 */
const SCHEDULE = (uesugi.records as any[]).filter((r) => r.kind === 'schedule');

describe('全国版のデータ整合', () => {
  it('不変条件・隣接の対称性・ID 参照・能力値', () => {
    expect(() => validateInvariants(structuredClone(world) as State)).not.toThrow();
    for (const [id, r] of Object.entries<any>(world.regions)) {
      for (const n of r.neighbors) expect(world.regions[n].neighbors, `${id}-${n}`).toContain(id);
    }
    for (const [id, p] of Object.entries<any>(world.persons)) {
      if (p.faction === null) {
        expect(p.role, id).toBe('ronin');
        expect(Object.keys(world.regions), id).toContain(p.location);
      } else {
        expect(Object.keys(world.factions), id).toContain(p.faction);
      }
      expect(Object.keys(p.stats).sort(), id).toEqual(STATS);
      for (const v of Object.values<number>(p.stats)) expect(v >= 0 && v <= 100, id).toBe(true);
      // 没年は世界に入れない（読むと台本になる）
      expect(Object.keys(p).filter((k) => /died|death|life_history/.test(k)), id).toEqual([]);
    }
    const ids = [
      ...Object.values<any>(world.factions).flatMap((f) => [f.head, ...f.heirs]),
      ...world.lineage.memberships.map((m: any) => m.person),
      ...world.lineage.unions.flatMap((u: any) => [u.a, u.b]),
      ...Object.entries<any>(world.lineage.parentage).flatMap(([child, p]) => [child, p.father, p.mother]),
    ].filter((v) => v !== null);
    for (const id of ids) expect(Object.keys(world.persons)).toContain(id);
  });

  it('既存の4勢力・人物・4地域は縦切りと同じで、裁定2と追加の隣接・関係を反映する', () => {
    for (const section of ['factions', 'persons'] as const) {
      for (const [id, value] of Object.entries<any>(base[section])) {
        // 義龍の生年は食い違う出典（1527／1529）のどちらも選ばず外した（Issue #59、§11-22）
        let expected = id === 'saito-yoshitatsu' ? (({ birth_month: _b, ...rest }) => rest)(value) : value;
        if (id === 'imagawa') expected = {
          ...value, head: 'imagawa-ujizane', de_facto_leader: 'imagawa-yoshimoto', heirs: [], heir_status: 'partial',
        };
        if (id === 'imagawa-yoshimoto') expected = { ...value, role: 'de_facto_leader' };
        if (id === 'imagawa-ujizane') expected = { ...value, role: 'head' };
        // 龍興は全国版で heir に揃える（Issue #78 の裁定）
        if (id === 'saito-tatsuoki') expected = { ...value, role: 'heir' };
        // Issue #254: 義龍の継承月（天文23年3月）は全国版にだけ置く
        if (section === 'factions' && id === 'saito') expected = { ...value, head_changed_month: 1554 * 12 + 3 };
        // Issue #32（§11-106）: 本領は全国版にだけ置く
        const seat = section === 'factions' && seats.records.find((r) => r.faction === id);
        if (seat) expected = { ...expected, seat_region: seat.region };
        expect(world[section][id], id).toEqual(expected);
      }
    }
    // 美濃―南近江の辺は2026-12-19に追加（関ヶ原の接境。§11-67）
    const added: Record<string, string[]> = { suruga: ['kai', 'sagami', 'izu'], owari: ['ise_north'], mikawa: ['shinano_south'], mino: ['shinano_south', ...STUB_NEIGHBORS.mino, 'omi_south', 'ise_north'] };
    for (const [id, r] of Object.entries<any>(base.regions)) {
      const { crossings: _c, resource_bases: _rb, appraised_kokudaka: _ak, ...own } = world.regions[id];
      expect(own, id).toEqual({ ...r, neighbors: [...r.neighbors, ...(added[id] ?? [])] });
      if (id === 'mino') expect(world.regions[id].resource_bases).toEqual(['ando-morinari', 'inaba-yoshimichi']);
      // 尾張・駿河・三河の拠点は Issue #264 工程2。記録との一致は専用の検査で見る
    }
    expect(world.relations.slice(0, base.relations.length)).toEqual(base.relations);
    expect(world.period.start).toEqual(base.period.start);
    expect(world.period.end).toEqual([1582, 6]);
    const { month } = (referenceData as any).final_state;
    const at = (m: number[]) => m[0] * 12 + m[1];
    expect(at(month)).toBeGreaterThanOrEqual(at(world.period.start));
    expect(at(month)).toBeLessThanOrEqual(at(world.period.end));
  });

  it('新規12地域の資源は同じ1組', () => {
    for (const id of [...NEW_REGIONS, ...OMI_REGIONS]) {
      const { controller: _c, neighbors: _n, terrain: _t, crossings: _x, snow_edges: _s, appraised_kokudaka: _ak, resource_bases: _rb, ...resources } = world.regions[id];
      expect(resources, id).toEqual({
        occupier: null, occupying_campaign_id: null, occupation_months: 0, population: 10000, kokudaka: 3000,
        devastation: 0, garrison: 500, mobilizable_troops: 200, supply_stock: 200,
      });
    }
  });

  it('追加した人物・地域・勢力・予定にサイドカーがあり、確認済みの種別は閲覧した出典を持つ', () => {
    const records = SIDECARS.flatMap((s) => s.records);
    const has = (kind: string, id: string) => records.some((r) => r.kind === kind && r.id === id);
    // 縦切りに無い人物はすべてサイドカーを持つ（斎藤の追加分を含む）
    for (const id of Object.keys(world.persons)) {
      if (!(id in base.persons) || (id in saitoRoster)) expect(has('person', id), id).toBe(true);
    }
    for (const id of [...NEW_REGIONS, 'settsu_akutagawa', 'yamato_shigisan', ...SHIKOKU_LOCAL_REGIONS, 'noto_nanao', 'etchu_matsukura']) expect(has('region', id), id).toBe(true);
    for (const id of [...NEW_FACTIONS, 'miyoshi', ...SHIKOKU_STUB_FACTIONS, 'hatakeyama-noto', 'shiina']) expect(has('faction', id), id).toBe(true);
    for (const entry of SCHEDULE) expect(has('schedule', entry.id), entry.id).toBe(true);
    for (const sidecar of SIDECARS) {
      for (const r of [...sidecar.records, ...(sidecar.castles ?? [])]) {
        // 判定済みのサイドカーだけが採用の印を持つ。未判定の仮勢力には付けない
        expect(REVIEWED.includes(sidecar) ? ['adopted', 'adopted_with_note', 'downgraded', 'held', 'not_applicable']
          : ['not_reviewed_here', 'held'], r.id).toContain(r.verdict);
        const sources = r.source_ids.map((id: string) => sidecar.sources.find((s: any) => s.id === id));
        for (const s of sources) expect(s, r.id).toBeDefined();
        if (r.evidence_type === 'official_secondary' || r.evidence_type === 'compiled') {
          expect(sources.some((s: any) => s.access === 'viewed' && s.evidence_type === r.evidence_type), r.id).toBe(true);
        }
        if (r.evidence_type === 'compiled') expect(r.confidence, r.id).not.toBe('confirmed');
      }
    }
  });

  it('エンジンが読む生年は、閲覧した Wikipedia 以外の出典を持つ（2026-12-09 裁定）', () => {
    for (const sidecar of SIDECARS) {
      for (const r of sidecar.records) {
        if (r.kind !== 'person' || (world.persons[r.id]?.birth_month ?? null) === null) continue;
        const independent = sidecar.sources.filter((s: any) => r.source_ids.includes(s.id)
          && s.access === 'viewed' && !s.url.includes('wikipedia.org'));
        expect(independent.length, r.id).toBeGreaterThan(0);
      }
    }
  });

  it('武田の判定案と裁定を反映し、格下げ・保留は確度を下げる', () => {
    const records = [...takeda.records, ...takeda.castles] as any[];
    const count = (kind: string) => records.filter((r) => r.kind === kind)
      .reduce<Record<string, number>>((n, r) => ({ ...n, [r.verdict]: (n[r.verdict] ?? 0) + 1 }), {});
    expect(count('person')).toEqual({ adopted: 1, adopted_with_note: 6, downgraded: 2, held: 17 });
    const claims = (verdict: string) => records.filter((r) => r.verdict === verdict && r.kind !== 'stats')
      .map((r) => r.claim_id);
    expect(claims('downgraded').sort()).toEqual(['T-G16', 'T-P10', 'T-P11']);
    for (const r of records) {
      expect(['official_secondary', 'compiled', 'unverified', 'model'], r.id).toContain(r.evidence_type);
      expect(r.basis, r.id).toBeTruthy();
      if (r.verdict === 'adopted_with_note') expect(r.note, r.id).toBeTruthy();
      if (r.verdict === 'downgraded' || r.verdict === 'held') {
        expect(r.confidence, r.claim_id).toBe(r.claim_id === 'T-P15' ? 'tradition' : null);
      }
    }
  });

  it('参照データと目標は縦切りの項目をすべて含む', () => {
    const reference = referenceData as any;
    const original = baseReference as any;
    const authorityFact = {
      id: 'ujizane_received_imagawa_authority',
      check_type: 'authority_transfer_after_death',
      ref: 'yoshimoto_died_in_owari_battle',
      params: { faction: 'imagawa', predecessor: 'imagawa-yoshimoto', successor: 'imagawa-ujizane' },
    };
    const oldId = 'ujizane_succeeded_imagawa';
    expect(original.reference_facts.filter((f: { id: string }) => f.id === oldId)).toHaveLength(1);
    expect(reference.reference_facts.filter((f: { id: string }) => f.id === oldId)).toEqual([]);
    expect(reference.reference_facts.filter((f: { id: string }) => f.id === authorityFact.id)).toEqual([authorityFact]);
    expect(reference.reference_facts).toEqual(expect.arrayContaining(
      original.reference_facts.map((f: { id: string }) => f.id === oldId ? authorityFact : f),
    ));
    expect(reference.historical_series).toEqual(expect.arrayContaining(original.historical_series));
    for (const [key, value] of Object.entries(original.final_state)) expect(reference.final_state[key]).toMatchObject(value as object);
    expect(reference.counterfactual_check).toEqual(original.counterfactual_check);
    expect(targetData.targets).toEqual(expect.arrayContaining(baseTargets.targets as any));
  });

  it('追加ファイルの id・辞書の衝突はエラー', () => {
    expect(() => mergeEvalCases(evalExtra, evalExtra)).toThrow(/duplicate/);
    expect(() => mergePatternData(patternBase, { dictionaries: { geography_hierarchy: { otaka: 'mino' } } }))
      .toThrow(/conflicting/);
    expect(() => buildRegistry(mergePatternData(patternExtra, patternExtra))).toThrow(/duplicate/);
  });
});

describe('上杉（越後）の本データ化（Issue #87）', () => {
  const all = [...uesugi.records, ...uesugi.castles] as any[];
  const NEW9 = ['nagao-masakage', 'naoe-kagetsuna', 'nakajo-fujisuke', 'irobe-katsunaga', 'honjo-shigenaga',
    'kitajo-takahiro', 'takanashi-masayori', 'murakami-yoshikiyo', 'kawada-nagachika'];
  const persons = uesugi.records.filter((r: any) => r.kind === 'person') as any[];
  const inWorld = Object.keys(worldBeforeSuccessors.persons).filter((id) => world.persons[id].faction === 'uesugi');

  it('world の上杉の人物は、既存2名と採用・注記つき採用の新規9名だけ', () => {
    expect(inWorld.sort()).toEqual(['uesugi-kakizaki-kageie', 'uesugi-kenshin', ...NEW9].sort());
    for (const id of NEW9) {
      const r = persons.find((p) => p.id === id);
      expect(['adopted', 'adopted_with_note'], id).toContain(r.verdict);
      if (id !== 'honjo-shigenaga') expect(world.persons[id], id).not.toHaveProperty('birth_month');
      expect(uesugi.records.some((x: any) => x.kind === 'stats' && x.id === id && x.evidence_type === 'model'), id).toBe(true);
    }
    for (const r of persons.filter((p) => ['held', 'downgraded'].includes(p.verdict) || p.in_world === false)) {
      if (r.id !== 'uesugi-kakizaki-kageie') expect(worldBeforeSuccessors.persons, r.id).not.toHaveProperty(r.id);
    }
  });

  it('判定の語彙：not_reviewed_here がなく、注記つき採用は note を持ち、格下げ・保留は確度を下げる', () => {
    for (const r of all) {
      expect(r.verdict, r.id).not.toBe('not_reviewed_here');
      if (r.verdict === 'adopted_with_note') expect(r.note, r.id).toBeTruthy();
      if (r.verdict === 'downgraded' || r.verdict === 'held') expect([null, 'tradition'], r.id).toContain(r.confidence);
    }
    const count = (v: string) => all.filter((r) => r.review === 'W-173' && r.verdict === v).length;
    // W-173 の判定は 53/53/3/29。W-230 と 2026-12-12 の裁定で柿崎景家の3件（E-P02・E-D37・E-R13）が保留から注記つき採用になった
    expect(all.filter((r) => r.upgraded_by === 'W-230').map((r) => r.claim_id).sort()).toEqual(['E-D37', 'E-R13', 'U-P02']);
    expect([count('adopted'), count('adopted_with_note'), count('downgraded'), count('held')]).toEqual([53, 56, 3, 26]);
  });

  it('W-230 と 2026-12-12 の裁定：柿崎景家は奉行で生年なし、本庄繁長は生年1540を置き、安田長秀・山本寺定長は world に無い', () => {
    expect(world.persons['uesugi-kakizaki-kageie']).toMatchObject({ faction: 'uesugi', role: 'retainer' });
    expect(world.persons['uesugi-kakizaki-kageie']).not.toHaveProperty('birth_month');
    // 本庄繁長の生年1540は 2026-12-12 の裁定で解禁。村上市の計画書（W161-S49）の本文で確認し、月は仮置き
    expect(world.persons['honjo-shigenaga'].birth_month).toBe(1540 * 12 + 1);
    expect(persons.find((r) => r.id === 'honjo-shigenaga')).toMatchObject({ month_assumed: true, source_ids: expect.arrayContaining(['W161-S49']) });
    expect(world.persons['yasuda-nagahide']).toBeUndefined();
    expect(world.persons['yamamotodera-sadanaga']).toBeUndefined();
    const adopted = (cid: string) => all.find((r) => r.claim_id === cid && r.kind !== 'stats');
    for (const cid of ['U-P02', 'E-D37', 'E-R13']) expect(adopted(cid).verdict, cid).toBe('adopted_with_note');
    expect(adopted('E-P10').alternatives.map((a: any) => a.value)).toEqual([1540, 1539]);
    expect(all.some((r) => r.source_ids?.includes('S09_irobe'))).toBe(false);
  });

  it('仮勢力の予定は世界になく、謙信の出生所属と名跡継承は分けてある', () => {
    expect(SCHEDULE.map((s) => s.id)).toEqual(['uesugi-1560-etsuzan-war', 'uesugi-1560-etsuzan', 'uesugi-1561-kawanakajima', 'uesugi-1561-kawanakajima-withdraw']);
    expect(world.factions.uesugi).not.toHaveProperty('stub');
    expect(all.some((r) => r.id === 'uesugi-1560-etsuzan-withdraw')).toBe(false);
    const memberships = world.lineage.memberships.filter((m: any) => m.person === 'uesugi-kenshin');
    expect(memberships).toEqual([
      { person: 'uesugi-kenshin', house: 'nagao-fuchu-house', kind: 'birth', from: null, to: null },
      // 月番号の整数（1561*12+4）。文字列では期間の制限が掛からない
      { person: 'uesugi-kenshin', house: 'uesugi-house', kind: 'adoption', from: 1561 * 12 + 4, to: null },
    ]);
    expect(world.factions.uesugi.house).toBe('nagao-fuchu-house');
    expect(world.factions.uesugi).toMatchObject({ heirs: [], heir_status: 'unknown' });
  });
});

describe('伊勢・志摩（Issue #79）', () => {
  it('裁定済みの11人を配置し、生年月と若年フラグを区別する', () => {
    const roster = Object.entries<any>(world.persons).filter(([, p]) => ['kitabatake', 'kuki'].includes(p.faction));
    const records = ise.records.filter((r) => r.kind === 'person');
    expect(roster.map(([id]) => id).sort()).toEqual(records.map((r) => r.id).sort());
    expect(roster).toHaveLength(11);
    expect(world.persons['kanbe-tomomori'].name).toBe('神戸友盛');
    expect(world.persons['kanbe-tomomori'].name).not.toBe('神戸具盛');
    expect(world.persons['kuki-sumitaka']).toBeUndefined();
    expect(Object.fromEntries(roster.filter(([, p]) => p.birth_month).map(([id, p]) => [id, p.birth_month]))).toEqual({
      'kitabatake-tomonori': 1528 * 12 + 1, 'kuki-yoshitaka': 1542 * 12 + 1,
    });
    expect(roster.filter(([, p]) => p.minor).map(([id]) => id)).toEqual(['kitabatake-tomofusa', 'wakebe-mitsuyoshi']);
    expect(world.factions.kitabatake).toMatchObject({
      head: 'kitabatake-tomonori', heirs: ['kitabatake-tomofusa'], heir_status: 'partial',
    });
    expect(world.factions.kuki).toMatchObject({ head: 'kuki-joryu', heirs: [], heir_status: 'unknown' });
    expect(world.lineage.memberships).toEqual(expect.arrayContaining([
      { person: 'kitabatake-tomofusa', house: 'kitabatake-house', kind: 'birth', from: null, to: null },
      { person: 'kozukuri-tomomasa', house: 'kozukuri-house', kind: 'adoption', from: null, to: null },
      { person: 'nagano-tomofuji', house: 'nagano-ise-house', kind: 'adoption', from: null, to: null },
      { person: 'wakebe-mitsuyoshi', house: 'wakebe-house', kind: 'adoption', from: null, to: null },
    ]));
  });

  it('R01〜R14 は資源量を持たず、実行区画は独立した2つの本拠に限る', () => {
    expect(ise.castles.map((r) => r.claim_id))
      .toEqual(Array.from({ length: 14 }, (_, i) => `W155-R${String(i + 1).padStart(2, '0')}`));
    for (const entry of ise.castles) expect(entry.quantities, entry.id).toEqual({});
    expect(Object.keys(world.regions).sort()).toEqual([...Object.keys(base.regions), ...NEW_REGIONS, 'ise_south', 'shima_tashiro', ...OMI_REGIONS, 'settsu_akutagawa', 'yamato_shigisan', 'yamashiro', 'kawachi', ...SHIKOKU_LOCAL_REGIONS, ...KYUSHU_LOCAL_REGIONS, ...OU_LOCAL_REGIONS, 'hida_hagiwara', 'buzen_myokendake', 'chikugo_takao', 'tamba_kuroi', 'harima_tatsuno', 'bizen_tenjinyama', 'bitchu_tsurukubi', 'hoki_kawaoka', 'bingo_kannabe', 'iwami_yamabuki', 'inaba_fuse_tenjin', 'iki_tateishi', 'noto_nanao', 'etchu_matsukura', ...CHUGOKU_ACTIVE_REGIONS, 'awa', ...STUB_REGIONS, ...BACKGROUND_FACES, ...BACKGROUND_LOCAL].sort());
    for (const [id, controller] of [['ise_south', 'kitabatake'], ['shima_tashiro', 'kuki']]) {
      const { terrain: _terrain, resource_bases: _rb, ...region } = world.regions[id];
      expect(region, id).toEqual({ controller, occupier: null, occupying_campaign_id: null, occupation_months: 0,
        neighbors: id === 'ise_south' ? ['iga', 'ise_north', 'kii'] : [], population: 0, kokudaka: 0, devastation: 0, garrison: 0, mobilizable_troops: 0, supply_stock: 0 });
      expect(world.factions[controller].treasury_supply).toBe(0);
    }
    expect(patternExtra.dictionaries.geography_hierarchy).toMatchObject({
      'tage-kitabatake-yakata': 'ise_south', 'kiriyama-ise': 'ise_south', 'tashiro-shima': 'shima_tashiro',
    });
    expect(patternExtra.dictionaries.geography_hierarchy).not.toHaveProperty('nakiri-shima');
  });
});

describe('北条・北畠・九鬼の薄い肉入れ（Issue #264 工程2）', () => {
  it('拠点は出典の採用記録と一致し、保留は世界に置かない', () => {
    const thin = [...hojo.records, ...ise.records].filter((r: any) => r.review === 'ISSUE-264') as any[];
    const bases = thin.filter((r) => r.kind === 'resource_base');
    const placed = bases.filter((r) => r.verdict === 'adopted_with_note');
    expect(placed.map((r) => `${r.region}:${r.person}`)).toEqual(['sagami', 'ise_south']
      .flatMap((id) => world.regions[id].resource_bases.map((p: string) => `${id}:${p}`)));
    const sites = [...hojo.records, ...ise.castles] as any[];
    for (const r of placed) {
      expect(r).toMatchObject({ in_world: true, basis: 'inference', share_basis: 'model' });
      expect(r.note, r.id).toContain('1560年当月');
      expect(sites.some((c) => c.id === r.castle_id && ['castle', 'locality', 'castle-region'].includes(c.kind)), r.castle_id).toBe(true);
    }
    for (const r of bases.filter((b) => b.verdict === 'held')) {
      expect(r.in_world, r.id).toBe(false);
      expect(world.regions[r.region].resource_bases ?? [], r.id).not.toContain(r.person);
    }
    expect(world.regions.shima_tashiro).not.toHaveProperty('resource_bases');
  });
});

describe('本領の根拠（Issue #32、§11-106、sources/seats.json）', () => {
  const factions = Object.entries<any>(world.factions);

  it('世界の seat_region と過不足なく一致し、当主家が支配する地域に、出典のある城館を置く', () => {
    expect(Object.fromEntries(seats.records.map((r) => [r.faction, r.region])))
      .toEqual(Object.fromEntries(factions.filter(([, f]) => 'seat_region' in f).map(([id, f]) => [id, f.seat_region])));
    const sources = new Set(seats.sources.map((s) => s.id));
    for (const r of seats.records) {
      expect((world.regions as any)[r.region].controller, r.faction).toBe(r.faction);
      expect(r.source_ids.length, r.faction).toBeGreaterThan(0);
      for (const id of r.source_ids) expect(sources.has(id), id).toBe(true);
      expect(['source', 'inference']).toContain(r.basis);
      expect(['probable', 'possible']).toContain(r.confidence);
    }
  });

  it('内応の対象になる勢力（仮でない勢力）は、seat_region か home_region のどちらか一方を持つ', () => {
    for (const [id, f] of factions) {
      if (f.stub) expect(f, id).not.toHaveProperty('seat_region');
      else expect(Number('seat_region' in f) + Number('home_region' in f), id).toBe(1);
    }
  });
});

describe('地形と経路の障害の根拠（Issue #57、sources/terrain.json）', () => {
  const records = terrain.records as any[];
  const edgeId = (a: string, b: string) => [a, b].sort().join('~');
  const obstacleOf = (v: any): string => (typeof v === 'object' && v !== null ? v.obstacle : v);
  const edges = Object.entries<any>(world.regions).flatMap(([a, r]) => Object.entries<any>(r.crossings ?? {})
    .filter(([b, v]) => a < b && obstacleOf(v) !== 'none')
    .map(([b, v]) => [edgeId(a, b), obstacleOf(v)] as const));

  it('世界の terrain・crossings がサイドカーのレコードと過不足なく一致する', () => {
    const terrains = Object.fromEntries(records.filter((r) => r.kind === 'terrain').map((r) => [r.id, r.value]));
    expect(terrains).toEqual(Object.fromEntries(Object.entries<any>(world.regions).filter(([id]) => !STUB_REGIONS.includes(id) || id === 'hida' || id === 'tosa').map(([id, r]) => [id, r.terrain])));
    const crossings = Object.fromEntries(records.filter((r) => r.kind === 'crossing').map((r) => [r.id, r.value]));
    expect(crossings).toEqual(Object.fromEntries(edges));
  });

  it('飛騨・土佐は面の推定だけを採用し、石見の丘陵案は地形入力に昇格させない（#264）', () => {
    for (const [id, refs] of [['hida', ['P264-GF-GEO', 'P264-GF-AREA']], ['tosa', ['P264-KC-RELIEF', 'P264-KC-PLAINS']]] as const) {
      expect(records.find(r => r.kind === 'terrain' && r.id === id)).toMatchObject({
        value: 'mountain', basis: 'inference', evidence_type: 'official_secondary', confidence: 'probable',
        source_ids: refs, verdict: 'adopted_with_note',
        review: { id: 'W-780', recommendation: 'adopted_with_note' },
      });
    }
    expect(records.find(r => r.kind === 'terrain_candidate' && r.id === 'iwami')).toMatchObject({
      value: 'hill', in_world: false, verdict: 'held', source_ids: ['P264-SM-IWAMI'],
      review: { id: 'W-780', recommendation: 'retention_of_hold' },
    });
    expect(records.find(r => r.kind === 'terrain' && r.id === 'iwami')).toMatchObject({ value: 'plain', basis: 'model' });
    expect(world.regions.iwami.terrain).toBe('plain');
    expect(terrain.meta.province_terrain_review).toMatchObject({
      id: 'W-780', reviewer: 'つむぎ', date: '2026-12-27',
      url: 'https://github.com/ypsilonmeister/history-sim/pull/336#issuecomment-8116702044',
    });
  });

  it('豪雪の辺（kind: snow）は世界の snow_edges と過不足なく一致し、閲覧した出典を持つ（Issue #223）', () => {
    const snow = records.filter((r) => r.kind === 'snow');
    const ids = snow.map((r) => r.id);
    expect(ids).toEqual([...ids].sort());
    const worldEdges = new Set<string>();
    for (const [a, r] of Object.entries<any>(world.regions)) {
      for (const b of r.snow_edges ?? []) {
        expect(world.regions[b].snow_edges ?? [], `${a}~${b}`).toContain(a);
        worldEdges.add([a, b].sort().join('~'));
      }
    }
    expect([...worldEdges].sort()).toEqual(snow.filter((r) => r.in_world).map((r) => r.id).sort());
    for (const r of snow) {
      expect(r.routes.length, r.id).toBeGreaterThan(0);
      expect(r.months_note, r.id).toBeTruthy();
      expect(r.source_ids.length, r.id).toBeGreaterThan(0);
    }
    const coeffs = records.filter((r) => r.kind === 'coefficient').map((r) => r.id);
    expect(coeffs).toEqual(expect.arrayContaining(['SNOW_CLOSURE_ENABLED', 'SNOW_CLOSURE_MONTHS']));
  });

  it('各レコードは basis と evidence_type を持ち、確認済みの種別は閲覧した出典を持つ', () => {
    for (const r of records) {
      expect(r.basis, r.id).toBeTruthy();
      expect(['official_secondary', 'compiled', 'unverified', 'model'], r.id).toContain(r.evidence_type);
      const sources = r.source_ids.map((id: string) => (terrain.sources as any[]).find((s) => s.id === id));
      for (const s of sources) expect(s, r.id).toBeDefined();
      if (r.evidence_type === 'official_secondary' || r.evidence_type === 'compiled') {
        expect(sources.some((s: any) => s.access === 'viewed' && s.evidence_type === r.evidence_type), r.id).toBe(true);
      }
      if (r.kind === 'coefficient') expect(r.evidence_type, r.id).toBe('model');
    }
  });

  it('段2の候補辺は根拠と判定を持ち、保留中は両方向とも接続しない', () => {
    const recordKeys = records.map((r) => `${r.kind}:${r.id}`);
    expect(new Set(recordKeys).size).toBe(recordKeys.length);
    const sourceIds = terrain.sources.map((s) => s.id);
    expect(new Set(sourceIds).size).toBe(sourceIds.length);
    for (const source of terrain.sources) {
      for (const value of [source.id, source.title, source.publisher, source.url, source.locator]) {
        expect(value.trim()).not.toBe('');
      }
      expect(['viewed', 'cited_only']).toContain(source.access);
      expect(['official_secondary', 'compiled']).toContain(source.evidence_type);
    }

    const routes = records.filter((r) => r.kind === 'route');
    expect(routes.map((r) => r.id).sort()).toEqual(['echizen~mino', 'mino~omi_north']);
    for (const route of routes) {
      expect(route.feature.trim(), route.id).not.toBe('');
      expect(route.source_ids.length, route.id).toBeGreaterThan(0);
      expect(['confirmed', 'probable', 'possible', 'tradition', null]).toContain(route.confidence);
      if (route.evidence_type === 'compiled') expect(route.confidence).not.toBe('confirmed');
      expect(route.verdict, route.id).toBe('held');
      const [a, b] = route.id.split('~');
      for (const [origin, destination] of [[a, b], [b, a]]) {
        expect(world.regions[origin].neighbors, route.id).not.toContain(destination);
        expect(world.regions[origin].crossings ?? {}, route.id).not.toHaveProperty(destination);
      }
    }
  });

  it('辺の map_feature は、中部シートに描いた河川・山地の名前か、明示の null', () => {
    const rivers = CHUBU_GEO.rivers.map((r) => r.name);
    const mountains = CHUBU_GEO.mountains.map((m) => m.name);
    for (const r of records.filter((x) => x.kind === 'crossing')) {
      expect(r, r.id).toHaveProperty('map_feature');
      if (r.map_feature !== null) expect(r.value === 'river' ? rivers : mountains, r.id).toContain(r.map_feature);
    }
  });

  it('経路の格（passage）は出典・辞書順 ID・in_world と世界の crossings が整合する（Issue #136）', () => {
    const passages = records.filter((x) => x.kind === 'passage');
    expect(passages.length).toBeGreaterThan(0);
    const inWorldIds = new Set<string>();
    for (const p of passages) {
      const [a, b] = p.id.split('~');
      expect([a, b].sort().join('~'), p.id).toBe(p.id);
      expect(['highway', 'mountain_road', 'trail', 'no_route'], p.id).toContain(p.value);
      expect(Array.isArray(p.routes) && p.routes.length > 0, p.id).toBe(true);
      expect(typeof p.season_note, p.id).toBe('string');
      expect(typeof p.in_world, p.id).toBe('boolean');
      expect(p.source_ids.length, p.id).toBeGreaterThan(0);
      expect(['confirmed', 'probable', 'possible', 'tradition', null], p.id).toContain(p.confidence);
      if (p.evidence_type === 'compiled') expect(p.confidence, p.id).not.toBe('confirmed');
      if (p.in_world) {
        inWorldIds.add(p.id);
        expect(world.regions[a].neighbors, p.id).toContain(b);
        expect(world.regions[b].neighbors, p.id).toContain(a);
        expect(routeOf(world.regions, a, b), p.id).toBe(p.value);
        expect(routeOf(world.regions, b, a), p.id).toBe(p.value);
      } else {
        expect(world.regions[a].neighbors, p.id).not.toContain(b);
        expect(world.regions[b].neighbors, p.id).not.toContain(a);
      }
    }
    // 世界に格の付いた辺はすべて in_world: true の passage レコードを持つ
    const worldRoutes = new Set<string>();
    for (const [a, r] of Object.entries<any>(world.regions)) {
      for (const [b, v] of Object.entries<any>(r.crossings ?? {})) {
        if (typeof v === 'object' && v !== null) worldRoutes.add([a, b].sort().join('~'));
      }
    }
    expect([...worldRoutes].sort()).toEqual([...inWorldIds].sort());
  });

  it('参照石高（sources/appraisal.json）は世界の appraised_kokudaka と過不足なく一致し、局地拠点には書かない（Issue #136）', () => {
    expect((appraisal.meta as any).credit).toContain('shiryobeya.com/shokuho/keicho3kokudaka.html');
    const recMap = new Map<string, any>();
    for (const rec of appraisal.records as any[]) {
      expect(recMap.has(rec.id), rec.id).toBe(false);
      recMap.set(rec.id, rec);
      expect(Number.isSafeInteger(rec.appraised_kokudaka) && rec.appraised_kokudaka > 0, rec.id).toBe(true);
      expect(rec.evidence_type, rec.id).toBe('unverified');
      expect(['inference', 'model'], rec.id).toContain(rec.basis);
      expect(rec.source_ids, rec.id).toContain('RS-1');
      expect(world.regions[rec.id].appraised_kokudaka, rec.id).toBe(rec.appraised_kokudaka);
    }
    const excluded = new Set<string>((appraisal.meta as any).excluded_local_regions);
    const unallocated = (appraisal.meta as any).unallocated_or_unlisted;
    expect(Object.keys(unallocated).sort()).toEqual(['iki', 'iki_tateishi', 'ise_north', 'ise_north_kanbe', 'tsushima', 'tsushima_kaneishi']);
    for (const [rid, r] of Object.entries<any>(world.regions)) {
      if (excluded.has(rid)) {
        expect(r, rid).not.toHaveProperty('appraised_kokudaka');
        expect(r.kokudaka, rid).toBe(0);
      } else if (Object.hasOwn(unallocated, rid)) {
        expect(r, rid).not.toHaveProperty('appraised_kokudaka');
        expect(recMap.has(rid), rid).toBe(false);
      } else {
        expect(recMap.has(rid), rid).toBe(true);
      }
    }
  });
});

describe('斎藤（美濃）の本データ化（Issue #59、DESIGN.md §11-22）', () => {
  const records = saito.records as any[];
  const all = [...records, ...(saito.castles as any[])];
  const persons = records.filter((r) => r.kind === 'person');
  const verdicts = (kinds: string[]) => all.filter((r) => kinds.includes(r.kind))
    .reduce<Record<string, number>>((n, r) => ({ ...n, [r.verdict]: (n[r.verdict] ?? 0) + 1 }), {});

  it('判定表の件数がサイドカーと一致する（入力は作業ホストの外にあるので meta にも残す）', () => {
    const counts = (saito.meta as any).counts;
    const check = (key: string, kinds: string[], expected: Record<string, number>) => {
      expect(verdicts(kinds), key).toEqual(expected);
      expect(counts[key], key).toEqual({ ...expected, total: Object.values(expected).reduce((a, b) => a + b, 0) });
    };
    check('person', ['person'], { adopted_with_note: 10, held: 18 });
    check('parentage_union_kinship', ['parentage', 'union', 'kinship'], { adopted: 1, adopted_with_note: 4, held: 5 });
    check('membership', ['membership'], { adopted_with_note: 5 });
    check('relation', ['relation'], { adopted_with_note: 4, held: 7 });
    check('region_and_castle', ['region', 'castle'], { adopted: 2, adopted_with_note: 5, held: 16, not_applicable: 1 });
    check('resource_base', ['resource_base'], { adopted_with_note: 2, held: 1 });
  });

  it('美濃の resource_bases はサイドカーの resource_base 記録と整合し、氏家は欠測のまま残す（Issue #63）', () => {
    const baseRecords = records.filter((r) => r.kind === 'resource_base');
    expect(baseRecords).toHaveLength(3);
    const adopted = baseRecords.filter((r) => r.verdict === 'adopted_with_note');
    expect(adopted.map((r) => r.person)).toEqual(world.regions.mino.resource_bases);
    for (const r of adopted) {
      expect(r.in_world).toBe(true);
      expect(r.basis).toBe('inference');
      expect(r.share_basis).toBe('model');
      expect(r.note).toContain('1560年当月の在城は未照合');
    }
    const ujiie = baseRecords.find((r) => r.person === 'ujiie-naomoto');
    expect(ujiie).toMatchObject({
      verdict: 'held', in_world: false, claim_id: 'W158-R09', basis: 'inference', share_basis: 'model', confidence: null,
    });
    expect(world.regions.mino.resource_bases).not.toContain('ujiie-naomoto');
  });

  it('世界に入れた人物は判定が採用・注記つき採用だけ。保留・故人・関係のみは名簿に無い', () => {
    const inWorld = Object.keys(world.persons).filter((id) => world.persons[id].faction === 'saito').sort();
    expect(inWorld).toEqual(persons.filter((r) => r.verdict !== 'held' && !r.outside_roster).map((r) => r.id).sort());
    for (const r of persons.filter((x) => x.verdict === 'held' || x.outside_roster)) {
      expect(world.persons, r.id).not.toHaveProperty(r.id);
    }
    for (const id of ['saito-dosan', 'kicho', 'takekoshi-naomitsu']) expect(world.persons, id).not.toHaveProperty(id);
    expect(records.find((r) => r.id === 'takekoshi-naomitsu').verdict).toBe('held');
  });

  it('世界の人物はすべて stats の記録と person の記録を持ち、没年は世界でなく life_history にある', () => {
    for (const id of Object.keys(world.persons).filter((x) => world.persons[x].faction === 'saito')) {
      expect(records.some((r) => r.kind === 'stats' && r.id === id && r.evidence_type === 'model'), id).toBe(true);
    }
    expect(records.find((r) => r.id === 'saito-dosan').life_history.death_year).toBe(1556);
  });

  it('生年の置き方は裁定どおり（義龍は置かない、龍興は1548と1547の併記、三人衆は不明）', () => {
    expect(world.persons['saito-yoshitatsu']).not.toHaveProperty('birth_month');
    expect(world.persons['saito-tatsuoki'].birth_month).toBe(1548 * 12 + 1);
    const tatsuoki = records.find((r) => r.kind === 'person' && r.id === 'saito-tatsuoki');
    expect(tatsuoki.month_assumed).toBe(true);
    expect(tatsuoki.alternatives).toEqual([{ field: 'birth_year', value: 1547, source_ids: ['W02'] }]);
    for (const id of ['ando-morinari', 'ujiie-naomoto', 'hibino-kiyozane', 'nagai-michiyasu']) {
      expect(world.persons[id], id).not.toHaveProperty('birth_month');
    }
    for (const [id, year] of [['inaba-yoshimichi', 1515], ['hineno-hironari', 1518], ['takenaka-shigeharu', 1544]] as const) {
      expect(world.persons[id].birth_month, id).toBe(year * 12 + 1);
      expect(records.find((r) => r.kind === 'person' && r.id === id).month_assumed, id).toBe(true);
    }
  });

  it('「三人衆」の組織を世界にもサイドカーにも作らない', () => {
    expect(JSON.stringify(world.factions)).not.toMatch(/sanninshu|三人衆/);
    expect(all.filter((r) => /sanninshu|三人衆/.test(r.id)), 'id').toEqual([]);
  });
});

describe('今川の本データ化（Issue #74）', () => {
  it('裁定の件数と世界に置く人物・地域が一致する', () => {
    for (const [kind, expected] of Object.entries(imagawa.meta.counts)) {
      // Issue #264 で足した記録は、W-154 の裁定件数に数えない
      const records = (kind === 'region_and_castle' ? imagawa.castles : imagawa.records.filter((r) => r.kind === kind))
        .filter((r) => !('review' in r && r.review === 'ISSUE-264'));
      const counts: Record<string, number> = { total: records.length };
      for (const { verdict } of records) counts[verdict] = (counts[verdict] ?? 0) + 1;
      expect(counts, kind).toEqual(expected);
    }
    const roster = imagawa.records.filter((r) => r.kind === 'person' && r.verdict !== 'held');
    expect(roster).toHaveLength(23);
    expect(roster.map((r) => r.id).sort()).toEqual(
      Object.keys(world.persons).filter((id) => world.persons[id].faction === 'imagawa').sort(),
    );
    for (const person of roster) {
      expect(person.life_history).toHaveProperty('death_year');
      expect(imagawa.records.find((r) => r.kind === 'stats' && r.id === person.id)).toBeDefined();
    }
    for (const person of imagawa.records.filter((r) => r.kind === 'person' && r.verdict === 'held')) {
      expect(person.in_world).toBe(false);
      expect(world.persons[person.id]).toBeUndefined();
    }
    for (const castle of imagawa.castles.filter((r) => r.verdict === 'adopted_with_note')) {
      expect(world.regions[castle.parent_region]).toBeDefined();
    }
  });

  it('生年の例外、親子関係の保留、国衆と寿桂尼の役を表現する', () => {
    const births = Object.keys(world.persons).filter((id) =>
      world.persons[id].faction === 'imagawa' && world.persons[id].birth_month != null);
    expect(births.sort()).toEqual(['imagawa-ujizane', 'imagawa-yoshimoto', 'katsurayama-ujimoto']);
    expect(imagawa.records.find((r) => r.kind === 'person' && r.id === 'imagawa-ujizane')).toMatchObject({
      evidence_type: 'compiled', confidence: 'possible', month_assumed: true, note: expect.stringContaining('裁定1'),
    });
    for (const parentage of Object.values(world.lineage.parentage) as { father: string; mother: string }[]) {
      expect([parentage.father, parentage.mother]).not.toContain('sekiguchi-ujizumi');
    }
    expect(JSON.stringify(imagawa)).not.toMatch(/"issuer[^"]*":/);
    for (const id of ['ii-naomori', 'katsurayama-ujimoto', 'amano-kageyasu', 'niino-chikanori']) {
      expect(world.persons[id].role).toBe('lord');
    }
    expect(world.persons.jukeini.role).toBe('house_authority');
  });
});

describe('今川・織田・松平の薄い肉入れ（Issue #264 工程2）', () => {
  const thin = [imagawa, oda, matsudaira].flatMap((doc) => (doc.records as any[]).filter((r) => r.review === 'ISSUE-264'));
  const castles = [imagawa, oda].flatMap((doc) => doc.castles as any[]);

  it('拠点は採用の記録と一致し、家中の人物だけを置き、保留を置かない', () => {
    const bases = thin.filter((r) => r.kind === 'resource_base');
    for (const [region, faction] of [['suruga', 'imagawa'], ['mikawa', 'imagawa'], ['owari', 'oda']]) {
      const placed = bases.filter((r) => r.region === region && r.in_world);
      expect(world.regions[region].resource_bases, region).toEqual(placed.map((r) => r.person));
      for (const r of placed) {
        expect(world.persons[r.person].faction, r.person).toBe(faction);
        expect(r).toMatchObject({ verdict: 'adopted_with_note', basis: 'inference', share_basis: 'model' });
        expect(r.note).toContain('1560年当月の在城は未照合');
        expect(castles.some((c) => c.id === r.castle_id), r.castle_id).toBe(true);
      }
    }
    expect(bases.filter((r) => !r.in_world).map((r) => [r.person, r.verdict]))
      .toEqual([['amano-kageyasu', 'held'], ['sakuma-nobumori', 'held']]);
  });

  it('松平の家臣は人物・能力値・所属の記録を持ち、能力値は雛形値', () => {
    const roster = Object.keys(worldBeforeSuccessors.persons).filter((id) => world.persons[id].faction === 'matsudaira');
    const people = thin.filter((r) => r.kind === 'person');
    expect(roster.sort()).toEqual(['matsudaira-motoyasu', ...people.map((r) => r.id)].sort());
    for (const r of people) {
      expect(thin.filter((x) => x.id === r.id).map((x) => x.kind), r.id).toEqual(['person', 'stats', 'membership']);
      expect(world.persons[r.id].role, r.id).toBe('retainer');
      expect(world.persons[r.id].stats, r.id).toEqual(world.persons['dodo-kuranosuke'].stats);
      const year = r.life_history.birth_year;
      expect(world.persons[r.id].birth_month ?? null, r.id).toBe(year ? year * 12 + 1 : null);
    }
  });
});

describe('北条（Issue #91）', () => {
  it('裁定済みの名簿と能力値を反映し、保留・格下げの人物を初期名簿から外す', () => {
    const people = hojo.records.filter((record: any) => record.kind === 'person');
    const roster = people.filter((record: any) => record.verdict === 'adopted_with_note').map((record: any) => record.id);
    expect(roster).toHaveLength(17);
    expect(Object.keys(world.persons).filter((id) => world.persons[id].faction === 'hojo').sort()).toEqual(roster.sort());
    for (const record of hojo.records.filter((r: any) => r.kind === 'stats' && roster.includes(r.id))) {
      expect(record.evidence_type, record.id).toBe('model');
      expect(world.persons[record.id].stats, record.id).toEqual(record.values);
    }
    for (const [id, claim] of [['hojo-ujiyasu', 'H-P01'], ['hojo-ujimasa', 'H-P02']]) {
      expect(hojo.records.filter((r: any) => r.id === id).map((r: any) => r.claim_id)).toEqual([claim, claim]);
    }
    expect(new Set(hojo.sources.map((s: any) => s.id)).size).toBe(hojo.sources.length);
  });

  it('氏政の家督・氏康の実権と、武田・今川との系譜を反映する', () => {
    expect(world.factions.hojo).toMatchObject({
      head: 'hojo-ujimasa', de_facto_leader: 'hojo-ujiyasu', heir_status: 'partial', heirs: [], house: 'hojo-house',
    });
    expect(world.factions.hojo.stub).toBeUndefined();
    expect(world.persons['hojo-ujimasa']).toMatchObject({ role: 'head', birth_month: 1538 * 12 + 1 });
    expect(world.persons['hojo-ujiyasu']).toMatchObject({ role: 'de_facto_leader', birth_month: 1515 * 12 + 1 });
    expect(world.lineage.parentage['hojo-ujimasa']).toEqual({ father: 'hojo-ujiyasu', mother: 'zuikeiin' });
    expect(world.lineage.parentage.obaiin).toEqual({ father: 'takeda-harunobu', mother: 'sanjo-fujin' });
    expect(world.lineage.memberships).toEqual(expect.arrayContaining([
      { person: 'zuikeiin', house: 'imagawa-house', kind: 'birth', from: null, to: null },
      { person: 'obaiin', house: 'takeda-house', kind: 'birth', from: null, to: null },
    ]));
  });
});

describe('近江・越前・若狭（Issue #86）', () => {
  const factions = ['azai', 'asakura', 'rokkaku', 'wakasa-takeda'];
  const claims = [...omi.records, ...omi.castles];
  const roster = Object.entries<any>(world.persons).filter(([, person]) => factions.includes(person.faction));
  const persons = omi.records.filter((record) => record.kind === 'person');

  it('採用した人物だけを配置し、当主・実権者・生年月を裁定に合わせる', () => {
    expect(roster.map(([id]) => id).sort()).toEqual([
      'azai-hisamasa', 'azai-nagamasa', 'asakura-yoshikage', 'asakura-kageakira', 'asakura-kagenori',
      'isono-kazumasa', 'imai-sadakiyo', 'dodo-kuranosuke', // 浅井の薄い肉入れ（Issue #264 工程2）
      'horie-kagetada', 'maeba-kagesada', 'kawai-yoshimune', // 朝倉の薄い肉入れ（同）
      'rokkaku-yoshiharu', 'rokkaku-yoshikata', 'gamo-sadahide', 'gamo-katahide', 'goto-katatoyo',
      'shindo-katamori', 'wakasa-takeda-yoshimune', 'wakasa-takeda-nobutoyo', 'henmi-masatsune',
      'yamagata-hidemasa', 'shirai-katsutane', // 若狭の薄い肉入れ（Issue #264 工程2）
    ].sort());
    expect(persons.filter((p) => 'in_world' in p && p.in_world).map((p) => p.id).sort())
      .toEqual(roster.map(([id]) => id).sort());
    const held = persons.filter((p) => p.verdict === 'held');
    // W-172 の20件から磯野を採用へ移し、Issue #264 の照合で鎌刃城の堀氏と若狭の武藤友益を足す
    expect(held).toHaveLength(21);
    for (const p of held) expect(world.persons[p.id], p.id).toBeUndefined();
    expect(Object.fromEntries(roster.filter(([, p]) => p.birth_month != null).map(([id, p]) => [id, p.birth_month])))
      .toEqual({
        'azai-nagamasa': 1545 * 12 + 1, 'asakura-yoshikage': 1533 * 12 + 9,
        'rokkaku-yoshiharu': 1545 * 12 + 1, 'rokkaku-yoshikata': 1521 * 12 + 1,
        'wakasa-takeda-yoshimune': 1526 * 12 + 1,
      });
    expect(world.factions.azai).toMatchObject({ head: 'azai-hisamasa', heirs: ['azai-nagamasa'] });
    expect(world.factions.rokkaku).toMatchObject({ head: 'rokkaku-yoshiharu', de_facto_leader: 'rokkaku-yoshikata' });
    const ids = new Set(roster.map(([id]) => id));
    expect(Object.fromEntries(Object.entries(world.lineage.parentage).filter(([id]) => ids.has(id)))).toEqual({
      'azai-nagamasa': { father: 'azai-hisamasa', mother: null },
      'rokkaku-yoshiharu': { father: 'rokkaku-yoshikata', mother: null },
      'gamo-katahide': { father: 'gamo-sadahide', mother: null },
      'wakasa-takeda-yoshimune': { father: 'wakasa-takeda-nobutoyo', mother: null },
    });
    expect(world.lineage.unions.filter(({ a, b }: { a: string; b: string }) => ids.has(a) || ids.has(b))).toEqual([]);
  });

  it('W-172 の判定集計・出典 ID・裁定を保持する', () => {
    // Issue #264 で再照合したレコードは、W-172 の判定を prior_review に残す
    const reviewed = claims.map((r) => ('prior_review' in r && r.prior_review ? { ...r, ...r.prior_review } : r))
      .filter((r) => r.review === 'W-172');
    const count = (rows: typeof reviewed) => rows.reduce<Record<string, number>>((counts, r) => {
      counts[r.verdict] = (counts[r.verdict] ?? 0) + 1;
      return counts;
    }, {});
    expect(reviewed).toHaveLength(96);
    expect(count(reviewed)).toEqual({ adopted: 22, adopted_with_note: 34, downgraded: 1, held: 39 });
    expect(count(reviewed.filter((r) => r.kind === 'person'))).toEqual({ adopted_with_note: 6, held: 16 });
    expect(count(reviewed.filter((r) => ['genealogy', 'relation', 'event'].includes(r.kind))))
      .toEqual({ adopted: 16, adopted_with_note: 20, held: 7 });
    expect(count(reviewed.filter((r) => ['region', 'castle'].includes(r.kind))))
      .toEqual({ adopted: 5, adopted_with_note: 8, downgraded: 1, held: 16 });
    expect(new Set(claims.map((r) => r.claim_id)).size).toBe(claims.length);
    expect(new Set(omi.sources.map((s) => s.id)).size).toBe(omi.sources.length);
    const sourcesFor = (id: string) => claims.find((r) => r.id === id)?.source_ids;
    expect(sourcesFor('asakura-yoshikage')).toContain('W171-ASAKURA-TIMELINE');
    for (const id of ['tsuruga', 'asakura-kagenori', 'OE-G09', 'OE-E04']) {
      expect(sourcesFor(id), id).toContain('W172-TSURUGA-GUNJI');
    }
    expect(omi.sources.find((s) => s.id === 'A8')?.note).toContain('1572年）5月17日');
    expect(omi.castles.find((r) => r.id === 'rokujonomori')?.verdict).toBe('downgraded');
    expect(patternExtra.dictionaries.geography_hierarchy).not.toHaveProperty('rokujonomori');
    expect(world.regions).not.toHaveProperty('rokujonomori');
  });

  it('浅井の薄い肉入れは出典の記録と整合し、保留の拠点・生年を世界に置かない（Issue #264 工程2）', () => {
    const thin = omi.records.filter((r) => r.review === 'ISSUE-264'
      && !/wakasa|yamagata|shirai|henmi|muto/.test(r.id)) as any[];
    expect(new Set(omi.records.map((r) => `${r.kind}:${r.id}`)).size, '記録の重複').toBe(omi.records.length);
    const bases = thin.filter((r) => r.kind === 'resource_base');
    const placed = bases.filter((r) => r.verdict === 'adopted_with_note');
    expect(placed.map((r) => r.person)).toEqual(world.regions.omi_north.resource_bases);
    for (const r of placed) {
      expect(r).toMatchObject({ in_world: true, basis: 'inference', share_basis: 'model' });
      expect(r.note).toContain('1560年当月の在城は未照合');
      expect(omi.castles.some((c) => c.id === r.castle_id), r.castle_id).toBe(true);
    }
    const people = thin.filter((r) => r.kind === 'person' && r.in_world);
    expect(people.map((r) => r.id).sort()).toEqual(['dodo-kuranosuke', 'imai-sadakiyo', 'isono-kazumasa']);
    for (const { id } of people) {
      expect(world.persons[id], id).not.toHaveProperty('birth_month');
      expect(thin.some((r) => r.kind === 'stats' && r.id === id && r.evidence_type === 'model'), id).toBe(true);
    }
    // 能力値は同じ role の雛形値で、人物ごとの調整をしない
    expect(world.persons['isono-kazumasa'].stats).toEqual(world.persons['imai-sadakiyo'].stats);
  });

  it('甲信越・若狭の拠点は出典の記録と整合し、保留の拠点と人物を世界に置かない（Issue #264 工程2）', () => {
    const thin = SIDECARS.flatMap((s) => s.records as any[]).filter((r) => r.review === 'ISSUE-264');
    const castles = SIDECARS.flatMap((s) => (s.castles ?? []) as any[]);
    const bases = thin.filter((r) => r.kind === 'resource_base' && ['kai', 'shinano_south', 'echigo', 'wakasa'].includes(r.region));
    for (const rid of ['kai', 'shinano_south', 'echigo', 'wakasa']) {
      const placed = bases.filter((r) => r.region === rid && r.verdict === 'adopted_with_note');
      expect(placed.map((r) => r.person).sort(), rid).toEqual([...world.regions[rid].resource_bases].sort());
      for (const r of placed) {
        expect(r).toMatchObject({ in_world: true, basis: 'inference', share_basis: 'model' });
        expect(r.note).toContain('1560年当月の在城は未照合');
        expect(castles.some((c) => c.id === r.castle_id), r.castle_id).toBe(true);
      }
    }
    for (const r of bases.filter((x) => x.verdict === 'held')) {
      expect(world.regions[r.region].resource_bases, r.id).not.toContain(r.person);
    }
    const people = ['kozaki-magogoro', 'yamagata-hidemasa', 'shirai-katsutane', 'doi-jirokuro', 'ozama-tsunemitsu', 'muto-tomomasu'];
    for (const r of thin.filter((x) => x.kind === 'person' && people.includes(x.id))) {
      expect(Object.hasOwn(world.persons, r.id), r.id).toBe(r.in_world);
      if (r.in_world) expect(world.persons[r.id], r.id).not.toHaveProperty('birth_month');
    }
  });

  it('近江の隣接と観察目標を登録し、先例裁定を世界に対応づける', () => {
    expect(OMI_REGIONS.map((id) => {
      const r = world.regions[id];
      return [r.controller, r.neighbors, r.crossings];
    })).toEqual([
      ['azai', ['omi_south', 'echizen'], { echizen: 'pass' }],
      ['rokkaku', ['omi_north', 'mino', 'yamashiro', 'iga', 'ise_north'], {}],
      ['asakura', ['omi_north', 'wakasa'], { omi_north: 'pass', wakasa: 'pass' }],
      ['wakasa-takeda', ['echizen', ...STUB_NEIGHBORS.wakasa, 'tango'], { echizen: 'pass' }],
    ]);
    const omiTargetIds = new Set(['evt-1560-azai-succession', 'evt-1570-anegawa', 'evt-1573-azai-asakura-fall']);
    const targets = targetData.targets.filter((target) => omiTargetIds.has(target.event_id));
    expect(targets.map((t) => t.event_id)).toEqual([
      'evt-1560-azai-succession', 'evt-1570-anegawa', 'evt-1573-azai-asakura-fall',
    ]);
    for (const t of targets) {
      expect(t).toMatchObject({ tier: 'excluded', in_digest: false });
      if (t.event_id === 'evt-1570-anegawa') expect(t.pattern_id).toBe('pat-1570-anegawa');
      else expect(t).not.toHaveProperty('pattern_id');
    }
    for (const faction of factions) {
      const house = `${faction}-house` as keyof typeof abdication.houses;
      const precedent = abdication.houses[house];
      expect(precedent.verdict).toBe(faction === 'rokkaku' ? 'insufficient' : 'excluded_case');
      expect(precedent.sources.length).toBeGreaterThan(0);
      expect(Boolean(world.lineage.houses[house]?.prior_split_authority)).toBe(precedent.verdict === 'recorded');
    }
  });
});

describe('朝倉・六角・三好・能登畠山の薄い肉入れ（Issue #264 工程2）', () => {
  const sidecars = [omi, kinai, shikoku, hokuriku] as any[];
  const records = sidecars.flatMap((doc) => [...doc.records, ...(doc.castles ?? [])])
    .filter((r: any) => r.review === 'ISSUE-264-KINKI');
  const bases = records.filter((r) => r.kind === 'resource_base');
  const placed = bases.filter((r) => r.in_world);

  it('実休は勝瑞と阿波に重複せず、三好の指揮候補に入る（§11-111）', () => {
    expect(world.regions.awa_shozui).not.toHaveProperty('resource_bases');
    expect(world.regions.awa.resource_bases).toEqual(['miyoshi-jikkyu']);
    expect(world.persons['miyoshi-jikkyu']).not.toHaveProperty('birth_month');
    expect(freeCommanders(world, 'miyoshi')).toEqual([
      'miyoshi-nagayoshi', 'matsunaga-hisahide', 'miyoshi-jikkyu', 'miyoshi-yoshioki',
    ]);
  });

  it('拠点は出典の記録と一致し、保留した人物の拠点を置かない', () => {
    const regions = ['echizen', 'omi_south', 'yamato_shigisan', 'awa', 'sanuki_sogo', 'noto_nanao', 'settsu_akutagawa'];
    const actual = regions.flatMap((rid) => (world.regions[rid].resource_bases ?? []).map((p: string) => `${rid}:${p}`));
    expect(actual.sort()).toEqual(placed.map((r) => r.id).sort());
    const castles = sidecars.flatMap((doc) => doc.castles ?? []);
    for (const r of placed) {
      expect(r, r.id).toMatchObject({ verdict: 'adopted_with_note', basis: 'inference', share_basis: 'model' });
      expect(r.note, r.id).toContain('1560年当月の在城は未照合');
      expect(castles.some((c: any) => c.id === r.castle_id), r.castle_id).toBe(true);
    }
    for (const r of bases.filter((b) => !b.in_world)) expect(r, r.id).toMatchObject({ verdict: 'held', confidence: null });
  });

  it('足した人物は生年を置かず、同じ role の雛形値を使う', () => {
    const people = records.filter((r) => r.kind === 'person');
    expect(people.map((r) => r.id).sort()).toEqual(['horie-kagetada', 'igawa-mitsunobu', 'kawai-yoshimune', 'maeba-kagesada']);
    for (const { id } of people) {
      expect(world.persons[id], id).not.toHaveProperty('birth_month');
      const template = world.persons[id].role === 'lord' ? 'isono-kazumasa' : 'dodo-kuranosuke';
      expect(world.persons[id].stats, id).toEqual(world.persons[template].stats);
      expect(records.some((r) => r.kind === 'stats' && r.id === id && r.evidence_type === 'model'), id).toBe(true);
    }
  });
});

describe('畿内の初期投入（Issue #88）', () => {
  it('三好家の父子・家臣と独立した局地拠点を読み込む', () => {
    expect(world.factions.miyoshi).toMatchObject({
      status: 'active', head: 'miyoshi-nagayoshi', heirs: ['miyoshi-yoshioki'],
      heir_status: 'known', house: 'miyoshi-house', home_region: 'settsu_akutagawa',
      treasury_supply: 200, maintainable_troops: 0,
    });
    expect(world.persons['miyoshi-nagayoshi']).toMatchObject({ faction: 'miyoshi', role: 'head', birth_month: 1522 * 12 + 1 });
    expect(world.persons['miyoshi-yoshioki']).toMatchObject({ faction: 'miyoshi', role: 'heir', birth_month: 1542 * 12 + 1 });
    expect(world.persons['matsunaga-hisahide']).toMatchObject({ faction: 'miyoshi', role: 'retainer' });
    expect(worldData.persons['matsunaga-hisahide']).not.toHaveProperty('birth_month');
    expect(world.lineage.parentage['miyoshi-yoshioki']).toEqual({ father: 'miyoshi-nagayoshi', mother: null });
    for (const person of ['miyoshi-nagayoshi', 'miyoshi-yoshioki']) {
      expect(world.lineage.memberships).toContainEqual({ person, house: 'miyoshi-house', kind: 'birth', from: null, to: null });
    }
    expect(world.regions.yamato_shigisan).toMatchObject({ controller: 'miyoshi', neighbors: [], population: 0,
      kokudaka: 0, supply_stock: 0, garrison: 0, mobilizable_troops: 0 });
    // Issue #102: 芥川・山城・河内は他国と同じ標準値を持ち、南近江とつながる
    const kinaiRegions: [string, string, string[]][] = [
      ['settsu_akutagawa', 'miyoshi', ['yamashiro', 'kawachi', 'awaji']],
      ['yamashiro', 'miyoshi', ['omi_south', 'settsu_akutagawa', 'kawachi', 'iga']],
      ['kawachi', 'hatakeyama-kawachi', ['settsu_akutagawa', 'yamashiro', 'izumi', 'kii']],
      // 四国勢の渡海の経路（Issue #102、§11-108）
      ['awa', 'miyoshi', ['iyo', 'sanuki', 'tosa', 'awaji']],
      ['awaji', 'miyoshi', ['awa', 'settsu_akutagawa']],
    ];
    for (const [id, controller, neighbors] of kinaiRegions) {
      expect(world.regions[id], id).toMatchObject({ controller, neighbors, population: 10000,
        kokudaka: 3000, supply_stock: 200, garrison: 500, mobilizable_troops: 200 });
    }
    for (const id of ['settsu_akutagawa', 'yamato_shigisan', 'yamashiro', 'kawachi', 'awa', 'awaji']) {
      expect(Object.keys(world.regions[id].crossings ?? {})).toEqual([]);
    }
    expect(world.relations.filter((r: any) => r.between.includes('miyoshi'))).toEqual([
      { between: ['miyoshi', 'rokkaku'], kind: 'truce' },
      { between: ['miyoshi', 'hatakeyama-kawachi'], kind: 'hostile' },
    ]);
    expect(world.persons['hatakeyama-takamasa']).toMatchObject({ faction: 'hatakeyama-kawachi', role: 'head', birth_month: 1527 * 12 + 1,
      stats: { leadership: 72, valor: 70, intellect: 68, politics: 70, loyalty: 75, ambition: 65 } });
    expect(world.factions['hatakeyama-kawachi']).toMatchObject({ head: 'hatakeyama-takamasa', heirs: [], heir_status: 'unknown' });
    // 三好義継は W166-R26 採用により十河側（sogo-house 出生・父十河一存）へ配置し、三好本宗家の heirs には含めない（#78 裁定4）
    expect(world.factions.miyoshi.heirs).not.toContain('miyoshi-yoshitsugu');
    expect(world.persons['miyoshi-yoshitsugu']).toMatchObject({ faction: 'miyoshi', role: 'retainer', minor: true });
    expect(world.lineage.parentage['miyoshi-yoshitsugu']).toEqual({ father: 'sogo-kazumasa', mother: null });
    expect(world.lineage.memberships).toContainEqual({ person: 'miyoshi-yoshitsugu', house: 'sogo-house', kind: 'birth', from: null, to: null });
    for (const id of ['ikeda-katsumasa', 'itami-chikaoki', 'tsutsui-junkei',
      'hosokawa-fujitaka', 'hosokawa-harumoto', 'ashikaga-yoshiteru', 'ashikaga-yoshiaki']) {
      expect(world.persons).not.toHaveProperty(id);
      expect(world.lineage.parentage).not.toHaveProperty(id);
    }
    // 義昭は人物として置かず、頼んだ記録だけを台帳の根拠つきで置く（Issue #226）
    expect(world.passage_requests).toEqual([
      { requester: 'ashikaga-yoshiaki', destination: 'yamashiro', start_month: monthIndex(1565, 8), source: 'KINAI226-F02' },
    ]);
    const inWorld = (kinai.yoshiaki_request_20261230.observations as any[]).filter((o) => o.in_world);
    expect(inWorld.map((o) => [o.id, o.basis, o.date_label])).toEqual([['KINAI226-F02', 'source', '1565-08-05']]);
    for (const id of ['kyoto', 'imori', 'sakai', 'nara', 'kasuga', 'ishiyama', 'ikeda', 'itami']) {
      expect(world.regions).not.toHaveProperty(id);
    }
    expect(JSON.stringify(worldData)).not.toMatch(/\bS6\b/);
    expect(kinai.sources.map((source) => source.id)).not.toContain('S6');
    expect(kinai.audit).toContainEqual(expect.objectContaining({ source_label: 'S6' }));
    expect(patternExtra.dictionaries.geography_hierarchy).toMatchObject({
      akutagawa: 'settsu_akutagawa', shigisan: 'yamato_shigisan',
    });
  });

  it('上洛は姉川の直前に採点対象外の観察目標として登録される', () => {
    const index = targetData.targets.findIndex((target) => target.event_id === 'evt-1568-joraku');
    expect(targetData.targets[index - 1].event_id).toBe('evt-1560-azai-succession');
    expect(targetData.targets[index]).toMatchObject({ order: 117, tier: 'excluded', in_digest: false });
    expect(targetData.targets[index]).not.toHaveProperty('pattern_id');
    expect(targetData.targets[index + 1].event_id).toBe('evt-1570-anegawa');
  });
});

interface TanbaPlacementInput {
  verdicts: Record<string, string>;
  arakiMiyoshiAffiliationAllowed: boolean;
  uragamiStr02ExceptionExplicit: boolean;
  tenjinyamaCoordVerified: boolean;
}

const isAdoptedVerdict = (v: string | undefined) => v === 'adopted' || v === 'adopted_with_note';

/** 設計 §2-1〜2-4 の配置規則を純粋関数で表す（V1 の2分岐検証と実データの照合に共用）。 */
function decideTanbaPlacement(input: TanbaPlacementInput) {
  const { verdicts } = input;
  const persons: string[] = [];
  const factions: string[] = [];
  const regions: string[] = [];
  if (isAdoptedVerdict(verdicts['naito-sokatsu']) && isAdoptedVerdict(verdicts['W164-R06'])) {
    persons.push('naito-sokatsu');
  }
  if (
    isAdoptedVerdict(verdicts['araki-murashige'])
    && isAdoptedVerdict(verdicts['W164-R25'])
    && isAdoptedVerdict(verdicts['STR-01'])
    && input.arakiMiyoshiAffiliationAllowed
  ) {
    persons.push('araki-murashige');
  }
  const uragamiAllowed = input.uragamiStr02ExceptionExplicit
    && isAdoptedVerdict(verdicts['uragami-munekage'])
    && isAdoptedVerdict(verdicts['tenjinyama'])
    && input.tenjinyamaCoordVerified;
  if (uragamiAllowed) {
    factions.push('uragami');
    regions.push('bizen_tenjinyama');
    persons.push('uragami-munekage');
    if (isAdoptedVerdict(verdicts['ukita-naoie']) && isAdoptedVerdict(verdicts['W164-R19'])) {
      persons.push('ukita-naoie');
    }
  }
  return { persons: persons.sort(), factions: factions.sort(), regions: regions.sort() };
}

describe('丹波・播磨・備前の統合（Issue #89、V1・V2・V4）', () => {
  const ledger = tanba as any;
  const allEntries = [...ledger.records, ...ledger.castles, ...ledger.observations];
  const finalCheckEntries = allEntries.filter((e: any) => typeof e.final_check_id === 'string');
  const verdictById = Object.fromEntries(finalCheckEntries.map((e: any) => [e.id, e.verdict]));

  it('V0・V1: 最終チェック139件（55/51/1/32）を重複なく記録し、荒木・浦上の2分岐と実配置が一致する', () => {
    expect(finalCheckEntries).toHaveLength(139);
    expect(new Set(finalCheckEntries.map((e: any) => e.final_check_id)).size).toBe(139);
    const counts = finalCheckEntries.reduce<Record<string, number>>(
      (acc, e: any) => ({ ...acc, [e.verdict]: (acc[e.verdict] ?? 0) + 1 }), {},
    );
    expect(counts).toEqual({ adopted: 55, adopted_with_note: 51, downgraded: 1, held: 32 });
    expect(ledger.meta.counts.by_verdict).toEqual(counts);

    // 荒木の2分岐（所属可 / 所属未確定）と浦上の2分岐（STR-02 例外明示 / 一括保留）を固定入力で両方検査
    const baseVerdicts = {
      'naito-sokatsu': 'adopted', 'W164-R06': 'adopted',
      'araki-murashige': 'adopted_with_note', 'W164-R25': 'adopted', 'STR-01': 'adopted',
      'uragami-munekage': 'adopted', 'ukita-naoie': 'adopted', 'W164-R19': 'adopted',
      tenjinyama: 'adopted_with_note', 'STR-02': 'adopted',
    };
    expect(decideTanbaPlacement({
      verdicts: baseVerdicts, arakiMiyoshiAffiliationAllowed: false, uragamiStr02ExceptionExplicit: false, tenjinyamaCoordVerified: true,
    })).toEqual({ persons: ['naito-sokatsu'], factions: [], regions: [] });
    expect(decideTanbaPlacement({
      verdicts: baseVerdicts, arakiMiyoshiAffiliationAllowed: true, uragamiStr02ExceptionExplicit: false, tenjinyamaCoordVerified: true,
    })).toEqual({ persons: ['araki-murashige', 'naito-sokatsu'], factions: [], regions: [] });
    expect(decideTanbaPlacement({
      verdicts: baseVerdicts, arakiMiyoshiAffiliationAllowed: false, uragamiStr02ExceptionExplicit: true, tenjinyamaCoordVerified: true,
    })).toEqual({
      persons: ['naito-sokatsu', 'ukita-naoie', 'uragami-munekage'],
      factions: ['uragami'],
      regions: ['bizen_tenjinyama'],
    });
    expect(decideTanbaPlacement({
      verdicts: baseVerdicts, arakiMiyoshiAffiliationAllowed: false, uragamiStr02ExceptionExplicit: true, tenjinyamaCoordVerified: false,
    })).toEqual({ persons: ['naito-sokatsu'], factions: [], regions: [] });

    // 旧 W-164 は STR-01 直接奉公先未確定、STR-02 は17件一括保留。旧判定の帰結も固定する。
    const decided = decideTanbaPlacement({
      verdicts: verdictById,
      arakiMiyoshiAffiliationAllowed: false,
      uragamiStr02ExceptionExplicit: false,
      tenjinyamaCoordVerified: false,
    });
    expect(decided).toEqual({ persons: ['naito-sokatsu'], factions: [], regions: [] });

    // world への追加は placement.in_world と一致し、依存判定はすべて採用系
    const tanbaPersons = ledger.records.filter((r: any) => r.kind === 'person');
    const placedIds = tanbaPersons.filter((r: any) => r.placement.in_world).map((r: any) => r.id).sort();
    // 2026-12-31の局地配置で追加した4人に限って上乗せ。旧判定や非採用者を丸ごと解除しない。
    expect(placedIds).toEqual([...decided.persons, 'akai-naomasa', 'akamatsu-masahide', 'uragami-munekage', 'ukita-naoie'].sort());
    for (const p of tanbaPersons) {
      if (p.placement.in_world) {
        expect(world.persons, p.id).toHaveProperty(p.id);
        for (const dep of p.placement.depends_on) expect(isAdoptedVerdict(verdictById[dep]), `${p.id}->${dep}`).toBe(true);
      } else {
        expect(world.persons, p.id).not.toHaveProperty(p.id);
      }
    }
    expect(world.persons['naito-sokatsu']).toEqual({
      alive: true, faction: 'miyoshi', name: '内藤宗勝', role: 'lord',
      stats: { leadership: 77, valor: 70, intellect: 74, politics: 76, loyalty: 78, ambition: 65 },
      active_campaign_id: null,
    });
    expect(world.factions.uragami.head).toBe('uragami-munekage');
    expect(world.regions.bizen_tenjinyama.controller).toBe('uragami');
    for (const rid of ['tamba', 'harima', 'bizen']) expect(world.regions[rid].controller, rid).toBeNull();

    // 保留・格下げは world に0件。裁定リストの赤松政秀は龍野の局地運用主体に限る。
    for (const e of finalCheckEntries) {
      if (e.verdict === 'held' || e.verdict === 'downgraded') {
        expect(world.persons, e.id).not.toHaveProperty(e.id);
        expect(world.factions, e.id).not.toHaveProperty(e.id);
      }
    }
    for (const id of ['hatano-harumichi', 'ikeda-katsumasa', 'bessho-yasuharu']) {
      expect(world.persons, id).not.toHaveProperty(id);
    }

    // W164-R05 と kinai.json の相互参照（最終チェック §5.4）
    const r05 = ledger.records.find((r: any) => r.id === 'W164-R05');
    expect(r05.cross_batch_ref).toMatchObject({ file: 'data/national/sources/kinai.json', target_id: 'matsunaga-hisahide' });
    const hisahide = (kinai.records as any[]).find((r) => r.id === 'matsunaga-hisahide');
    expect(hisahide.cross_batch_ref).toMatchObject({ file: 'data/national/sources/tanba.json', target_id: 'W164-R05' });
  });

  it('V2: 追加出典4件・S10・種別整合・注記・観察候補24件を検証する', () => {
    const srcById = Object.fromEntries(ledger.sources.map((s: any) => [s.id, s]));
    // 追加出典4件が最終チェック §5.3 と1対1対応し、すべて特定済み
    expect(ledger.meta.extra_sources_added).toEqual([
      { id: 'W174-APEDIA', final_check_ref: 'apedia', final_check_title: 'apedia（尼崎市立地域研究史料館）' },
      { id: 'W174-ITAMI', final_check_ref: 'S16（伊丹市「有岡城跡」）', final_check_title: '伊丹市「有岡城跡」' },
      { id: 'W174-OKAYAMA-CASTLE', final_check_ref: 'S11_okayama_castle', final_check_title: '岡山城公式' },
      { id: 'W174-NIIMI', final_check_ref: 'S12_niimi', final_check_title: '新見デジタル博物館' },
    ]);
    for (const extra of ledger.meta.extra_sources_added) {
      const src = srcById[extra.id];
      expect(src, extra.id).toBeDefined();
      expect(src.url.length, extra.id).toBeGreaterThan(0);
      expect(src.access, extra.id).toBe('viewed');
      expect(src.evidence_type, extra.id).toBe('official_secondary');
    }
    // S10 は viewed かつ official_secondary
    expect(srcById['W164-S10']).toMatchObject({ access: 'viewed', evidence_type: 'official_secondary' });

    // 注記が別の出典に書き込まれていないこと
    expect(srcById['W164-S01'].note).toContain('朱印状の原文全照合は未実施');
    expect(srcById['W174-NIIMI'].note).toContain('浦上政宗の項目');
    expect(srcById['W174-NIIMI'].note).not.toContain('未確認');

    // records / castles / observations の全件で出典解決・種別整合・注記・確度を検査
    for (const e of allEntries) {
      for (const sid of e.source_ids) expect(srcById[sid], `${e.id}->${sid}`).toBeDefined();
      if (e.evidence_type === 'official_secondary' || e.evidence_type === 'compiled') {
        expect(
          e.source_ids.some((sid: string) => srcById[sid].access === 'viewed' && srcById[sid].evidence_type === e.evidence_type),
          `${e.id} (${e.evidence_type})`,
        ).toBe(true);
      }
      if (e.verdict === 'adopted_with_note') expect(e.note?.length, e.id).toBeGreaterThan(0);
      if (e.verdict === 'downgraded' || e.verdict === 'held') expect(e.confidence, e.id).toBeNull();
    }

    // 出来事24件はすべて observations に scored_in_fitting: false で置き、trace_targets に足さない
    expect(ledger.observations).toHaveLength(24);
    for (const obs of ledger.observations) {
      expect(obs).toMatchObject({ scored_in_fitting: false, engine_input: false });
      expect(obs.evaluation_prerequisites.length, obs.id).toBeGreaterThan(0);
    }
    const targetIds = new Set(targetData.targets.map((t) => t.event_id));
    for (const obs of ledger.observations) expect(targetIds.has(obs.id), obs.id).toBe(false);
  });

  it('V4: 時代の逆流（没年・1565以降の結果・直家の独立・荒木の離反・受洗）が world に無い', () => {
    expect(world.persons['naito-sokatsu']).not.toHaveProperty('birth_month');
    expect(Object.keys(world.persons['naito-sokatsu']).filter((k) => /died|death|life_history/.test(k))).toEqual([]);
    for (const id of ['ukita', 'araki', 'hatano', 'akamatsu', 'bessho', 'kodera', 'matsuda']) {
      expect(world.factions, id).not.toHaveProperty(id);
    }
    // 宇喜多は浦上所属のまま。後年の独立勢力・確証のない城の所有権を遡及しない。
    expect(world.persons['ukita-naoie']).toMatchObject({ faction: 'uragami', role: 'lord' });
    for (const id of ['araki-murashige', 'takayama-ukon', 'takayama-tomoteru', 'naito-joan']) {
      expect(world.persons, id).not.toHaveProperty(id);
    }
    expect(JSON.stringify(world.persons['naito-sokatsu'])).not.toMatch(/1565|baptis|christian|rebel|defect/i);
  });

  it('V6 照合器: 1組の exact 反転を別 seed の成立で相殺せず検出し、振幅40の差は記録する', () => {
    const makeRows = (): GateRunRow[] => [0, 10, 20, 40].flatMap((amplitude) => [0, 1].map((seed) => ({
      amplitude,
      seed,
      aborted: false,
      trace: { 'evt-1560-okehazama': true },
      trace_assignments: { 'evt-1560-okehazama': { exact: true, partial_or_better: true, passed: true } },
      controllers: {},
      facts: { oda_won_owari_battle: true },
    })));
    const baseRows = makeRows();
    expect(compareTraceRuns(baseRows, structuredClone(baseRows), { seeds: [0, 1] })).toMatchObject({
      errors: [], regressions: [], trace_diffs: [], fact_diffs: [],
    });
    // 振幅10 seed0 で exact 不成立・seed1 は不変でも回帰として検出（振幅20以下）
    const mutated = structuredClone(baseRows);
    mutated.find((r) => r.amplitude === 10 && r.seed === 0)!.trace_assignments['evt-1560-okehazama'] = {
      exact: false, partial_or_better: false, passed: false,
    };
    const res = compareTraceRuns(baseRows, mutated, { seeds: [0, 1] });
    expect(res.regressions).toHaveLength(1);
    expect(res.regressions[0]).toMatchObject({ amplitude: 10, seed: 0, target: 'evt-1560-okehazama' });
    // 振幅40の変化は trace_diffs に記録し、regressions（振幅0/10/20の停止条件）には入れない
    const amp40Mut = structuredClone(baseRows);
    amp40Mut.find((r) => r.amplitude === 40 && r.seed === 1)!.trace_assignments['evt-1560-okehazama'] = {
      exact: false, partial_or_better: true, passed: true,
    };
    const res40 = compareTraceRuns(baseRows, amp40Mut, { seeds: [0, 1] });
    expect(res40.regressions).toEqual([]);
    expect(res40.trace_diffs).toHaveLength(1);
  });
});

describe('中国・毛利および尼子の統合（Issue #90）', () => {
  const CHUGOKU_FACTIONS = ['mori', 'amago'] as const;
  const CHUGOKU_HOUSES = ['mori-house', 'amago-house', 'kikkawa-house', 'kobayakawa-house', 'shishido-house'] as const;
  const MORI_DATA = mori as any;
  // W-165 の最終判定は凍結し、新しい候補の明示的な配置だけを上乗せして照合する。
  const draft = MORI_DATA.review_draft_20261227;
  const draftPeople = draft.candidates.filter((c: any) => c.placement.house);
  const effectivePlacements = [
    ...MORI_DATA.placements.filter((p: any) => !draftPeople.some((c: any) => p.target === 'persons.' + c.id)),
    ...draftPeople.map((c: any) => ({ target: 'persons.' + c.id, allowed: true,
      value: { faction: c.placement.faction, role: c.placement.role }, source_ids: c.source_ids })),
  ];
  const allJudged = [...MORI_DATA.records, ...MORI_DATA.castles, ...MORI_DATA.observations]
    .filter((r: any) => typeof r.judgment_id === 'string');

  /** V2/V5 用の照合器。配置一覧（placements）に対して world と abdication の整合を検査する。 */
  function verifyMoriPlacements(
    w: any,
    abd: any,
    placements: any[],
    sources: any[],
  ): string[] {
    const errors: string[] = [];
    const byTarget = new Map<string, any>(placements.map((p) => [p.target, p]));
    const sourceMap = new Map<string, any>(sources.map((s) => [s.id, s]));

    // 1. 人物集合の完全一致
    const allowedPersons = placements
      .filter((p) => /^persons\.[^.]+$/.test(p.target) && p.allowed)
      .map((p) => p.target.slice('persons.'.length))
      .sort();
    const actualPersons = Object.keys(w.persons)
      // W-165内の再利用IDは、局地追加後も正確な2人だけを同じ配置表で検査する。
      .filter((id) => CHUGOKU_FACTIONS.includes(w.persons[id].faction) || ['mimura-iechika', 'ukita-naoie'].includes(id))
      .sort();
    if (JSON.stringify(actualPersons) !== JSON.stringify(allowedPersons)) {
      errors.push(`persons mismatch: actual=${actualPersons.join(',')} expected=${allowedPersons.join(',')}`);
    }
    // 未配置（allowed: false）の人物が他勢力にも入っていないこと
    for (const p of placements.filter((x) => /^persons\.[^.]+$/.test(x.target) && !x.allowed)) {
      const pid = p.target.slice('persons.'.length);
      if (w.persons[pid]) errors.push(`disallowed person present: ${pid}`);
    }

    // 2. 人物属性（role と birth_month）
    for (const pid of actualPersons) {
      const person = w.persons[pid];
      const pEntry = byTarget.get(`persons.${pid}`);
      if (!pEntry || !pEntry.allowed) {
        errors.push(`person not allowed: ${pid}`);
        continue;
      }
      if (person.faction !== pEntry.value.faction) errors.push(`faction mismatch for ${pid}: ${person.faction} != ${pEntry.value.faction}`);
      if (person.role !== pEntry.value.role) {
        errors.push(`role mismatch for ${pid}: ${person.role} != ${pEntry.value.role}`);
      }
      const bEntry = byTarget.get(`persons.${pid}.birth_month`);
      const hasBirth = person.birth_month !== undefined && person.birth_month !== null;
      if (hasBirth) {
        if (!bEntry || !bEntry.allowed) {
          errors.push(`birth_month not allowed for ${pid}`);
        } else {
          if (person.birth_month !== bEntry.value) {
            errors.push(`birth_month value mismatch for ${pid}: ${person.birth_month} != ${bEntry.value}`);
          }
          const verifiedNonWiki = (bEntry.source_ids as string[])
            .map((sid) => sourceMap.get(sid))
            .filter((s) => s && s.access === 'viewed' && typeof s.url === 'string' && !s.url.includes('wikipedia.org'));
          if (verifiedNonWiki.length === 0) {
            errors.push(`birth_month lacks viewed non-Wikipedia source for ${pid}`);
          }
        }
      } else if (bEntry?.allowed) {
        errors.push(`expected birth_month missing for ${pid}`);
      }
    }

    // 3. 勢力（head / heirs / de_facto_leader）
    for (const fid of CHUGOKU_FACTIONS) {
      const f = w.factions[fid];
      const headP = byTarget.get(`factions.${fid}.head`);
      if (headP?.allowed && f.head !== headP.value) errors.push(`${fid}.head mismatch`);
      const heirsP = byTarget.get(`factions.${fid}.heirs`);
      if (heirsP?.allowed && JSON.stringify(f.heirs) !== JSON.stringify(heirsP.value)) errors.push(`${fid}.heirs mismatch`);
      const dfP = byTarget.get(`factions.${fid}.de_facto_leader`);
      const hasDf = f.de_facto_leader !== undefined && f.de_facto_leader !== null;
      if (hasDf && (!dfP || !dfP.allowed || f.de_facto_leader !== dfP.value)) {
        errors.push(`${fid}.de_facto_leader not allowed or mismatch`);
      }
      if (!hasDf && dfP?.allowed) errors.push(`${fid}.de_facto_leader missing`);
    }

    // 4. 先例（prior_split_authority と abdication.json の一致）
    for (const hid of ['mori-house', 'amago-house'] as const) {
      const pEntry = byTarget.get(`lineage.houses.${hid}.prior_split_authority`);
      const hasPrior = Boolean(w.lineage.houses[hid]?.prior_split_authority);
      const abdRecorded = abd.houses[hid]?.verdict === 'recorded';
      if (pEntry?.allowed) {
        if (!hasPrior) errors.push(`missing prior_split_authority on ${hid}`);
        if (!abdRecorded) errors.push(`abdication verdict not recorded for ${hid}`);
      } else {
        if (hasPrior) errors.push(`disallowed prior_split_authority on ${hid}`);
        if (abdRecorded) errors.push(`abdication verdict unexpectedly recorded for ${hid}`);
      }
    }

    // 5. 外交関係（R-4 が未裁定なら空、許可があれば一致）
    const relP = byTarget.get('relations.amago~mori');
    // 他圏との関係は、九州のサイドカーで置く毛利—大友だけ（#264、W-783）
    const crossRegion = JSON.stringify({ between: ['mori', 'otomo'], kind: 'hostile' });
    const allChugokuRels = w.relations.filter((r: any) =>
      r.between.some((fid: string) => CHUGOKU_FACTIONS.includes(fid as any)));
    const chugokuRels = allChugokuRels.filter((r: any) => JSON.stringify(r) !== crossRegion);
    if (allChugokuRels.length !== chugokuRels.length + 1) errors.push('mori~otomo relation mismatch');
    if (relP?.allowed && (chugokuRels.length !== 1 || chugokuRels[0].kind !== relP.value
      || [...chugokuRels[0].between].sort().join('~') !== 'amago~mori')) {
      errors.push('amago~mori relation mismatch');
    }
    if (!relP?.allowed && chugokuRels.length > 0) {
      errors.push(`disallowed relations present: ${JSON.stringify(chugokuRels)}`);
    }

    return errors;
  }

  it('V1/V3: 148件の判定が欠落・重複なくサイドカーにあり、注記・確度・能力値・共有イベント（#78）が整合する', () => {
    expect(MORI_DATA.meta.counts).toEqual({
      total: 148, adopted: 83, adopted_with_note: 33, downgraded: 4, held: 28, adjudications: 5, stats_policy: 1,
    });
    expect(MORI_DATA.meta.adjudications).toHaveLength(5);
    expect(MORI_DATA.meta.diff_vs_w175.w175_total).toBe(139);
    expect(MORI_DATA.meta.diff_vs_w175.added_items).toHaveLength(9);
    expect(MORI_DATA.meta.diff_vs_w175.core_verdict_changes).toEqual([]);

    // 148件の重複なし・内訳一致
    expect(allJudged).toHaveLength(148);
    expect(new Set(allJudged.map((r: any) => r.judgment_id)).size).toBe(148);
    const counts = allJudged.reduce<Record<string, number>>((acc, r) => {
      acc[r.verdict] = (acc[r.verdict] ?? 0) + 1;
      return acc;
    }, {});
    expect(counts).toEqual({ adopted: 83, adopted_with_note: 33, downgraded: 4, held: 28 });

    // 注記つき採用33件すべてに note、格下げ・保留は確度 null/tradition
    for (const r of allJudged) {
      if (r.verdict === 'adopted_with_note') expect(String(r.note ?? '').trim().length, r.judgment_id).toBeGreaterThan(0);
      if (r.verdict === 'downgraded' || r.verdict === 'held') {
        expect([null, 'tradition'], r.judgment_id).toContain(r.confidence);
      }
    }
    // observations の出典参照もすべて mori.sources に存在し、閲覧済み種別と整合する
    const sourceMap = new Map<string, any>(MORI_DATA.sources.map((s: any) => [s.id, s]));
    for (const obs of MORI_DATA.observations) {
      expect(obs.out_of_period).toBe(true);
      for (const sid of obs.source_ids) expect(sourceMap.has(sid), `${obs.id}:${sid}`).toBe(true);
      if (obs.evidence_type === 'official_secondary' || obs.evidence_type === 'compiled') {
        expect(obs.source_ids.some((sid: string) => {
          const s = sourceMap.get(sid);
          return s.access === 'viewed' && s.evidence_type === obs.evidence_type;
        }), obs.id).toBe(true);
      }
    }
    // 1582年高松は期間外の観測として前提を明記し、trace_targets には入れない
    const takamatsu = MORI_DATA.observations.find((o: any) => o.id === 'evt-1582-bitchu-takamatsu');
    expect(takamatsu.prerequisites.length).toBeGreaterThanOrEqual(3);
    expect(targetData.targets.some((t: any) => t.event_id === 'evt-1582-bitchu-takamatsu')).toBe(false);

    // 能力値35件はすべて model / confidence: null
    const statsRecs = MORI_DATA.records.filter((r: any) => r.kind === 'stats');
    expect(statsRecs).toHaveLength(35);
    for (const sr of statsRecs) {
      expect(sr).toMatchObject({ verdict: 'not_applicable', basis: 'model', evidence_type: 'model', confidence: null });
    }

    // V3(b): data/national/sources/ 全体で共有イベント3件の正本が各1件で、相手側の判定ID・出典を追える
    const sourcesDir = resolve(__dirname, '../../../data/national/sources');
    const sharedIds = [
      { id: 'evt-1561-moji', alias: 'W167-E16', partnerSources: ['W167-S42'] },
      { id: 'evt-1566-mimura-death', alias: 'W164-E11', partnerSources: ['W164-S10', 'W164-S20', 'W164-P04'] },
      { id: 'evt-1567-myozenji', alias: 'W164-E12', partnerSources: ['W164-S10', 'W164-P04'] },
    ];
    const allSidecarFiles = readdirSync(sourcesDir).filter((f) => f.endsWith('.json'));
    const allEventEntries: { file: string; entry: any }[] = [];
    for (const file of allSidecarFiles) {
      const doc = JSON.parse(readFileSync(resolve(sourcesDir, file), 'utf-8'));
      for (const bucket of ['records', 'observations']) {
        for (const entry of (doc[bucket] ?? [])) {
          if (entry && typeof entry.id === 'string' && sharedIds.some((s) => s.id === entry.id)) {
            allEventEntries.push({ file, entry });
          }
        }
      }
    }
    for (const spec of sharedIds) {
      const matches = allEventEntries.filter((x) => x.entry.id === spec.id);
      expect(matches, spec.id).toHaveLength(1);
      expect(matches[0].file, spec.id).toBe('mori.json');
      expect(matches[0].entry.canonical).toBe(true);
      expect(matches[0].entry.aliases).toContain(spec.alias);
      for (const ps of spec.partnerSources) {
        expect(matches[0].entry.source_ids, `${spec.id}:${ps}`).toContain(ps);
        // W164-S10 は丹波統合（Issue #89）で本文を確認した
        expect(sourceMap.get(ps), ps).toMatchObject(ps === 'W164-S10'
          ? { access: 'viewed', evidence_type: 'official_secondary' }
          : { access: 'cited_only', evidence_type: 'unverified' });
      }
    }
  });

  it('V2/V5: 配置一覧と世界・先例台帳・生年規則が完全一致し、反例がすべて失敗する', () => {
    expect(verifyMoriPlacements(world, abdication, effectivePlacements, MORI_DATA.sources)).toEqual([]);

    // 反例1: 非Wikipedia出典はあるが生年が配置不可の人物（吉川元春）に生年を入れると失敗する（V5 / V2）
    const badBirthWorld = structuredClone(world);
    badBirthWorld.persons['kikkawa-motoharu'].birth_month = 1530 * 12 + 1;
    expect(verifyMoriPlacements(badBirthWorld, abdication, effectivePlacements, MORI_DATA.sources))
      .toContainEqual(expect.stringContaining('birth_month not allowed for kikkawa-motoharu'));

    // 反例1b: 生年だけ裁定対象にした場合、人物自体は残り生年だけを入れると失敗する
    const adjBirthPlacements = structuredClone(effectivePlacements).map((p: any) =>
      p.target === 'persons.kobayakawa-takakage.birth_month'
        ? { ...p, allowed: false, value: null, adjudication: 'SIM-BIRTH' } : p);
    expect(verifyMoriPlacements(world, abdication, adjBirthPlacements, MORI_DATA.sources))
      .toContainEqual(expect.stringContaining('birth_month not allowed for kobayakawa-takakage'));
    const noTakakageBirthWorld = structuredClone(world);
    delete noTakakageBirthWorld.persons['kobayakawa-takakage'].birth_month;
    expect(verifyMoriPlacements(noTakakageBirthWorld, abdication, adjBirthPlacements, MORI_DATA.sources)).toEqual([]);

    // 反例2: 分岐A'で未裁定の de_facto_leader を world に入れると失敗する
    const badDeFactoWorld = structuredClone(world);
    badDeFactoWorld.factions.mori.de_facto_leader = 'mori-motonari';
    expect(verifyMoriPlacements(badDeFactoWorld, abdication, effectivePlacements, MORI_DATA.sources))
      .toContainEqual(expect.stringContaining('mori.de_facto_leader not allowed'));

    // 反例3: 分岐B（実権の事実自体が未裁定で prior_split_authority が allowed: false）なら先例を入れると失敗する
    const branchBPlacements = structuredClone(effectivePlacements).map((p: any) =>
      p.target === 'lineage.houses.mori-house.prior_split_authority'
        ? { ...p, allowed: false, value: null, adjudication: 'SIM-B' } : p);
    expect(verifyMoriPlacements(world, abdication, branchBPlacements, MORI_DATA.sources))
      .toContainEqual(expect.stringContaining('disallowed prior_split_authority on mori-house'));

    // 反例4: R-4 の配置が許可されていなければ失敗する
    const denied = effectivePlacements.map((p: any) => p.target === 'relations.amago~mori'
      ? { ...p, allowed: false, value: null } : p);
    expect(verifyMoriPlacements(world, abdication, denied, MORI_DATA.sources))
      .toContainEqual(expect.stringContaining('disallowed relations present'));
  });

  it('V4: 重点の構造（隆元・元就・晴久・義久・系譜・没年除外）と輝元の幼少・指揮官除外（生年あり/なし両方）', () => {
    expect(world.factions.mori).toMatchObject({
      head: 'mori-takamoto', heirs: ['mori-terumoto'], heir_status: 'partial', house: 'mori-house',
      seat_region: 'aki',
    });
    const controllers: Record<string, string | null> = {
      aki: 'mori', suo: 'mori', nagato: 'mori', izumo: 'amago', iwami: null, bingo: null,
    };
    for (const id of CHUGOKU_ACTIVE_REGIONS) {
      expect(world.regions[id], id).toMatchObject({
        controller: controllers[id], terrain: 'plain', population: ['bingo', 'iwami'].includes(id) ? 9000 : 10000, kokudaka: ['bingo', 'iwami'].includes(id) ? 2700 : 3000,
        garrison: ['bingo', 'iwami'].includes(id) ? 450 : 500, mobilizable_troops: ['bingo', 'iwami'].includes(id) ? 180 : 200, supply_stock: ['bingo', 'iwami'].includes(id) ? 180 : 200,
      });
    }
    for (const id of CHUGOKU_FACTIONS) expect(world.factions[id].stub).toBeUndefined();
    expect(world.factions.mori.de_facto_leader).toBeUndefined();
    expect(world.persons['mori-motonari'].role).toBe('retainer');
    expect(world.factions.amago).toMatchObject({
      head: 'amago-haruhisa', heirs: ['amago-yoshihisa'], heir_status: 'partial', house: 'amago-house',
      seat_region: 'izumo',
    });
    for (const hid of CHUGOKU_HOUSES) expect(world.lineage.houses, hid).toHaveProperty(hid);
    expect(world.lineage.houses['mori-house'].prior_split_authority).toBeDefined();
    expect(world.lineage.houses['amago-house'].prior_split_authority).toBeUndefined();
    expect(world.lineage.memberships).toEqual(expect.arrayContaining([
      { person: 'kikkawa-motoharu', house: 'mori-house', kind: 'birth', from: null, to: null },
      { person: 'kikkawa-motoharu', house: 'kikkawa-house', kind: 'adoption', from: null, to: null },
      { person: 'kobayakawa-takakage', house: 'mori-house', kind: 'birth', from: null, to: null },
      { person: 'kobayakawa-takakage', house: 'kobayakawa-house', kind: 'adoption', from: null, to: null },
      { person: 'shishido-takaie', house: 'shishido-house', kind: 'birth', from: null, to: null },
    ]));
    expect(world.lineage.parentage).toMatchObject({
      'mori-takamoto': { father: 'mori-motonari', mother: null },
      'kikkawa-motoharu': { father: 'mori-motonari', mother: null },
      'kobayakawa-takakage': { father: 'mori-motonari', mother: null },
      'mori-terumoto': { father: 'mori-takamoto', mother: null },
      'amago-yoshihisa': { father: 'amago-haruhisa', mother: null },
    });

    // 生年あり（実データ）: エンジン初期化後に輝元は適格後継候補で minor=true、freeCommanders に入らない
    const startMonth = monthIndex(world.period.start[0], world.period.start[1]);
    const engineWithBirth = new IncidentEngine(structuredClone(world) as State, { worldSeed: 0, amplitude: 0 });
    expect(engineWithBirth.state.persons['mori-terumoto'].minor).toBe(true);
    expect(evaluateHeirs(engineWithBirth.state, 'mori', startMonth)[0]).toBe('mori-terumoto');
    expect(freeCommanders(engineWithBirth.state, 'mori')).not.toContain('mori-terumoto');
    expect(evaluateHeirs(engineWithBirth.state, 'amago', startMonth)[0]).toBe('amago-yoshihisa');

    // 生年なし + minor: true の場合でも、後継候補で minor=true かつ freeCommanders に入らない
    const noBirthMinorWorld = structuredClone(world);
    delete noBirthMinorWorld.persons['mori-terumoto'].birth_month;
    noBirthMinorWorld.persons['mori-terumoto'].minor = true;
    const engineMinorFlag = new IncidentEngine(noBirthMinorWorld as State, { worldSeed: 0, amplitude: 0 });
    expect(engineMinorFlag.state.persons['mori-terumoto'].minor).toBe(true);
    expect(evaluateHeirs(engineMinorFlag.state, 'mori', startMonth)[0]).toBe('mori-terumoto');
    expect(freeCommanders(engineMinorFlag.state, 'mori')).not.toContain('mori-terumoto');

    // 反例: 生年も minor も無いと freeCommanders に入ってしまうこと（§3.3 の根拠確認）
    const neitherWorld = structuredClone(world);
    delete neitherWorld.persons['mori-terumoto'].birth_month;
    delete neitherWorld.persons['mori-terumoto'].minor;
    const engineNeither = new IncidentEngine(neitherWorld as State, { worldSeed: 0, amplitude: 0 });
    expect(freeCommanders(engineNeither.state, 'mori')).toContain('mori-terumoto');
  });

  it('旧W-165の拠点保留を保存し、新史料の候補のみ別に照合する（#264）', () => {
    const records = MORI_DATA.records.filter((r: any) => r.kind === 'resource_base');
    expect(records).toHaveLength(3);
    expect(records.filter((r: any) => !r.in_world).map((r: any) => [r.person, r.verdict]))
      .toEqual([['kikkawa-motoharu', 'held']]);
    expect(MORI_DATA.placements.find((p: any) => p.target === 'persons.honjo-tsunemitsu').allowed).toBe(false);
    expect(draft.candidates.map((c: any) => c.id)).toEqual(['kikkawa-motoharu', 'honjo-tsunemitsu', 'yonehara-tsunahiro']);
    expect(draft.status).toBe('reviewed_pending_owner');
    expect(draft.review).toMatchObject({ id: 'W-778', reviewer: 'つむぎ' });
    expect(draft.candidates.map((c: any) => c.review)).toEqual([
      { person: 'adopted', resource_base: 'adopted', source_review: 'W-778' },
      { person: 'adopted_with_note', house: 'adopted_with_note', resource_base: 'adopted_no_base', source_review: 'W-778' },
      { person: 'adopted_with_note', house: 'adopted_with_note', resource_base: 'adopted_with_note', source_review: 'W-778' },
    ]);
    expect(world.regions.aki.resource_bases).toEqual(['kobayakawa-takakage', 'shishido-takaie', 'kikkawa-motoharu']);
    expect(world.regions.izumo.resource_bases).toEqual(['yonehara-tsunahiro']);
    expect(world.regions.iwami.resource_bases).toBeUndefined();
    for (const c of draft.candidates) {
      const p = c.placement;
      expect(world.persons[c.id]).toMatchObject({ alive: true, faction: p.faction, role: p.role });
      for (const id of c.source_ids) expect(MORI_DATA.sources.find((r: any) => r.id === id))
        .toMatchObject({ access: 'viewed', evidence_type: 'official_secondary' });
      const bases = Object.entries(world.regions).filter(([,r]) => (r as any).resource_bases?.includes(c.id)).map(([id]) => id);
      expect(bases).toEqual(p.resource_base_region ? [p.resource_base_region] : []);
      if (p.house) {
        expect(world.persons[c.id]).toMatchObject({ stats: p.stats, active_campaign_id: null });
        expect(world.persons[c.id]).not.toHaveProperty('birth_month');
        expect(p.stats_basis).toBe('model');
        expect(world.lineage.houses[p.house]).toEqual({});
        expect(world.lineage.memberships).toContainEqual({ person: c.id, house: p.house, kind: 'birth', from: null, to: null });
      }
    }
  });
});

describe('四国・長宗我部データの統合（Issue #92）', () => {
  const SHIKOKU_DATA = shikoku as any;
  const SHIKOKU_ADDED_PERSONS = [
    'chosokabe-kunichika', 'chosokabe-motochika', 'motoyama-shigetoki', 'aki-kunitora', 'ichijo-kanesada',
    'kono-michinobu-sakyo', 'saionji-sanekiyo', 'utsunomiya-toyotsuna', 'kagawa-yukikage',
    'miyoshi-jikkyu', 'sogo-kazumasa', 'atagi-fuyuyasu', 'miyoshi-yoshitsugu', 'kosokabe-chikayasu',
    // 2026-12-30 四国の追加4名（オーナー承認済み）
    'akiyama-hyogonosuke', 'ono-naoshige', 'tosa-ichijo-yasumasa', 'yoshida-shigetoshi',
  ] as const;
  const SHIKOKU_UNPLACED_PERSONS = [
    'kira-chikasada', 'kosokabe-chikahide', 'tsuno-sadakatsu', 'hisatake-chikanobu',
    'fukutome-chikamasa', 'tani-tadazumi', 'kono-michinao-danjo', 'kono-michinao-ushifuku', 'kono-michiyoshi',
    'saionji-kinhiro', 'doi-kiyoyoshi', 'hiraoka-fusazane', 'miyoshi-nagaharu', 'sogo-masayasu',
    'hosokawa-saneyuki', 'shinohara-nagafusa', 'shinohara-jiton', 'kozai-yoshikiyo',
    'kurushima-michiyasu', 'murakami-takeyoshi',
  ] as const;
  const SHIKOKU_HOUSES = [
    'chosokabe-house', 'motoyama-house', 'aki-tosa-house', 'tosa-ichijo-house',
    'kono-house', 'saionji-iyo-house', 'utsunomiya-iyo-house', 'kagawa-sanuki-house', 'sogo-house',
  ] as const;
  const SHIKOKU_PROVINCE_REGIONS = ['tosa', 'iyo', 'awa', 'sanuki', 'awaji'] as const;
  const allJudged = [...SHIKOKU_DATA.records, ...SHIKOKU_DATA.castles]
    .filter((r: any) => typeof r.judgment_id === 'string');

  /** V2/V2a 用の照合器。旧13名・親泰と追加4名の属性・系譜・関係・未配置除外を完全一致で検査する。 */
  function verifyShikokuWorld(w: any): string[] {
    const errors: string[] = [];
    const addedSet = new Set<string>(SHIKOKU_ADDED_PERSONS);
    const factionSet = new Set<string>(SHIKOKU_STUB_FACTIONS);

    // 1. 勢力・地域・人物の配置集合
    for (const fid of SHIKOKU_STUB_FACTIONS) {
      if (!w.factions[fid]) errors.push(`missing faction: ${fid}`);
    }
    for (const rid of SHIKOKU_LOCAL_REGIONS) {
      if (!w.regions[rid]) errors.push(`missing region: ${rid}`);
    }
    const shikokuFactionPersons = Object.keys(w.persons)
      .filter((id) => factionSet.has(w.persons[id].faction))
      .sort();
    const expectedShikokuFactionPersons = SHIKOKU_ADDED_PERSONS
      .filter((id) => !['miyoshi-jikkyu', 'sogo-kazumasa', 'atagi-fuyuyasu', 'miyoshi-yoshitsugu'].includes(id))
      .sort();
    if (JSON.stringify(shikokuFactionPersons) !== JSON.stringify(expectedShikokuFactionPersons)) {
      errors.push(`shikoku faction persons mismatch: ${shikokuFactionPersons.join(',')}`);
    }
    for (const pid of SHIKOKU_ADDED_PERSONS) {
      if (!w.persons[pid]) errors.push(`missing added person: ${pid}`);
    }
    for (const pid of SHIKOKU_UNPLACED_PERSONS) {
      if (w.persons[pid]) errors.push(`unplaced person present in persons: ${pid}`);
      if (w.lineage.parentage[pid]) errors.push(`unplaced person present in parentage: ${pid}`);
      if (w.lineage.memberships.some((m: any) => m.person === pid)) errors.push(`unplaced person present in memberships: ${pid}`);
      if (w.lineage.unions.some((u: any) => u.a === pid || u.b === pid)) errors.push(`unplaced person present in unions: ${pid}`);
    }

    // 2. V2a: 旧13名・親泰と追加4名の属性マップ（キーの有無を含む完全一致）
    const expectedBirth: Record<string, number | undefined> = Object.fromEntries(
      // 国親1504・兼定1543は Issue #254 で配置（裁定 C-3 と格下げより後の指示）
      SHIKOKU_ADDED_PERSONS.map((id) => [id, ({
        'kagawa-yukikage': 18325, 'chosokabe-kunichika': 1504 * 12 + 1, 'ichijo-kanesada': 1543 * 12 + 1,
      } as Record<string, number>)[id]]),
    );
    const expectedHealth: Record<string, string | undefined> = Object.fromEntries(
      SHIKOKU_ADDED_PERSONS.map((id) => [id, id === 'chosokabe-kunichika' ? 'frail' : undefined]),
    );
    const expectedMinor: Record<string, boolean | undefined> = Object.fromEntries(
      SHIKOKU_ADDED_PERSONS.map((id) => [id, id === 'miyoshi-yoshitsugu' ? true : undefined]),
    );
    const expectedRole: Record<string, string> = {
      'chosokabe-kunichika': 'head',
      'chosokabe-motochika': 'heir',
      'kosokabe-chikayasu': 'lord',
      'motoyama-shigetoki': 'head',
      'aki-kunitora': 'head',
      'ichijo-kanesada': 'head',
      'kono-michinobu-sakyo': 'head',
      'saionji-sanekiyo': 'head',
      'utsunomiya-toyotsuna': 'head',
      'kagawa-yukikage': 'head',
      'miyoshi-jikkyu': 'retainer',
      'sogo-kazumasa': 'lord',
      'atagi-fuyuyasu': 'lord',
      'miyoshi-yoshitsugu': 'retainer',
      'akiyama-hyogonosuke': 'retainer',
      'ono-naoshige': 'retainer',
      'tosa-ichijo-yasumasa': 'retainer',
      'yoshida-shigetoshi': 'retainer',
    };
    const expectedFaction: Record<string, string> = {
      'chosokabe-kunichika': 'chosokabe',
      'chosokabe-motochika': 'chosokabe',
      'kosokabe-chikayasu': 'chosokabe',
      'motoyama-shigetoki': 'motoyama',
      'aki-kunitora': 'aki-tosa',
      'ichijo-kanesada': 'tosa-ichijo',
      'kono-michinobu-sakyo': 'kono',
      'saionji-sanekiyo': 'saionji-iyo',
      'utsunomiya-toyotsuna': 'utsunomiya-iyo',
      'kagawa-yukikage': 'kagawa-sanuki',
      'miyoshi-jikkyu': 'miyoshi',
      'sogo-kazumasa': 'miyoshi',
      'atagi-fuyuyasu': 'miyoshi',
      'miyoshi-yoshitsugu': 'miyoshi',
      'akiyama-hyogonosuke': 'kagawa-sanuki',
      'ono-naoshige': 'kono',
      'tosa-ichijo-yasumasa': 'tosa-ichijo',
      'yoshida-shigetoshi': 'chosokabe',
    };

    for (const pid of SHIKOKU_ADDED_PERSONS) {
      const p = w.persons[pid];
      if (!p) continue;
      if (p.faction !== expectedFaction[pid]) errors.push(`faction mismatch for ${pid}: ${p.faction}`);
      if (p.role !== expectedRole[pid]) errors.push(`role mismatch for ${pid}: ${p.role}`);
      const hasBirthKey = Object.prototype.hasOwnProperty.call(p, 'birth_month');
      if (expectedBirth[pid] === undefined) {
        if (hasBirthKey) errors.push(`unexpected birth_month on ${pid}: ${p.birth_month}`);
      } else if (!hasBirthKey || p.birth_month !== expectedBirth[pid]) {
        errors.push(`birth_month mismatch on ${pid}: ${p.birth_month}`);
      }
      const hasHealthKey = Object.prototype.hasOwnProperty.call(p, 'health');
      if (expectedHealth[pid] === undefined) {
        if (hasHealthKey) errors.push(`unexpected health on ${pid}: ${p.health}`);
      } else if (!hasHealthKey || p.health !== expectedHealth[pid]) {
        errors.push(`health mismatch on ${pid}: ${p.health}`);
      }
      const hasMinorKey = Object.prototype.hasOwnProperty.call(p, 'minor');
      if (expectedMinor[pid] === undefined) {
        if (hasMinorKey) errors.push(`unexpected minor on ${pid}: ${p.minor}`);
      } else if (!hasMinorKey || p.minor !== expectedMinor[pid]) {
        errors.push(`minor mismatch on ${pid}: ${p.minor}`);
      }
      if (Object.keys(p).some((k) => /died|death/.test(k))) {
        errors.push(`death field present on ${pid}`);
      }
    }

    // 3. 父子・所属（#264の親泰は養家のみ）
    const addedParentage = Object.fromEntries(
      Object.entries<any>(w.lineage.parentage).filter(([child]) => addedSet.has(child)),
    );
    const expectedParentage = {
      'chosokabe-motochika': { father: 'chosokabe-kunichika', mother: null },
      'miyoshi-yoshitsugu': { father: 'sogo-kazumasa', mother: null },
      'kosokabe-chikayasu': { father: 'chosokabe-kunichika', mother: null },
    };
    if (JSON.stringify(addedParentage) !== JSON.stringify(expectedParentage)) {
      errors.push(`parentage mismatch: ${JSON.stringify(addedParentage)}`);
    }
    const addedMemberships = w.lineage.memberships.filter((m: any) => addedSet.has(m.person));
    for (const m of addedMemberships) {
      if (m.kind === 'adoption' && !(m.person === 'kosokabe-chikayasu' && m.house === 'kosokabe-house')) errors.push(`disallowed adoption membership: ${m.person}->${m.house}`);
    }
    const expectedMemberships = [
      { person: 'chosokabe-kunichika', house: 'chosokabe-house', kind: 'birth', from: null, to: null },
      { person: 'chosokabe-motochika', house: 'chosokabe-house', kind: 'birth', from: null, to: null },
      { person: 'motoyama-shigetoki', house: 'motoyama-house', kind: 'birth', from: null, to: null },
      { person: 'aki-kunitora', house: 'aki-tosa-house', kind: 'birth', from: null, to: null },
      { person: 'ichijo-kanesada', house: 'tosa-ichijo-house', kind: 'birth', from: null, to: null },
      { person: 'kono-michinobu-sakyo', house: 'kono-house', kind: 'birth', from: null, to: null },
      { person: 'saionji-sanekiyo', house: 'saionji-iyo-house', kind: 'birth', from: null, to: null },
      { person: 'utsunomiya-toyotsuna', house: 'utsunomiya-iyo-house', kind: 'birth', from: null, to: null },
      { person: 'kagawa-yukikage', house: 'kagawa-sanuki-house', kind: 'birth', from: null, to: null },
      { person: 'miyoshi-jikkyu', house: 'miyoshi-house', kind: 'birth', from: null, to: null },
      { person: 'sogo-kazumasa', house: 'miyoshi-house', kind: 'birth', from: null, to: null },
      { person: 'atagi-fuyuyasu', house: 'miyoshi-house', kind: 'birth', from: null, to: null },
      { person: 'miyoshi-yoshitsugu', house: 'sogo-house', kind: 'birth', from: null, to: null },
      { person: 'kosokabe-chikayasu', house: 'kosokabe-house', kind: 'adoption', from: null, to: null },
    ];
    if (JSON.stringify(addedMemberships) !== JSON.stringify(expectedMemberships)) {
      errors.push(`memberships mismatch: ${JSON.stringify(addedMemberships)}`);
    }

    // 4. 外交関係（#430 裁定C-1承認により長宗我部–本山の war のみ許可し、その他の四国勢力関係は禁止）
    const shikokuRels = w.relations.filter((r: any) => r.between.some((fid: string) => factionSet.has(fid)));
    const isTosaWar = (r: any) => r.kind === 'war' && JSON.stringify([...r.between].sort()) === JSON.stringify(['chosokabe', 'motoyama']);
    if (!shikokuRels.some(isTosaWar)) {
      errors.push('missing chosokabe~motoyama war relation');
    }
    const disallowedRels = shikokuRels.filter((r: any) => !isTosaWar(r));
    if (disallowedRels.length > 0) {
      errors.push(`disallowed shikoku relations present: ${JSON.stringify(disallowedRels)}`);
    }

    return errors;
  }

  it('V1/V3: 133件の判定が欠落・重複なくサイドカーにあり、注記・確度・能力値・観測・audit が整合する', () => {
    expect(SHIKOKU_DATA.meta.inputs.final_check.sha256).toBe('228a92698a12ec04bb2423371ccb26aa4fdfa4b4ef6179e457c620d759ad873c');
    expect(SHIKOKU_DATA.meta.branch).toBe('A');
    expect(SHIKOKU_DATA.meta.counts).toEqual({
      total: 133, adopted: 76, adopted_with_note: 31, downgraded_attributes: 1, held: 26, adjudications: 4,
    });
    expect(SHIKOKU_DATA.meta.adjudications.map((a: any) => a.id)).toEqual(['C-1', 'C-2', 'C-3', 'C-4']);
    expect(SHIKOKU_DATA.audit).toContainEqual(expect.objectContaining({
      kind: 'verdict_change_vs_w176', id: 'saionji-kinhiro', from: 'adopted', to: 'adopted_with_note',
    }));
    expect(SHIKOKU_DATA.audit).toContainEqual(expect.objectContaining({
      kind: 'attribute_downgrade', id: 'ichijo-kanesada.birth_month', verdict: 'downgraded',
    }));

    expect(allJudged).toHaveLength(133);
    expect(new Set(allJudged.map((r: any) => r.judgment_id)).size).toBe(133);
    const counts = allJudged.reduce<Record<string, number>>((acc, r) => {
      acc[r.verdict] = (acc[r.verdict] ?? 0) + 1;
      return acc;
    }, {});
    expect(counts).toEqual({ adopted: 76, adopted_with_note: 31, held: 26 });

    for (const r of allJudged) {
      expect(r.evidence_type, r.judgment_id).not.toBe('official_summary');
      if (r.verdict === 'adopted_with_note') expect(String(r.note ?? '').trim().length, r.judgment_id).toBeGreaterThan(0);
      if (r.verdict === 'held' || r.verdict === 'downgraded') {
        expect([null, 'tradition'], r.judgment_id).toContain(r.confidence);
      }
    }

    // 能力値35件はすべて model / confidence: null
    const statsRecs = SHIKOKU_DATA.records.filter((r: any) => r.kind === 'stats');
    expect(statsRecs).toHaveLength(35);
    for (const sr of statsRecs) {
      expect(sr).toMatchObject({ verdict: 'not_applicable', evidence_type: 'model', confidence: null });
    }

    // 1582年四国方面軍の発進地は住吉・大坂・岸和田（堺ではない）。trace_targets には入れない
    const expObs = SHIKOKU_DATA.observations.find((o: any) => o.id === 'obs-1582-shikoku-expedition');
    expect(expObs).toBeDefined();
    expect(expObs.out_of_period).toBe(true);
    expect(expObs.staging_grounds).toEqual(['住吉', '大坂', '岸和田']);
    expect(expObs.staging_grounds).not.toContain('堺');
    expect(expObs.prerequisites.length).toBeGreaterThanOrEqual(3);
    expect(targetData.targets.some((t: any) => /shikoku|nakatomigawa/i.test(t.event_id))).toBe(false);
    // kinai.json の W159-YOSHITSUGU-PARENT は判定を held のまま保ち、W166-R26 への参照注記を持つ
    const yoshitsuguParent = (kinai.records as any[]).find((r) => r.claim_id === 'W159-YOSHITSUGU-PARENT');
    expect(yoshitsuguParent.verdict).toBe('held');
    expect(yoshitsuguParent.note).toContain('W166-R26');
  });

  it('V2/V2a: 配置一覧・許可属性（birth_month・health・minor・role・系譜・関係）が完全一致し、反例がすべて失敗する', () => {
    expect(verifyShikokuWorld(world)).toEqual([]);
    // 裁定対象の birth_month 不在を明示確認
    for (const id of ['chosokabe-motochika']) {
      expect(world.persons[id], id).not.toHaveProperty('birth_month');
    }
    expect(world.persons['kagawa-yukikage'].birth_month).toBe(1527 * 12 + 1);
    expect(world.persons['chosokabe-kunichika'].health).toBe('frail');
    expect(world.persons['miyoshi-yoshitsugu'].minor).toBe(true);

    // 反例1: 国親の生年を別の値にすると失敗する
    const badKunichikaBirth = structuredClone(world);
    badKunichikaBirth.persons['chosokabe-kunichika'].birth_month = 1505 * 12 + 1;
    expect(verifyShikokuWorld(badKunichikaBirth)).toContainEqual(expect.stringContaining('birth_month mismatch on chosokabe-kunichika'));

    // 反例2: 裁定C-2の元親に生年を足す・兼定の生年を外すと失敗する
    const badMotochikaBirth = structuredClone(world);
    badMotochikaBirth.persons['chosokabe-motochika'].birth_month = 1539 * 12 + 1;
    expect(verifyShikokuWorld(badMotochikaBirth)).toContainEqual(expect.stringContaining('unexpected birth_month on chosokabe-motochika'));
    const badKanesadaBirth = structuredClone(world);
    delete badKanesadaBirth.persons['ichijo-kanesada'].birth_month;
    expect(verifyShikokuWorld(badKanesadaBirth)).toContainEqual(expect.stringContaining('birth_month mismatch on ichijo-kanesada'));

    // 反例3: 一存の十河家養子を足すと失敗する
    const badAdoption = structuredClone(world);
    badAdoption.lineage.memberships.push({ person: 'sogo-kazumasa', house: 'sogo-house', kind: 'adoption', from: null, to: null });
    expect(verifyShikokuWorld(badAdoption)).toContainEqual(expect.stringContaining('disallowed adoption membership: sogo-kazumasa->sogo-house'));

    // 反例4: 許可外の四国勢力間関係を足すと失敗する
    const badRel = structuredClone(world);
    badRel.relations.push({ between: ['aki-tosa', 'chosokabe'], kind: 'war' });
    expect(verifyShikokuWorld(badRel)).toContainEqual(expect.stringContaining('disallowed shikoku relations present'));

    // 反例5: 義継の minor を外すと失敗する
    const badMinor = structuredClone(world);
    delete badMinor.persons['miyoshi-yoshitsugu'].minor;
    expect(verifyShikokuWorld(badMinor)).toContainEqual(expect.stringContaining('minor mismatch on miyoshi-yoshitsugu'));
  });

  it('V4/V5: 重点の構造（国親当主・元親唯一後継・義継幼少除外・阿波・淡路は三好・3国無支配・局地10拠点・重複共有IDなし・地図配置）', () => {
    expect(world.factions.chosokabe).toMatchObject({
      head: 'chosokabe-kunichika', heirs: ['chosokabe-motochika'], heir_status: 'partial',
      house: 'chosokabe-house', home_region: 'tosa_okou',
    });
    for (const fid of SHIKOKU_STUB_FACTIONS) {
      expect(world.factions[fid], fid).not.toHaveProperty('stub');
      expect(world.factions[fid].treasury_supply, fid).toBe(0);
    }
    for (const hid of SHIKOKU_HOUSES) expect(world.lineage.houses, hid).toHaveProperty(hid);
    for (const rid of SHIKOKU_PROVINCE_REGIONS) {
      expect(world.regions[rid].controller, rid).toBe(['awa', 'awaji'].includes(rid) ? 'miyoshi' : null);
    }
    for (const rid of SHIKOKU_LOCAL_REGIONS) {
      if (rid === 'tosa_okou' || rid === 'tosa_motoyama') {
        expect(world.regions[rid], rid).toMatchObject({
          occupier: null, occupying_campaign_id: null, occupation_months: 0,
          neighbors: [rid === 'tosa_okou' ? 'tosa_motoyama' : 'tosa_okou'],
          population: 2000, kokudaka: 600, devastation: 0, garrison: 100, mobilizable_troops: 40, supply_stock: 40,
          appraised_kokudaka: 19640,
        });
      } else {
        expect(world.regions[rid], rid).toMatchObject({
          occupier: null, occupying_campaign_id: null, occupation_months: 0,
          neighbors: [], population: 0, kokudaka: 0, devastation: 0, garrison: 0, mobilizable_troops: 0, supply_stock: 0,
        });
      }
      expect(Object.keys(world.regions[rid].crossings ?? {}), rid).toEqual([]);
      // V9: 中部シートには出ず、全国シートに拠点と面がある
      expect(CHUBU_GEO.sites, rid).not.toHaveProperty(rid);
      expect(NATIONAL_GEO.sites, rid).toHaveProperty(rid);
      expect(NATIONAL_GEO.shapes, rid).toHaveProperty(rid);
    }
    // 河野通宣の1560-10任官（左京大夫）を表示名に遡及しない
    expect(world.persons['kono-michinobu-sakyo'].name).toBe('河野通宣');
    expect(world.persons['kono-michinobu-sakyo'].name).not.toContain('左京大夫');

    // 義継は minor: true により freeCommanders から除外される
    const engine = new IncidentEngine(structuredClone(world) as State, { worldSeed: 0, amplitude: 0 });
    expect(engine.state.persons['miyoshi-yoshitsugu'].minor).toBe(true);
    expect(freeCommanders(engine.state, 'miyoshi')).not.toContain('miyoshi-yoshitsugu');
    expect(evaluateHeirs(engine.state, 'chosokabe', monthIndex(1560, 5))[0]).toBe('chosokabe-motochika');

    // V5: 重複ID・三好5名および来島・村上の別IDが存在しない
    const allPersonIds = Object.keys(world.persons);
    expect(new Set(allPersonIds).size).toBe(allPersonIds.length);
    const miyoshiIds = allPersonIds.filter((id) => /miyoshi|sogo|atagi/.test(id)).sort();
    expect(miyoshiIds).toEqual([
      'atagi-fuyuyasu', 'miyoshi-jikkyu', 'miyoshi-nagayoshi', 'miyoshi-yoshioki', 'miyoshi-yoshitsugu', 'sogo-kazumasa',
    ]);
    expect(allPersonIds.filter((id) => /kurushima|murakami-takeyoshi|noshima/.test(id))).toEqual([]);
  });
});

describe('北陸・飛騨データの統合（Issue #95）', () => {
  const HOKURIKU_DATA = hokuriku as any;
  const HOKURIKU_FACTIONS = ['hatakeyama-noto', 'shiina'] as const;
  const HOKURIKU_HOUSES = ['hatakeyama-noto-house', 'shiina-house'] as const;
  const HOKURIKU_PERSONS = [
    'hatakeyama-yoshitsuna', 'cho-tsugutsura', 'yusa-tsugumitsu', 'shiina-yasutane',
    'kozaki-magogoro', 'igawa-mitsunobu', // Issue #264 工程2
  ] as const;
  const allJudged = [...HOKURIKU_DATA.records, ...HOKURIKU_DATA.castles, ...HOKURIKU_DATA.observations]
    .filter((r: any) => typeof r.judgment_id === 'string');
  const judgedById = new Map<string, any>(allJudged.map((r: any) => [r.judgment_id, r]));
  const sourceMap = new Map<string, any>(HOKURIKU_DATA.sources.map((s: any) => [s.id, s]));
  for (const r of HOKURIKU_DATA.local_seat_placement_20261231.supplemental_judgments) judgedById.set(r.judgment_id,r);

  it('V1: 162件の判定を過不足なく保持し、world 追加分が §2-2 許可表と完全一致・見送り/保留/裁定対象が0件', () => {
    expect(allJudged).toHaveLength(162);
    expect(new Set(allJudged.map((r: any) => r.judgment_id)).size).toBe(162);
    const verdictCounts = allJudged.reduce<Record<string, number>>((acc, r) => {
      acc[r.verdict] = (acc[r.verdict] ?? 0) + 1;
      return acc;
    }, {});
    expect(verdictCounts).toEqual({ adopted: 79, adopted_with_note: 45, held: 38 });
    expect(HOKURIKU_DATA.meta.counts).toMatchObject({
      total: 162, adopted: 79, adopted_with_note: 45, downgraded: 0, held: 38,
    });

    // 勢力・家・人物・拠点の許可表と完全一致
    expect(world.factions['hatakeyama-noto']).toEqual({
      exists: true, status: 'active', head: 'hatakeyama-yoshitsuna', heir_status: 'unknown', heirs: [],
      house: 'hatakeyama-noto-house', home_region: 'noto_nanao',
      treasury_supply: 0, maintainable_troops: 0, exhaustion: 0,
    });
    expect(world.factions.shiina).toEqual({
      exists: true, status: 'active', head: 'shiina-yasutane', heir_status: 'unknown', heirs: [],
      house: 'shiina-house', home_region: 'etchu_matsukura',
      treasury_supply: 0, maintainable_troops: 0, exhaustion: 0,
    });
    const actualHokurikuPersons = Object.keys(world.persons)
      .filter((id) => HOKURIKU_FACTIONS.includes(world.persons[id].faction))
      .sort();
    expect(actualHokurikuPersons).toEqual([...HOKURIKU_PERSONS].sort());
    expect(world.persons['hatakeyama-yoshitsuna']).toMatchObject({ faction: 'hatakeyama-noto', role: 'head' });
    expect(world.persons['cho-tsugutsura']).toMatchObject({ faction: 'hatakeyama-noto', role: 'retainer' });
    expect(world.persons['yusa-tsugumitsu']).toMatchObject({ faction: 'hatakeyama-noto', role: 'retainer' });
    expect(world.persons['shiina-yasutane']).toMatchObject({ faction: 'shiina', role: 'head' });

    for (const [rid, controller] of [['noto_nanao', 'hatakeyama-noto'], ['etchu_matsukura', 'shiina']] as const) {
      expect(world.regions[rid]).toEqual({
        controller, occupier: null, occupying_campaign_id: null, occupation_months: 0,
        neighbors: [], terrain: 'mountain', population: 0, kokudaka: 0, devastation: 0,
        garrison: 0, mobilizable_troops: 0, supply_stock: 0,
      });
    }
    expect(patternExtra.dictionaries.geography_hierarchy).toMatchObject({
      nanao: 'noto_nanao', matsukura: 'etchu_matsukura',
    });

    // 各 controller に帰属の判定 ID と適用範囲があり、採用系かつ base / base_candidate。R04 は根拠にしない
    const controllerPlacements = HOKURIKU_DATA.placements.filter((p: any) => p.target.endsWith('.controller') && p.allowed);
    expect(controllerPlacements.map((p: any) => p.target).sort()).toEqual([
      'regions.etchu_matsukura.controller', 'regions.hida_hagiwara.controller', 'regions.noto_nanao.controller',
    ]);
    for (const cp of controllerPlacements) {
      expect(typeof cp.attribution_judgment_id).toBe('string');
      expect(cp.attribution_judgment_id).not.toBe('W169-R04');
      expect(String(cp.scope ?? '').trim().length, cp.target).toBeGreaterThan(0);
      const attr = judgedById.get(cp.attribution_judgment_id);
      expect(attr, cp.target).toBeDefined();
      expect(['adopted', 'adopted_with_note'], cp.target).toContain(attr.verdict);
      expect(['base', 'base_candidate'], cp.target).toContain(attr.relation_type);
      expect(['base', 'base_candidate'], cp.target).toContain(cp.relation_type);
      const place = judgedById.get(cp.place_judgment_id);
      expect(['adopted', 'adopted_with_note'], cp.target).toContain(place.verdict);
    }

    // 三木の萩原周辺だけを追加し、桜洞・神保・増山と光頼は見送り、4か国は無支配のまま
    for (const pid of ['miki-yoritsuna', 'jinbo-nagamoto']) {
      expect(world.persons, pid).not.toHaveProperty(pid);
    }
    for (const fid of ['jinbo']) {
      expect(world.factions, fid).not.toHaveProperty(fid);
    }
    for (const rid of ['hida_sakurabora', 'sakurado', 'etchu_masuyama', 'masuyama', 'toyama']) {
      expect(world.regions, rid).not.toHaveProperty(rid);
    }
    for (const prov of ['etchu', 'noto', 'kaga', 'hida']) {
      expect(world.regions[prov].controller, prov).toBeNull();
    }
    // 保留・格下げ・未配置人物（hold 10名・保留17名・見送り3名・顕如）が world に0件
    for (const r of allJudged.filter((x: any) => x.kind === 'person' && !x.in_world)) {
      expect(world.persons, r.id).not.toHaveProperty(r.id);
    }
    for (const r of allJudged.filter((x: any) => x.verdict === 'held' || x.verdict === 'downgraded')) {
      expect(world.persons, r.id).not.toHaveProperty(r.id);
      expect(world.factions, r.id).not.toHaveProperty(r.id);
      expect(world.regions, r.id).not.toHaveProperty(r.id);
    }
    // 北陸の新設勢力の関係は、査読済みの2組だけ（#264、W-783）
    expect(world.relations.filter((r: any) => r.between.some((f: string) => HOKURIKU_FACTIONS.includes(f as any)))).toEqual([
      { between: ['uesugi', 'shiina'], kind: 'alliance' },
      { between: ['uesugi', 'hatakeyama-noto'], kind: 'alliance' },
    ]);
    // uesugi.json の重複整合と E-D27 の向き修正
    const uShiina = (uesugi.records as any[]).find((r) => r.id === 'shiina-yasutane');
    const uJinbo = (uesugi.records as any[]).find((r) => r.id === 'jinbo-nagamoto');
    const uED27 = (uesugi.records as any[]).find((r) => r.id === 'E-D27');
    expect(uShiina.in_world).toBe(true);
    expect(uJinbo.in_world).toBe(false);
    expect(uED27.between).toEqual(['person:uesugi-kenshin', 'person:shiina-yasutane']);
  });

  it('V2: 加賀一向一揆は通常勢力にせず、design_inputs（engine_input: false）に全参照解決で記録する', () => {
    const kagaForbidden = [
      'kennyo', 'honganji', 'kaga-ikki', 'kaga-kunchu', 'kaga-kumichu', 'oyama-gobo',
      'sugiura-gennin', 'shichiri-raishu', 'shimotsuma-rairen', 'shimotsuma-raiso', 'shimotsuma-raisho',
    ];
    for (const id of kagaForbidden) {
      expect(world.persons, id).not.toHaveProperty(id);
      expect(world.factions, id).not.toHaveProperty(id);
      expect(world.regions, id).not.toHaveProperty(id);
      expect(world.lineage.houses, id).not.toHaveProperty(id);
    }
    expect(world.relations.filter((r: any) => r.between.some((x: string) => kagaForbidden.includes(x)))).toEqual([]);
    expect(world.regions.kaga.controller).toBeNull();
    expect(HOKURIKU_DATA.design_inputs.engine_input).toBe(false);
    const layers = Object.values<any>(HOKURIKU_DATA.design_inputs.kaga_ikko);
    expect(layers).toHaveLength(5);
    for (const layer of layers) {
      expect(layer.judgment_ids.length).toBeGreaterThan(0);
      for (const jid of layer.judgment_ids) expect(judgedById.has(jid), jid).toBe(true);
    }
  });

  it('V3: 注記つき採用45件のハッシュ・本文一致、出典照合、生年なし、家督譲渡先例（abdication.json）整合', () => {
    const noted = allJudged
      .filter((r: any) => r.verdict === 'adopted_with_note')
      .sort((a: any, b: any) => (a.judgment_id < b.judgment_id ? -1 : a.judgment_id > b.judgment_id ? 1 : 0));
    expect(noted).toHaveLength(45);
    for (const r of noted) {
      expect(r.note, r.judgment_id).toBe(r.final_check.summary);
    }
    const payload = JSON.stringify(noted.map((r: any) => [r.judgment_id, r.final_check.verdict, r.final_check.summary]));
    const sha = createHash('sha256').update(payload, 'utf8').digest('hex');
    expect(sha).toBe('125374eee7c83a8dd5e2a298ab43f30040278e1aee7f1b2895cb97d95ad9e99e');

    // observations の出典参照・採点除外・閲覧整合
    expect(HOKURIKU_DATA.observations).toHaveLength(26);
    for (const obs of HOKURIKU_DATA.observations) {
      expect(obs.scored_in_fitting, obs.id).toBe(false);
      expect(obs.in_world, obs.id).toBe(false);
      expect(targetData.targets.some((t: any) => t.event_id === obs.id), obs.id).toBe(false);
      for (const sid of obs.source_ids) expect(sourceMap.has(sid), `${obs.id}:${sid}`).toBe(true);
      if (obs.evidence_type === 'official_secondary' || obs.evidence_type === 'compiled') {
        expect(obs.source_ids.some((sid: string) => {
          const s = sourceMap.get(sid);
          return s.access === 'viewed' && s.evidence_type === obs.evidence_type;
        }), obs.id).toBe(true);
      }
      if (obs.verdict === 'held') expect(obs.confidence, obs.id).toBeNull();
    }
    // 能力値37件は model / confidence: null（W-169 の35件に Issue #264 の神前・飯川を足す）
    const statsRecs = HOKURIKU_DATA.records.filter((r: any) => r.kind === 'stats');
    expect(statsRecs).toHaveLength(37);
    for (const sr of statsRecs) {
      expect(sr).toMatchObject({ verdict: 'not_applicable', basis: 'model', evidence_type: 'model', confidence: null });
    }
    // 5名とも birth_month が無い
    for (const pid of HOKURIKU_PERSONS) {
      expect(world.persons[pid], pid).not.toHaveProperty('birth_month');
    }
    // 新設2家の先例判定と world の prior_split_authority が一致
    for (const hid of HOKURIKU_HOUSES) {
      expect(world.lineage.houses, hid).toHaveProperty(hid);
      const precedent = (abdication.houses as any)[hid];
      expect(precedent, hid).toBeDefined();
      expect(precedent.verdict, hid).toBe('insufficient');
      expect(precedent.sources.length, hid).toBeGreaterThan(0);
      expect(Boolean(world.lineage.houses[hid]?.prior_split_authority), hid).toBe(precedent.verdict === 'recorded');
    }
    // 桜洞城の ID 維持と読み注記
    const sakurado = judgedById.get('sakurado');
    expect(sakurado.in_world).toBe(false);
    expect(sakurado.reading_note).toContain('さくらぼら');
  });

  it('V4: 時代の逆流（没年・義綱追放・1564以降の帰属・1570以降の戦争）が world に無い', () => {
    for (const pid of HOKURIKU_PERSONS) {
      const p = world.persons[pid];
      expect(p.alive, pid).toBe(true);
      expect(Object.keys(p).filter((k) => /died|death|exile|life_history/.test(k)), pid).toEqual([]);
    }
    expect(world.factions['hatakeyama-noto'].head).toBe('hatakeyama-yoshitsuna');
    expect(world.persons['hatakeyama-yoshitsuna'].role).toBe('head');
    expect(world.persons).not.toHaveProperty('hatakeyama-yoshinori');
    expect(world.persons).not.toHaveProperty('ema-terumori');
    expect(world.persons).not.toHaveProperty('ema-tokimori');
    expect(world.relations.filter((r: any) =>
      r.between.includes('honganji') || r.between.includes('ema') || r.between.includes('hatakeyama-noto') || r.between.includes('shiina'),
    )).toEqual([
      { between: ['uesugi', 'shiina'], kind: 'alliance' },
      { between: ['uesugi', 'hatakeyama-noto'], kind: 'alliance' },
    ]);
  });
});

describe('九州データの統合（Issue #93）', () => {
  const KYUSHU_DATA = kyushu as any;
  const KYUSHU_FACTIONS = [
    'shimazu', 'shimazu-hoshu', 'hongo', 'kimotsuki', 'sagara',
    'otomo', 'munakata', 'ryuzoji', 'omura', 'matsura', 'tajiri',
  ] as const;
  const KYUSHU_PROVINCES = [
    'satsuma', 'oosumi', 'hyuga', 'buzen', 'bungo', 'chikuzen', 'chikugo', 'hizen', 'higo',
  ] as const;
  const KYUSHU_HOUSES = [
    'shimazu-house', 'shimazu-hoshu-house', 'hongo-house', 'kimotsuki-house', 'sagara-house',
    'otomo-house', 'munakata-house', 'ryuzoji-house', 'omura-house', 'matsura-house',
  ] as const;

  // 最終判定 §3 で固定された生年月（11名）と Issue #254 の3名、推定区分（design.md §3.5・V2）
  const FIXED_BIRTHS: Record<string, { birth_month: number; month_assumed: boolean }> = {
    'shimazu-takahisa': { birth_month: 1514 * 12 + 1, month_assumed: true },
    'shimazu-yoshihisa': { birth_month: 1533 * 12 + 1, month_assumed: true },
    'shimazu-yoshihiro': { birth_month: 1535 * 12 + 7, month_assumed: false },
    'shimazu-tadayoshi': { birth_month: 1492 * 12 + 1, month_assumed: true },
    'shimazu-tadachika': { birth_month: 1505 * 12 + 1, month_assumed: true },
    'hongo-tokihisa': { birth_month: 1530 * 12 + 1, month_assumed: true },
    'sagara-yoshihi': { birth_month: 1544 * 12 + 1, month_assumed: true },
    'otomo-yoshishige': { birth_month: 1530 * 12 + 1, month_assumed: true },
    'munakata-ujisada': { birth_month: 1545 * 12 + 1, month_assumed: true },
    'nabeshima-naoshige': { birth_month: 1538 * 12 + 1, month_assumed: true },
    'ryuzoji-takanobu': { birth_month: 1529 * 12 + 1, month_assumed: true },
    // Issue #254 で追加
    'kimotsuki-kanetsugu': { birth_month: 1511 * 12 + 1, month_assumed: true },
    'omura-sumitada': { birth_month: 1533 * 12 + 1, month_assumed: true },
    'matsura-takanobu': { birth_month: 1529 * 12 + 1, month_assumed: true },
  };
  const FIXED_NO_BIRTH = [
    'shimazu-tadamasa', 'bekki-akitsura',
  ] as const;

  // §3.5 で固定された家所属（4件）と根拠の採用系判定 ID
  const FIXED_MEMBERSHIPS = [
    { person: 'shimazu-yoshihisa', house: 'shimazu-house', kind: 'birth', claim_ids: ['W167-R02'] },
    { person: 'shimazu-yoshihiro', house: 'shimazu-house', kind: 'birth', claim_ids: ['W167-R03'] },
    { person: 'omura-sumitada', house: 'arima-house', kind: 'birth', claim_ids: ['W167-R35', 'omura-sumitada'] },
    { person: 'omura-sumitada', house: 'omura-house', kind: 'adoption', claim_ids: ['omura-sumitada'] },
  ] as const;

  // W-167 の配置表と査読161件はそのまま。#264 の加算候補は厳密に1件に限定。
  const DRAFT_BIRTH = { person: 'nabeshima-naoshige', house: 'nabeshima-hizen-house', kind: 'birth' };
  const REQUIRED_FACT_NOTES = [
    { target: 'shimazu-tadayoshi.birth_year', mustContain: ['独立史料', '1月'] },
    { target: 'ryuzoji-takanobu.birth_year', mustContain: ['文化遺産オンライン', '1529', '1月'] },
    { target: 'shimazu-yoshihisa.birth_month', mustContain: ['C1', '1月'] },
    { target: 'munakata-ujisada.death_year', mustContain: ['C4', '1586'] },
    { target: 'nabeshima-naoshige.death_year', mustContain: ['C4', '1618'] },
    { target: 'arima-yoshisada.life_history', mustContain: ['C4', '1521', '1576'] },
    { target: 'omura-sumitada.birth_year', mustContain: ['C5'] },
  ] as const;

  const allClaimed = (doc: any) => [
    ...doc.records.filter((r: any) => typeof r.claim_id === 'string'),
    ...(doc.castles ?? []),
    ...(doc.event_refs ?? []),
  ];

  /** V2 照合器: 配置一覧と world を、固定された生年月・家所属とそれぞれ独立に照合する。 */
  function verifyKyushuPlacement(w: any, doc: any): string[] {
    const errors: string[] = [];
    const placement = doc.placement;
    const claimedById = new Map<string, any>(allClaimed(doc).map((r: any) => [r.claim_id, r]));
    const sourceMap = new Map<string, any>(doc.sources.map((s: any) => [s.id, s]));
    const kyushuFactionSet = new Set<string>(KYUSHU_FACTIONS);

    // 1. 人物集合・faction・role
    const allowedPersons = placement.persons.filter((p: any) => p.allowed);
    const allowedIds = allowedPersons.map((p: any) => p.id).sort();
    const actualIds = Object.keys(w.persons).filter((id) => kyushuFactionSet.has(w.persons[id].faction)).sort();
    if (JSON.stringify(actualIds) !== JSON.stringify(allowedIds)) {
      errors.push(`persons mismatch: actual=${actualIds.join(',')} expected=${allowedIds.join(',')}`);
    }
    for (const p of placement.persons.filter((x: any) => !x.allowed)) {
      if (w.persons[p.id]) errors.push(`disallowed person present in world: ${p.id}`);
    }
    for (const p of allowedPersons) {
      const wp = w.persons[p.id];
      if (!wp) continue;
      if (wp.faction !== p.faction) errors.push(`faction mismatch for ${p.id}`);
      if (wp.role !== p.role) errors.push(`role mismatch for ${p.id}`);
    }

    // 2. 生年月: 配置一覧・world・台帳のそれぞれを固定表 FIXED_BIRTHS と照合
    const birthByPerson = new Map<string, any>(placement.birth_months.map((b: any) => [b.person, b]));
    const personRecById = new Map<string, any>(
      doc.records.filter((r: any) => r.kind === 'person').map((r: any) => [r.id, r]),
    );
    for (const [pid, fixed] of Object.entries(FIXED_BIRTHS)) {
      const bp = birthByPerson.get(pid);
      const wp = w.persons[pid];
      const pr = personRecById.get(pid);
      if (!bp || !bp.allowed || bp.birth_month !== fixed.birth_month || bp.month_assumed !== fixed.month_assumed) {
        errors.push(`placement birth_month mismatch for ${pid}`);
      }
      if (!wp || wp.birth_month !== fixed.birth_month) {
        errors.push(`world birth_month mismatch for ${pid}: ${wp?.birth_month} != ${fixed.birth_month}`);
      }
      if (!pr || pr.month_assumed !== fixed.month_assumed || pr.birth_month_in_world !== fixed.birth_month) {
        errors.push(`ledger birth_month/month_assumed mismatch for ${pid}`);
      }
      // V5: 生年ごとに指定した birth_source_ids に閲覧済み・非 Wikipedia 出典がある
      const validBirthSources = (bp?.birth_source_ids ?? [])
        .map((sid: string) => sourceMap.get(sid))
        .filter((s: any) => s && s.access === 'viewed' && typeof s.url === 'string' && !s.url.includes('wikipedia.org'));
      if (validBirthSources.length === 0) {
        errors.push(`birth_source_ids lacks viewed non-Wikipedia source for ${pid}`);
      }
    }
    for (const pid of FIXED_NO_BIRTH) {
      const bp = birthByPerson.get(pid);
      if (bp?.allowed) errors.push(`placement unexpectedly allows birth_month for ${pid}`);
      if (Object.prototype.hasOwnProperty.call(w.persons[pid] ?? {}, 'birth_month')) {
        errors.push(`world unexpectedly has birth_month key for ${pid}`);
      }
    }

    // 3. 家所属: 固定4件と配置一覧・world をそれぞれ照合し、根拠判定 ID が採用系であることも確認
    const keyOf = (m: { person: string; house: string; kind: string }) => `${m.person}|${m.house}|${m.kind}`;
    const fixedKeys = FIXED_MEMBERSHIPS.map(keyOf).sort();
    const allowedMem = placement.memberships.filter((m: any) => m.allowed);
    const placementMemKeys = allowedMem.map(keyOf).sort();
    if (JSON.stringify(placementMemKeys) !== JSON.stringify(fixedKeys)) {
      errors.push(`placement memberships mismatch: ${placementMemKeys.join(',')} != ${fixedKeys.join(',')}`);
    }
    for (const m of allowedMem) {
      const fixed = FIXED_MEMBERSHIPS.find((f) => keyOf(f) === keyOf(m));
      if (!fixed) {
        errors.push(`unapproved membership in placement: ${keyOf(m)}`);
        continue;
      }
      if (JSON.stringify([...(m.claim_ids ?? [])].sort()) !== JSON.stringify([...fixed.claim_ids].sort())) {
        errors.push(`membership claim_ids mismatch for ${keyOf(m)}`);
      }
      for (const cid of m.claim_ids ?? []) {
        const rec = claimedById.get(cid);
        if (!rec || !['adopted', 'adopted_with_note'].includes(rec.verdict)) {
          errors.push(`membership basis claim not adopted: ${keyOf(m)} via ${cid}`);
        }
      }
    }
    const kyushuPersonSet = new Set<string>(allowedIds);
    const worldKyushuMem = w.lineage.memberships
      .filter((m: any) => kyushuPersonSet.has(m.person))
      .map(keyOf)
      .sort();
    const worldKeys = [...fixedKeys, keyOf(DRAFT_BIRTH)].sort();
    if (JSON.stringify(worldKyushuMem) !== JSON.stringify(worldKeys)) {
      errors.push(`world memberships mismatch: ${worldKyushuMem.join(',')} != ${worldKeys.join(',')}`);
    }

    // 4. 親子4組
    const allowedPar = placement.parentage.filter((p: any) => p.allowed);
    const expectedPar = Object.fromEntries(allowedPar.map((p: any) => [p.child, { father: p.father, mother: p.mother }]));
    const actualPar = Object.fromEntries(
      Object.entries(w.lineage.parentage).filter(([child]) => kyushuPersonSet.has(child)),
    );
    if (JSON.stringify(actualPar) !== JSON.stringify(expectedPar)) {
      errors.push(`parentage mismatch`);
    }

    // 5. 外交関係（配置一覧と完全一致）
    const kyushuRels = w.relations.filter((r: any) => r.between.some((fid: string) => kyushuFactionSet.has(fid)));
    if (JSON.stringify(kyushuRels) !== JSON.stringify(placement.relations)) {
      errors.push(`relations mismatch: ${JSON.stringify(kyushuRels)}`);
    }

    return errors;
  }

  /** V3 照合器: 161件の判定と事実ごとの注記（fact_notes）を独立に照合する。 */
  function verifyKyushuFactNotes(doc: any): string[] {
    const errors: string[] = [];
    const byTarget = new Map<string, any>((doc.fact_notes ?? []).map((n: any) => [n.target, n]));
    for (const req of REQUIRED_FACT_NOTES) {
      const fn = byTarget.get(req.target);
      if (!fn) {
        errors.push(`missing fact_note: ${req.target}`);
        continue;
      }
      for (const kw of req.mustContain) {
        if (!String(fn.note ?? '').includes(kw)) {
          errors.push(`fact_note ${req.target} missing keyword: ${kw}`);
        }
      }
    }
    // 対象生年から fact_notes へ引けること
    const birthByPerson = new Map<string, any>(doc.placement.birth_months.map((b: any) => [b.person, b]));
    for (const [person, target] of [
      ['shimazu-tadayoshi', 'shimazu-tadayoshi.birth_year'],
      ['ryuzoji-takanobu', 'ryuzoji-takanobu.birth_year'],
      ['shimazu-yoshihisa', 'shimazu-yoshihisa.birth_month'],
      ['omura-sumitada', 'omura-sumitada.birth_year'],
    ] as const) {
      if (birthByPerson.get(person)?.fact_note_target !== target || !byTarget.has(target)) {
        errors.push(`birth record link broken for ${person} -> ${target}`);
      }
    }
    return errors;
  }

  it('V1/V3: 入力SHA・161件の判定（87/41/33）・注記・fact_notes が整合し、反例が失敗する', () => {
    expect(KYUSHU_DATA.meta.inputs['W-177'].sha256)
      .toBe('6c459973b49faa45e5079bb9044c76a7d9e831d4c3bf5c876f586c6ab5929da8');
    expect(KYUSHU_DATA.meta.inputs.final_check.sha256)
      .toBe('a6b36ff71384d2cc1bf4380420683374102477b8abcfdab40dde1c67fd4165b8');
    expect(KYUSHU_DATA.meta.counts).toEqual({
      total: 161, adopted: 87, adopted_with_note: 41, downgraded: 0, held: 33, adjudications: 4,
    });
    expect(KYUSHU_DATA.meta.adjudications.map((a: any) => a.id)).toEqual(['A1', 'A2', 'A3', 'A4']);

    const claimed = allClaimed(KYUSHU_DATA);
    expect(claimed).toHaveLength(161);
    expect(new Set(claimed.map((r: any) => r.claim_id)).size).toBe(161);
    const counts = claimed.reduce<Record<string, number>>((acc, r) => {
      acc[r.verdict] = (acc[r.verdict] ?? 0) + 1;
      return acc;
    }, {});
    expect(counts).toEqual({ adopted: 87, adopted_with_note: 41, held: 33 });
    for (const r of claimed) {
      if (r.verdict === 'adopted_with_note') expect(String(r.note ?? '').trim().length, r.claim_id).toBeGreaterThan(0);
      if (r.verdict === 'held' || r.verdict === 'downgraded') {
        expect([null, 'tradition'], r.claim_id).toContain(r.confidence);
      }
    }
    // C1 の修正内容が義久の note に残る
    const yoshihisa = KYUSHU_DATA.records.find((r: any) => r.claim_id === 'shimazu-yoshihisa');
    expect(yoshihisa.verdict).toBe('adopted_with_note');
    expect(yoshihisa.note).toContain('C1');
    expect(yoshihisa.note).toContain('18397');

    // 能力値35件はすべて model / confidence: null
    const statsRecs = KYUSHU_DATA.records.filter((r: any) => r.kind === 'stats');
    expect(statsRecs).toHaveLength(35);
    for (const sr of statsRecs) {
      expect(sr).toMatchObject({ verdict: 'not_applicable', basis: 'model', evidence_type: 'model', confidence: null });
    }

    // 事実ごとの注記（fact_notes）照合 + 反例（忠良・隆信の生年注記のみ削除すると失敗する）
    expect(verifyKyushuFactNotes(KYUSHU_DATA)).toEqual([]);
    const missingBirthNotes = structuredClone(KYUSHU_DATA);
    missingBirthNotes.fact_notes = missingBirthNotes.fact_notes.filter(
      (n: any) => n.target !== 'shimazu-tadayoshi.birth_year' && n.target !== 'ryuzoji-takanobu.birth_year',
    );
    const noteErrs = verifyKyushuFactNotes(missingBirthNotes);
    expect(noteErrs).toContainEqual(expect.stringContaining('shimazu-tadayoshi.birth_year'));
    expect(noteErrs).toContainEqual(expect.stringContaining('ryuzoji-takanobu.birth_year'));
  });

  it('V2/V5: 配置一覧と世界が事実ごとに完全一致し、生月・家所属の反例がすべて失敗する', () => {
    expect(verifyKyushuPlacement(worldBeforeSuccessors, KYUSHU_DATA)).toEqual([]);

    // 反例1: 両方の義弘を1月（18421）にする
    const badYoshiWorld = structuredClone(world);
    const badYoshiDoc = structuredClone(KYUSHU_DATA);
    badYoshiWorld.persons['shimazu-yoshihiro'].birth_month = 1535 * 12 + 1;
    badYoshiDoc.placement.birth_months.find((b: any) => b.person === 'shimazu-yoshihiro').birth_month = 1535 * 12 + 1;
    expect(verifyKyushuPlacement(badYoshiWorld, badYoshiDoc))
      .toContainEqual(expect.stringContaining('birth_month mismatch for shimazu-yoshihiro'));

    // 反例2: 両方の氏貞を1545年6月（18546）にする
    const badUjiWorld = structuredClone(world);
    const badUjiDoc = structuredClone(KYUSHU_DATA);
    badUjiWorld.persons['munakata-ujisada'].birth_month = 1545 * 12 + 6;
    badUjiDoc.placement.birth_months.find((b: any) => b.person === 'munakata-ujisada').birth_month = 1545 * 12 + 6;
    expect(verifyKyushuPlacement(badUjiWorld, badUjiDoc))
      .toContainEqual(expect.stringContaining('birth_month mismatch for munakata-ujisada'));

    // 反例3: W167-R19・R31 を根拠に鑑連・直茂の出生所属を両方に足す
    const badRetWorld = structuredClone(world);
    const badRetDoc = structuredClone(KYUSHU_DATA);
    badRetWorld.lineage.memberships.push(
      { person: 'bekki-akitsura', house: 'otomo-house', kind: 'birth', from: null, to: null },
      { person: 'nabeshima-naoshige', house: 'ryuzoji-house', kind: 'birth', from: null, to: null },
    );
    badRetDoc.placement.memberships.push(
      { person: 'bekki-akitsura', house: 'otomo-house', kind: 'birth', allowed: true, claim_ids: ['W167-R19'] },
      { person: 'nabeshima-naoshige', house: 'ryuzoji-house', kind: 'birth', allowed: true, claim_ids: ['W167-R31'] },
    );
    const retErrs = verifyKyushuPlacement(badRetWorld, badRetDoc);
    expect(retErrs).toContainEqual(expect.stringContaining('bekki-akitsura|otomo-house|birth'));
    expect(retErrs).toContainEqual(expect.stringContaining('nabeshima-naoshige|ryuzoji-house|birth'));

    // 反例4: W167-R07 だけを根拠に (hongo-tokihisa, hongo-house, birth) を両方に足す
    const badTokiWorld = structuredClone(world);
    const badTokiDoc = structuredClone(KYUSHU_DATA);
    badTokiWorld.lineage.memberships.push(
      { person: 'hongo-tokihisa', house: 'hongo-house', kind: 'birth', from: null, to: null },
    );
    badTokiDoc.placement.memberships.find(
      (m: any) => m.person === 'hongo-tokihisa' && m.house === 'hongo-house',
    ).allowed = true;
    expect(verifyKyushuPlacement(badTokiWorld, badTokiDoc))
      .toContainEqual(expect.stringContaining('hongo-tokihisa|hongo-house|birth'));

    // 未出生者・保留人物・裁定対象が world に無い
    for (const id of ['arima-harunobu', 'shimazu-tadatsune', 'ito-yoshisuke', 'ito-yoshimasu', 'arima-yoshisada', 'arima-haruzumi']) {
      expect(world.persons, id).not.toHaveProperty(id);
    }
  });

  it('#264: 直茂の出自・主君・終了済みの小城千葉家養子を区別し、清房には役を仮置きしない', () => {
    const draft = KYUSHU_DATA.review_draft_20261227_nabeshima;
    expect(draft.status).toBe('reviewed_pending_owner');
    const review = draft.historical_review;
    expect(review).toMatchObject({
      work_id: 'W-781',
      reviewer: 'つむぎ',
      review_url: 'https://github.com/ypsilonmeister/history-sim/pull/337#issuecomment-8116702517',
      findings: {
        birth_house: { verdict: 'adopted' },
        former_adoption: { verdict: 'adopted' },
        father_placement_hold: { verdict: 'adopted' },
        distinguish_kiyofusa_from_kiyotora: {
          verdict: 'adopted_with_note',
          reviewer_direct_death_passage_checked: false,
        },
      },
      author_followup: { source_id: 'KY264-N4', direct_printed_page_checked: true },
    });
    expect(draft.birth_house).toMatchObject({ ...DRAFT_BIRTH, claim_ids: ['W167-R32'], in_world: true });
    expect(KYUSHU_DATA.records.find((r: any) => r.id === 'W167-R32')).toMatchObject({ verdict: 'adopted' });
    expect(world.lineage.houses[DRAFT_BIRTH.house]).toEqual({});
    expect(world.lineage.memberships.filter((m: any) => m.person === DRAFT_BIRTH.person))
      .toEqual([{ ...DRAFT_BIRTH, from: null, to: null }]);
    expect(world.persons[DRAFT_BIRTH.person]).toMatchObject({ faction: 'ryuzoji', role: 'retainer' });
    expect(draft.former_adoption).toMatchObject({ adopted_year: 1541, return_year: 1551, in_world: false });
    expect(world.lineage.houses['chiba-house']).toBeDefined(); // 関東側。直茂の所属ではない
    expect(draft.father).toMatchObject({ person: 'nabeshima-kiyofusa', child: DRAFT_BIRTH.person, in_world: false });
    expect(KYUSHU_DATA.records.find((r: any) => r.id === draft.father.person)).toMatchObject({ verdict: 'held' });
    expect(world.persons).not.toHaveProperty(draft.father.person);
    expect(world.lineage.parentage).not.toHaveProperty(DRAFT_BIRTH.person);
    expect(Object.values(world.factions).some((f: any) => f.house === DRAFT_BIRTH.house)).toBe(false);
    const available = [...KYUSHU_DATA.sources, ...draft.source_register].map((s: any) => s.id);
    for (const rec of [draft.birth_house, draft.former_adoption, draft.father, ...Object.values<any>(review.findings)])
      for (const id of rec.source_ids) expect(available).toContain(id);
    expect(draft.birth_house.source_ids).toContain('KY264-N5');
    expect(available).toContain(review.author_followup.source_id);
  });

  it('V4: 9国未統合・10家の局地本拠と通常化・関係と没年・先例を維持', () => {
    for (const rid of KYUSHU_PROVINCES) {
      expect(world.regions[rid].controller, rid).toBeNull();
    }
    for (const [rid, parent, fid, hq] of KYUSHU_LOCAL) {
      const f = world.factions[fid];
      expect(f, fid).toMatchObject({
        exists: true, status: 'active', treasury_supply: 0, maintainable_troops: 0, exhaustion: 0, home_region: rid,
      });
      expect(f, fid).not.toHaveProperty('stub');
      expect(world.regions[parent].controller, parent).toBeNull();
      expect(world.regions[rid], rid).toMatchObject({
        controller: fid, neighbors: [parent], occupier: null, occupation_months: 0, terrain: 'plain',
      });
      expect(world.regions[parent].neighbors, parent).toContain(rid);
      expect(Object.keys(world.regions).filter(id => world.regions[id].controller === fid)).toEqual(fid === 'otomo' ? [rid, 'buzen_myokendake'] : [rid]);
      const record = KYUSHU_DATA.castles.find((r: any) => r.id === hq);
      expect(record.verdict, hq).toBe('adopted');
      const placed = KYUSHU_DATA.local_seat_placement_20261230.sites.find((r: any) => r.region === rid);
      expect(placed, rid).toMatchObject({parent, faction: fid, head: f.head, castle_id: hq, source_ids: record.source_ids,
        resources: Object.fromEntries(['population','kokudaka','garrison','mobilizable_troops','supply_stock','appraised_kokudaka'].map(k => [k, world.regions[rid][k]])),
        neighbors:[parent], activation:'normal_faction', basis:'model'});
      expect(KYUSHU_DATA.placement.factions.find((r: any) => r.id === fid)).toMatchObject({
        head:f.head, home_region:rid, previous_stub:{replace_with:fid, schedule:[]}, activation:'normal_faction',
      });
      expect((mapSites as any)[rid], rid).toEqual((mapSites as any)[hq]);
      expect(NATIONAL_GEO.sites[rid], rid).toBeDefined();
      expect(NATIONAL_GEO.shapes[rid], rid).toBeDefined();
      expect((CHUBU_GEO.sites as any)[rid], rid).toBeUndefined();
    }
    // 既存の国テンプレートを保存し、源資料の国別参考石高（生産とは別）も合計保存。
    for (const parent of new Set(KYUSHU_LOCAL.map(([,p]) => p))) {
      const locals = KYUSHU_LOCAL.filter(([,p]) => p === parent).map(([id]) => world.regions[id]);
      const original = { population:10000, kokudaka:3000, garrison:500, mobilizable_troops:200, supply_stock:200,
        appraised_kokudaka:(appraisal.records as any[]).find(r => r.id === parent).whole_province_appraised_kokudaka };
      for (const [field, total] of Object.entries(original)) {
        expect(Number.isSafeInteger(total), parent + ':' + field).toBe(true);
        const share = Math.floor(total * 0.1);
        expect(world.regions[parent][field], parent + ':' + field).toBe(total - share);
        locals.forEach((local, i) => expect(local[field], parent + ':' + field).toBe(Math.floor(share / locals.length) + Number(i < share % locals.length)));
      }
    }
    expect(KYUSHU_DATA.local_seat_placement_20261230.sites.map((r: any) => r.region)).toEqual(KYUSHU_LOCAL_REGIONS);
    expect(world.factions.shimazu).toMatchObject({
      head: 'shimazu-takahisa', heirs: ['shimazu-yoshihisa'], heir_status: 'partial',
    });
    for (const fid of KYUSHU_FACTIONS.filter((f) => f !== 'shimazu')) {
      expect(world.factions[fid], fid).toMatchObject({ heirs: [], heir_status: 'unknown' });
    }
    for (const hid of KYUSHU_HOUSES) {
      expect((abdication.houses as any)[hid]?.verdict, hid).toBe('insufficient');
      expect(world.lineage.houses[hid]?.prior_split_authority, hid).toBeUndefined();
    }
    // 没年は world に置かない（life_history のみ）
    const kyushuSet = new Set<string>(KYUSHU_FACTIONS);
    for (const [pid, p] of Object.entries<any>(world.persons)) {
      if (!kyushuSet.has(p.faction)) continue;
      expect(p, pid).not.toHaveProperty('death_month');
      expect(p, pid).not.toHaveProperty('death_year');
    }
    // 木崎原・耳川・沖田畷は台帳の将来候補で、trace_targets には未登録
    for (const eid of ['evt-1572-kizakibaru', 'evt-1578-mimikawa', 'evt-1584-okitanawate']) {
      const rec = KYUSHU_DATA.records.find((r: any) => r.id === eid);
      expect(rec?.future_trace_candidate, eid).toBe(true);
      expect(targetData.targets.some((t: any) => t.event_id === eid), eid).toBe(false);
    }
    // 義陽・氏貞は1560年5月時点で満15歳以上の成人扱い
    const engine = new IncidentEngine(structuredClone(world) as State, { worldSeed: 0, amplitude: 0 });
    expect(engine.state.persons['sagara-yoshihi'].minor).not.toBe(true);
    expect(engine.state.persons['munakata-ujisada'].minor).not.toBe(true);
  });

  it('V6: funai-bungo 改名の3段照合と共有イベント evt-1561-moji の両統合順チェック（#78）', () => {
    // 1. 仮台帳46件と本台帳46件が一対一
    const stubIds = [...(stubsKyushu as any).places, ...(stubsKyushu as any).boundary_or_existing_places]
      .map((p: any) => p.id).sort();
    const castleIds = KYUSHU_DATA.castles.map((c: any) => c.id).sort();
    expect(stubIds).toHaveLength(46);
    expect(castleIds).toEqual(stubIds);

    // 2. 九州46地点と他圏の全台帳地点との共通部分は moji だけ
    const sourcesDir = resolve(__dirname, '../../../data/national/sources');
    const otherPlaceIds = new Set<string>();
    for (const file of readdirSync(sourcesDir).filter((f) => f.endsWith('.json'))) {
      if (['kyushu.json', 'stubs_kyushu.json', 'abdication.json', 'terrain.json'].includes(file)) continue;
      const doc = JSON.parse(readFileSync(resolve(sourcesDir, file), 'utf-8'));
      for (const bucket of ['places', 'boundary_or_existing_places', 'castles']) {
        for (const item of doc[bucket] ?? []) if (item?.id) otherPlaceIds.add(item.id);
      }
      for (const item of doc.records ?? []) {
        if (['region', 'castle', 'place', 'province'].includes(item?.kind) && item?.id) otherPlaceIds.add(item.id);
      }
    }
    const overlap = castleIds.filter((id: string) => otherPlaceIds.has(id));
    expect(overlap).toEqual(['moji']);

    // 3. 参照チェック: 豊後は funai-bungo、丹波は funai-tamba、宣教イベントは funai-bungo
    expect(KYUSHU_DATA.castles.find((c: any) => c.id === 'funai-bungo')).toMatchObject({ former_id: 'funai', claim_id: 'funai' });
    expect(KYUSHU_DATA.castles.find((c: any) => c.id === 'funai')).toBeUndefined();
    expect((stubsTanba as any).places.find((p: any) => p.id === 'funai-tamba')).toBeDefined();
    const funaiMission = KYUSHU_DATA.records.find((r: any) => r.id === 'evt-1551-funai-mission');
    expect(funaiMission.entities).toContain('funai-bungo');
    expect(funaiMission.entities).not.toContain('funai');

    // 4. evt-1561-moji の両統合順チェック（#90先行＝実データ、#93先行＝フィクスチャ）
    function checkSharedMoji(moriDoc: any, kyushuDoc: any) {
      const kClaims = allClaimed(kyushuDoc);
      expect(kClaims).toHaveLength(161);
      expect(kClaims.filter((r: any) => r.claim_id === 'W167-E16')).toHaveLength(1);
      const bodies = [moriDoc, kyushuDoc].flatMap((d) =>
        [...(d.records ?? []), ...(d.observations ?? [])].filter((r: any) => r.id === 'evt-1561-moji'),
      );
      expect(bodies).toHaveLength(1);
      const body = bodies[0];
      expect(body.source_ids).toEqual(expect.arrayContaining(['W165-S13', 'W167-S42']));
      const allSources = [...(moriDoc.sources ?? []), ...(kyushuDoc.sources ?? [])];
      expect(allSources.find((s: any) => s.id === 'W165-S13')).toMatchObject({ access: 'viewed' });
      expect(allSources.filter((s: any) => s.id === 'W167-S42').every((s: any) => s.access === 'cited_only')).toBe(true);
    }

    // 実データ（#90先行: mori.json が正本、kyushu.json が event_refs）
    expect(KYUSHU_DATA.event_refs).toHaveLength(1);
    expect(KYUSHU_DATA.event_refs[0]).toMatchObject({
      kind: 'event_ref', id: 'evt-1561-moji', claim_id: 'W167-E16', ref_file: 'mori.json', source_ids: ['W167-S42'],
    });
    checkSharedMoji(mori, KYUSHU_DATA);

    // フィクスチャ（#93先行: kyushu.json が正本、mori.json が event_refs）
    const moriRefFirst = structuredClone(mori) as any;
    const kyushuBodyFirst = structuredClone(KYUSHU_DATA);
    const mojiBody = moriRefFirst.records.find((r: any) => r.id === 'evt-1561-moji');
    moriRefFirst.records = moriRefFirst.records.filter((r: any) => r.id !== 'evt-1561-moji');
    moriRefFirst.event_refs = [{ kind: 'event_ref', id: 'evt-1561-moji', ref_file: 'kyushu.json', source_ids: ['W165-S13'] }];
    kyushuBodyFirst.event_refs = [];
    kyushuBodyFirst.records.push({ ...mojiBody, claim_id: 'W167-E16' });
    checkSharedMoji(moriRefFirst, kyushuBodyFirst);
  });
});

describe('関東残部データの統合（Issue #96）', () => {
  const KANTO_DATA = kanto as any;
  const KANTO_FACTIONS = [
    'satake', 'oda-hitachi', 'yuki', 'nasu', 'chiba',
    'nagano-minowa', 'yura', 'numata', 'ota-iwatsuki', 'narita', 'satomi',
  ] as const;
  const KANTO_PERSONS = [
    'satake-yoshiaki', 'satake-yoshishige', 'oda-ujiharu', 'yuki-harutomo', 'nasu-suketane',
    'ozeki-takamasu', 'chiba-tanetomi', 'chiba-kunitane', 'nagano-narimasa', 'nagano-narimori',
    'yura-narishige', 'numata-akiyasu', 'ota-sukemasa', 'narita-nagayasu', 'satomi-yoshihiro',
    // #264 2026-12-27 肉入れDraft: 新出典付きの4人のみ。
    'hara-tanesada', 'masaki-tokishige', 'masaki-tokitaka', 'oshima-iinosuke',
    // 2026-12-30 関東3名を先行（オーナー承認、東・水谷は検証待ち）
    'senbon-suketoshi', 'teshima-takayoshi', 'yura-myoinni',
  ] as const;
  const UNPLACED_ADOPTED_PERSONS = [
    'otawara-sukekiyo', 'otawara-tsunakiyo', 'sano-toyotsuna', 'sano-masatsuna',
    'satomi-yoshitaka', 'ashikaga-yoshiuji', 'ashikaga-fujiuji',
    'yanada-harusuke', 'ota-ujisuke', 'narita-ujinaga', 'yuki-masakatsu',
  ] as const;
  const HELD_PERSONS = [
    'eda-michiyasu', 'daijo-sadakuni', 'sugaya-masatada', 'tagaya-masatsune',
    'utsunomiya-hirotsuna', 'haga-takasada',
  ] as const;
  const allJudged = (doc: any) => [
    ...(doc.records ?? []),
    ...(doc.castles ?? []),
    ...(doc.observations ?? []),
  ].filter((r: any) => typeof r.judgment_id === 'string');

  /** V2/V3/V5 用の照合器。placements と world・台帳の整合を双方向で検査する。 */
  function verifyKantoState(w: any, ledger: any, abd: any): string[] {
    const errors: string[] = [];
    const judged = allJudged(ledger);
    for (const r of judged) {
      if (r.verdict === 'adopted_with_note' && !String(r.note ?? '').trim()) {
        errors.push(`missing note on adopted_with_note: ${r.judgment_id}`);
      }
    }
    const factionSet = new Set<string>(KANTO_FACTIONS);
    const placedPersonSet = new Set<string>(KANTO_PERSONS);
    const kantoWorldPersons = Object.keys(w.persons).filter((id) => factionSet.has(w.persons[id].faction)).sort();
    if (JSON.stringify(kantoWorldPersons) !== JSON.stringify([...KANTO_PERSONS].sort())) {
      errors.push(`kanto persons mismatch: ${kantoWorldPersons.join(',')}`);
    }
    for (const pid of [...UNPLACED_ADOPTED_PERSONS, ...HELD_PERSONS]) {
      if (w.persons[pid]) errors.push(`disallowed person present in world: ${pid}`);
    }
    for (const p of ledger.placements as any[]) {
      if (p.target.startsWith('factions.')) {
        const fid = p.target.slice('factions.'.length);
        const f = w.factions[fid];
        if (p.allowed && !f) errors.push(`missing faction: ${fid}`);
        if (p.allowed && f) {
          if (f.head !== p.value.head || f.house !== p.value.house || f.home_region !== p.value.home_region) {
            errors.push(`faction mismatch: ${fid}`);
          }
          if (p.value.stub) {
            if (!f.stub || f.stub.replace_with !== fid || f.stub.schedule.length !== 0) {
              errors.push(`faction stub mismatch: ${fid}`);
            }
          } else if (f.stub !== undefined) {
            errors.push(`faction expected non-stub: ${fid}`);
          }
        }
      } else if (/^persons\.[^.]+\.birth_month$/.test(p.target)) {
        const pid = p.target.split('.')[1];
        const person = w.persons[pid];
        if (!person) continue;
        const hasBirth = Object.prototype.hasOwnProperty.call(person, 'birth_month');
        if (p.allowed) {
          if (!hasBirth || person.birth_month !== p.value) errors.push(`birth_month mismatch for ${pid}: ${person.birth_month}`);
          if (Object.prototype.hasOwnProperty.call(person, 'month_assumed')) errors.push(`month_assumed in world for ${pid}`);
        } else if (hasBirth) {
          errors.push(`birth_month not allowed for ${pid}: ${person.birth_month}`);
        }
      } else if (/^persons\.[^.]+$/.test(p.target)) {
        const pid = p.target.split('.')[1];
        const person = w.persons[pid];
        if (p.allowed) {
          if (!person) errors.push(`missing person: ${pid}`);
          else {
            if (person.faction !== p.value.faction || person.role !== p.value.role) {
              errors.push(`person role/faction mismatch: ${pid}`);
            }
            if (Object.prototype.hasOwnProperty.call(person, 'minor')) errors.push(`minor key present on ${pid}`);
            if (Object.keys(person).some((k) => /died|death|life_history/.test(k))) {
              errors.push(`death field present on ${pid}`);
            }
          }
        } else if (person) {
          errors.push(`unplaced person present: ${pid}`);
        }
      } else if (p.target.startsWith('lineage.houses.')) {
        const hid = p.target.slice('lineage.houses.'.length);
        if (p.allowed) {
          if (!w.lineage.houses[hid]) errors.push(`missing house: ${hid}`);
          if (w.lineage.houses[hid]?.prior_split_authority) errors.push(`unexpected prior_split_authority on ${hid}`);
        }
      } else if (p.target.startsWith('lineage.parentage.')) {
        const child = p.target.slice('lineage.parentage.'.length);
        if (p.allowed && JSON.stringify(w.lineage.parentage[child]) !== JSON.stringify(p.value)) {
          errors.push(`parentage mismatch for ${child}`);
        }
      } else if (p.target.startsWith('lineage.memberships.')) {
        if (p.allowed) {
          const ok = w.lineage.memberships.some((m: any) => JSON.stringify(m) === JSON.stringify(p.value));
          if (!ok) errors.push(`missing membership: ${p.target}`);
        }
      } else if (/^regions\.kozuke_(west|north|east)\.controller$/.test(p.target)) {
        const rid = p.target.split('.')[1];
        if (p.allowed && w.regions[rid]?.controller !== p.value) {
          errors.push(`${rid} controller mismatch: ${w.regions[rid]?.controller}`);
        }
      }
    }
    for (const fid of KANTO_FACTIONS) {
      const hid = w.factions[fid]?.house;
      if (!abd.houses[hid] || abd.houses[hid].verdict !== 'insufficient') {
        errors.push(`abdication entry missing/invalid for ${hid}`);
      }
    }
    // 配置した14名以外に world へ入った関東人物がいないこと
    for (const pid of placedPersonSet) {
      if (!w.persons[pid]) errors.push(`missing placed person: ${pid}`);
    }
    return errors;
  }

  it('V1: 最終チェック156件の1対1照合（重複・欠落0、採用96／注記つき32／保留28、入力SHA-256）', () => {
    expect(KANTO_DATA.meta.inputs.final_check.sha256.slice(0, 16)).toBe('d15cb79131d21a21');
    expect(KANTO_DATA.meta.inputs['W-170'].sha256.slice(0, 16)).toBe('10c8358d1d4ee5fb');
    expect(KANTO_DATA.meta.inputs['W-180'].sha256.slice(0, 16)).toBe('7942d1d2e42eda5c');
    expect(KANTO_DATA.meta.counts).toMatchObject({
      total: 156, adopted: 96, adopted_with_note: 32, downgraded: 0, held: 28, adjudications: 7,
    });
    expect(KANTO_DATA.meta.diff_vs_w180.changes).toEqual([
      expect.objectContaining({ id: 'kozuke', from: 'adopted', to: 'adopted_with_note', rule: 'D-01' }),
    ]);
    expect(KANTO_DATA.meta.adjudications.map((a: any) => a.id)).toEqual(['R-01', 'R-02', 'R-03', 'R-04', 'R-05', 'R-06', 'R-07']);
    // R-07（上野の分割）は Issue #159 の裁定（2026-12-16）で配置した。残りは未配置
    for (const adj of KANTO_DATA.meta.adjudications) expect(adj.status, adj.id).toBe(adj.id === 'R-07' ? 'placed' : 'unplaced');

    const judged = allJudged(KANTO_DATA);
    expect(judged).toHaveLength(156);
    expect(new Set(judged.map((r: any) => r.judgment_id)).size).toBe(156);
    const counts = judged.reduce<Record<string, number>>((acc, r) => {
      acc[r.verdict] = (acc[r.verdict] ?? 0) + 1;
      return acc;
    }, {});
    expect(counts).toEqual({ adopted: 96, adopted_with_note: 32, held: 28 });

    // 年表候補27件はすべて observations にあり scored_in_fitting: false
    expect(KANTO_DATA.observations).toHaveLength(27);
    for (const obs of KANTO_DATA.observations) {
      expect(obs.scored_in_fitting).toBe(false);
      expect(obs.engine_input).toBe(false);
      if (obs.year > 1573) expect(obs.out_of_period).toBe(true);
    }
    expect(KANTO_DATA.observations.find((o: any) => o.id === 'evt-1560-etsuzan').same_event_as).toMatchObject({
      file: 'uesugi.json', schedule_id: 'uesugi-1560-etsuzan',
    });
    expect(KANTO_DATA.observations.find((o: any) => o.id === 'evt-1561-odawara').same_event_as).toMatchObject({
      batch: 'W-153',
    });
  });

  it('V2/V3/V5: 配置一覧と世界・生年・系譜・没年除外が一致し、反例をすべて検出する', () => {
    expect(verifyKantoState(worldBeforeSuccessors, KANTO_DATA, abdication)).toEqual([]);

    // V3: 新規14名のうち生年月を持つのは義重・高増・邦胤・業盛と Issue #254 の7名
    const births = Object.fromEntries(
      KANTO_PERSONS.filter((id) => Object.prototype.hasOwnProperty.call(world.persons[id], 'birth_month'))
        .map((id) => [id, world.persons[id].birth_month]),
    );
    expect(births).toEqual({
      'satake-yoshishige': 1547 * 12 + 2,
      'ozeki-takamasu': 1527 * 12 + 1,
      'chiba-kunitane': 1557 * 12 + 1,
      'nagano-narimori': 1548 * 12 + 1,
      'satake-yoshiaki': 1531 * 12 + 8,
      'oda-ujiharu': 1534 * 12 + 1,
      'yuki-harutomo': 1534 * 12 + 8,
      'chiba-tanetomi': 1527 * 12 + 1,
      'nagano-narimasa': 1499 * 12 + 1,
      'yura-narishige': 1506 * 12 + 1,
      'ota-sukemasa': 1522 * 12 + 1,
      'satomi-yoshihiro': 1530 * 12 + 1,
    });
    // month_assumed はサイドカーにあり world に無い（義重は false、他3名は true）
    const pRec = (id: string) => KANTO_DATA.records.find((r: any) => r.kind === 'person' && r.id === id);
    expect(pRec('satake-yoshishige').month_assumed).toBe(false);
    expect(pRec('ozeki-takamasu').month_assumed).toBe(true);
    expect(pRec('chiba-kunitane').month_assumed).toBe(true);
    expect(pRec('nagano-narimori').month_assumed).toBe(true);
    expect(pRec('nagano-narimasa').life_history).toMatchObject({ death_year: 1561, death_year_status: 'provisional (R-01)' });

    // エンジン初期化で若年3名（義重・邦胤・業盛）は生年月から minor: true が導出され指揮官候補から外れる
    const engine = new IncidentEngine(structuredClone(world) as State, { worldSeed: 0, amplitude: 0 });
    for (const minorId of ['satake-yoshishige', 'chiba-kunitane', 'nagano-narimori']) {
      expect(engine.state.persons[minorId].minor, minorId).toBe(true);
      expect(freeCommanders(engine.state, engine.state.persons[minorId].faction!), minorId).not.toContain(minorId);
    }

    // V5 反例1: 保留者（eda-michiyasu）の追加を検出する
    const badHeldWorld = structuredClone(world);
    badHeldWorld.persons['eda-michiyasu'] = structuredClone(world.persons['satake-yoshiaki']);
    expect(verifyKantoState(badHeldWorld, KANTO_DATA, abdication))
      .toContainEqual(expect.stringContaining('disallowed person present in world: eda-michiyasu'));

    // V5 反例2: 未配置の生年の投入と、配置した生年の書き換えを検出する
    const badSuketaneWorld = structuredClone(world);
    badSuketaneWorld.persons['nasu-suketane'].birth_month = 1527 * 12 + 1;
    expect(verifyKantoState(badSuketaneWorld, KANTO_DATA, abdication))
      .toContainEqual(expect.stringContaining('birth_month not allowed for nasu-suketane'));
    const badHarutomoWorld = structuredClone(world);
    badHarutomoWorld.persons['yuki-harutomo'].birth_month = 1534 * 12 + 1;
    expect(verifyKantoState(badHarutomoWorld, KANTO_DATA, abdication))
      .toContainEqual(expect.stringContaining('birth_month mismatch for yuki-harutomo'));

    // V5 反例3: 注記つき採用の note 削除を検出する
    const badNoteLedger = structuredClone(KANTO_DATA);
    const targetNote = badNoteLedger.records.find((r: any) => r.verdict === 'adopted_with_note');
    targetNote.note = '';
    expect(verifyKantoState(world, badNoteLedger, abdication))
      .toContainEqual(expect.stringContaining(`missing note on adopted_with_note: ${targetNote.judgment_id}`));
  });

  it('#264: 関東追加4名はDraftの出典、所属、家、拠点と一致する。旧最終判定は保持する', () => {
    const review = KANTO_DATA.review_draft_20261227;
    expect(review.status).toBe('reviewed_pending_owner');
    expect(review.review).toMatchObject({ id: 'W-777', reviewer: 'つむぎ' });
    expect(review.candidates.map((c: any) => c.id)).toEqual([
      'hara-tanesada', 'masaki-tokishige', 'masaki-tokitaka', 'oshima-iinosuke',
    ]);
    for (const c of review.candidates) {
      const verdict = c.id === 'oshima-iinosuke' ? 'adopted_with_note' : 'adopted';
      expect(c.review).toMatchObject({ person: verdict, house: verdict, source_review: 'W-777',
        resource_base: c.placement.resource_base_region ? 'adopted' : 'adopted_no_base' });
      const p = world.persons[c.id];
      expect(p).toMatchObject({ alive: true, faction: c.placement.faction, role: 'lord',
        active_campaign_id: null, stats: c.placement.stats });
      expect(c.placement.stats_basis).toBe('model');
      expect(p).not.toHaveProperty('birth_month');
      expect(world.lineage.houses[c.placement.house]).toEqual({});
      expect(world.lineage.memberships).toContainEqual({ person: c.id, house: c.placement.house, kind: 'birth', from: null, to: null });
      expect(c.source_ids.length).toBeGreaterThan(0);
      for (const id of c.source_ids) expect(KANTO_DATA.sources.find((r: any) => r.id === id)).toMatchObject({ access: 'viewed', evidence_type: 'official_secondary' });
      if (c.prior_placement) {
        expect(c.prior_placement.allowed).toBe(false);
        expect(KANTO_DATA.records.find((r: any) => r.id === c.id && r.kind === 'person').verdict).toBe('held');
      }
      const bases = Object.entries(world.regions).filter(([, r]) => (r as any).resource_bases?.includes(c.id)).map(([rid]) => rid);
      expect(bases).toEqual(c.placement.resource_base_region ? [c.placement.resource_base_region] : []);
    }
  });

  it('#264: 既存5名の出生家・養家6件を分離し、出典と配置を照合する', () => {
    const pending = KANTO_DATA.review_lineage_draft_20261227;
    expect(pending).toMatchObject({
      status: 'reviewed_pending_owner',
      review: {
        id: 'W-782',
        reviewer: 'つむぎ',
        date: '2026-12-27',
        url: 'https://github.com/ypsilonmeister/history-sim/pull/338#issuecomment-8116703067',
        primary_source_originals_verified: false,
        membership_dates_verified: false,
      },
      house_candidate: { review: { verdict: 'adopted', source_review: 'W-782' } },
    });
    expect(pending.memberships.map((r: any) => r.review.verdict)).toEqual([
      'adopted', 'adopted', 'adopted', 'adopted', 'adopted', 'adopted_with_note',
    ]);
    expect(pending.memberships.map((r: any) => [r.membership.person, r.membership.house, r.membership.kind])).toEqual([
      ['chiba-tanetomi', 'chiba-house', 'birth'],
      ['yuki-harutomo', 'oyama-kanto-house', 'birth'],
      ['yuki-harutomo', 'yuki-house', 'adoption'],
      ['nasu-suketane', 'nasu-house', 'birth'],
      ['yura-narishige', 'yura-house', 'birth'],
      ['satake-yoshiaki', 'satake-house', 'birth'],
    ]);
    for (const r of pending.memberships) {
      expect(r.review.source_review).toBe(pending.review.id);
      expect(r.confidence).toBe('probable');
      expect(r.membership).toMatchObject({ from: null, to: null });
      expect(world.lineage.memberships.filter((m: any) => JSON.stringify(m) === JSON.stringify(r.membership))).toHaveLength(1);
      expect(r.basis).toBe('inference');
      for (const id of r.source_ids) expect(KANTO_DATA.sources.find((s: any) => s.id === id)).toMatchObject({ access: 'viewed', evidence_type: 'official_secondary' });
    }
    expect(world.lineage.houses[pending.house_candidate.id]).toEqual({});
    expect(Object.values(world.factions).some((f: any) => f.house === pending.house_candidate.id)).toBe(false);
    expect(world.lineage.memberships.filter((r: any) => r.person === 'yuki-harutomo')).toHaveLength(2);
  });

  it('V4: 上杉―北条は初期hostileのままで、上杉は1560-09に北上野を取り沼田を従える（振幅0・20シード）', () => {
    const initialRel = world.relations.find((r: any) => r.between.includes('uesugi') && r.between.includes('hojo'));
    expect(initialRel.kind).toBe('hostile');
    for (let seed = 0; seed < 20; seed++) {
      const engine = new IncidentEngine(structuredClone(world) as State, { worldSeed: seed, amplitude: 0 });
      for (let m = monthIndex(1560, 5); m <= monthIndex(1560, 8); m++) engine.stepMonth(m);
      expect(engine.state.regions.kozuke_north.controller, `seed ${seed} 1560-08`).toBe('hojo');
      engine.stepMonth(monthIndex(1560, 9));
      expect(engine.state.regions.kozuke_north.controller, `seed ${seed} 1560-09`).toBe('uesugi');
      expect(engine.state.factions.numata.overlord, `seed ${seed}`).toBe('uesugi');
    }
  }, 30000);

  it('全国シートの関東10勢力アンカーが構築でき、中部シートの anchors には入らない', () => {
    for (const fid of KANTO_FACTIONS) {
      expect(CHUBU_GEO.anchors[fid], fid).toBeUndefined();
      expect(NATIONAL_GEO.anchors[fid], fid).toBeDefined();
      expect(NATIONAL_GEO.sites[NATIONAL_GEO.anchors[fid].region], fid).toBeDefined();
    }
  });
});

describe('奥羽データの統合（Issue #94）', () => {
  const OU_DATA = ou as any;
  const OU_FACTIONS = ['date', 'mogami', 'ashina', 'tamura', 'soma', 'nanbu', 'ando-hiyama', 'onodera'] as const;
  const OU_HOUSES = [
    'date-house', 'mogami-house', 'ashina-house', 'tamura-house', 'soma-house', 'nanbu-house', 'ando-hiyama-house', 'onodera-house',
  ] as const;
  /** §3-1: 勢力 -> 本拠の城（地点 ID）。この組の一覧が、配置と地図の正解。 */
  const OU_HQ: Record<string, string> = {
    date: 'yonezawa', mogami: 'yamagata', ashina: 'kurokawa-aizu', tamura: 'miharu',
    soma: 'odaka', nanbu: 'sannohe', 'ando-hiyama': 'hiyama', onodera: 'numadate',
  };
  const OU_HEADS: Record<string, string> = {
    date: 'date-harumune', mogami: 'mogami-yoshimori', ashina: 'ashina-moriuji', tamura: 'tamura-takaaki',
    soma: 'soma-moritane', nanbu: 'nanbu-harumasa', 'ando-hiyama': 'ando-chikasue', onodera: 'onodera-terumichi',
  };
  /** §3-3: 既存13名と2026-12-30追加8名の勢力と役割 */
  const OU_PERSONS: Record<string, { faction: string; role: string }> = {
    'date-harumune': { faction: 'date', role: 'head' }, 'date-terumune': { faction: 'date', role: 'heir' },
    'date-tanemune': { faction: 'date', role: 'house_authority' }, 'nakano-munetoki': { faction: 'date', role: 'retainer' },
    'endo-motonobu': { faction: 'date', role: 'retainer' }, 'mogami-yoshimori': { faction: 'mogami', role: 'head' },
    'mogami-yoshiaki': { faction: 'mogami', role: 'heir' }, 'ashina-moriuji': { faction: 'ashina', role: 'head' },
    'tamura-takaaki': { faction: 'tamura', role: 'head' }, 'soma-moritane': { faction: 'soma', role: 'head' },
    'nanbu-harumasa': { faction: 'nanbu', role: 'head' }, 'ando-chikasue': { faction: 'ando-hiyama', role: 'head' },
    'onodera-terumichi': { faction: 'onodera', role: 'head' },
    // 2026-12-30 奥羽の採用8名（オーナー承認済み）
    'date-kubohime': { faction: 'date', role: 'wife' },
    'inawashiro-morikuni': { faction: 'ashina', role: 'retainer' },
    'kita-nobuchika': { faction: 'nanbu', role: 'retainer' },
    'oniniwa-yoshinao': { faction: 'date', role: 'retainer' },
    'sakenobe-sadatsuna': { faction: 'onodera', role: 'retainer' },
    'shimizu-masayoshi': { faction: 'ando-hiyama', role: 'retainer' },
    'tamura-gessai': { faction: 'tamura', role: 'retainer' },
    'tamura-kosaisho': { faction: 'tamura', role: 'wife' },
  };
  /** §3-3: 世界に書く親子はこの3組だけ */
  const OU_PARENTAGE: Record<string, { father: string; mother: null }> = {
    'date-harumune': { father: 'date-tanemune', mother: null },
    'date-terumune': { father: 'date-harumune', mother: null },
    'mogami-yoshiaki': { father: 'mogami-yoshimori', mother: null },
  };
  const OU_MEMBERSHIPS = [
    { person: 'date-harumune', house: 'date-house', kind: 'birth', from: null, to: null },
    { person: 'date-terumune', house: 'date-house', kind: 'birth', from: null, to: null },
    { person: 'mogami-yoshiaki', house: 'mogami-house', kind: 'birth', from: null, to: null },
  ];
  /** §3-4 の5名と Issue #254 の4名。輝宗1544は裁定5のまま置かない */
  const OU_BIRTHS: Record<string, { birth_month: number; month_assumed: boolean }> = {
    'date-harumune': { birth_month: 1519 * 12 + 1, month_assumed: true },
    'date-tanemune': { birth_month: 1488 * 12 + 1, month_assumed: true },
    'endo-motonobu': { birth_month: 1532 * 12 + 1, month_assumed: true },
    'mogami-yoshiaki': { birth_month: 1546 * 12 + 1, month_assumed: false },
    'ashina-moriuji': { birth_month: 1521 * 12 + 1, month_assumed: true },
    'soma-moritane': { birth_month: 1529 * 12 + 1, month_assumed: true },
    'nanbu-harumasa': { birth_month: 1517 * 12 + 1, month_assumed: true },
    'ando-chikasue': { birth_month: 1539 * 12 + 1, month_assumed: true },
    'onodera-terumichi': { birth_month: 1534 * 12 + 1, month_assumed: true },
  };
  const OU_PERSON_SET = new Set(Object.keys(OU_PERSONS));
  const OU_FACTION_SET = new Set<string>(OU_FACTIONS);
  const ADOPTED_CODES = ['adopted', 'adopted_with_note'];
  const claimedOu = (doc: any) => [...doc.records.filter((r: any) => typeof r.claim_id === 'string'), ...doc.castles];

  /** 配置の照合器: 世界の奥羽の人物・勢力・系譜が、§3 の表（定数）と完全一致するか。 */
  function verifyOuPlacement(w: any): string[] {
    const errors: string[] = [];
    const ouPersonIds = Object.keys(w.persons).filter((id) => OU_FACTION_SET.has(w.persons[id].faction)).sort();
    if (JSON.stringify(ouPersonIds) !== JSON.stringify([...OU_PERSON_SET].sort())) errors.push(`persons mismatch: ${ouPersonIds.join(',')}`);
    for (const [id, exp] of Object.entries(OU_PERSONS)) {
      const p = w.persons[id];
      if (!p) { errors.push(`missing person ${id}`); continue; }
      if (p.faction !== exp.faction || p.role !== exp.role) errors.push(`person mismatch ${id}: ${p.faction}/${p.role}`);
    }
    for (const fid of OU_FACTIONS) {
      const f = w.factions[fid];
      if (!f) { errors.push(`missing faction ${fid}`); continue; }
      const heirs = fid === 'date' ? ['date-terumune'] : fid === 'mogami' ? ['mogami-yoshiaki'] : [];
      if (f.head !== OU_HEADS[fid]) errors.push(`head mismatch ${fid}`);
      if (JSON.stringify(f.heirs) !== JSON.stringify(heirs)) errors.push(`heirs mismatch ${fid}`);
      if (f.heir_status !== (heirs.length ? 'known' : 'unknown')) errors.push(`heir_status mismatch ${fid}`);
      if (f.house !== `${fid}-house`) errors.push(`house mismatch ${fid}`);
      if (f.home_region !== OU_LOCAL.find(([, , id]) => id === fid)?.[0]) errors.push(`home_region mismatch ${fid}`);
    }
    // 親子: 奥羽の人物が子または親に現れる組は §3-3 の3組だけ
    const parentage = Object.entries<any>(w.lineage.parentage)
      .filter(([child, p]) => OU_PERSON_SET.has(child) || OU_PERSON_SET.has(p.father) || OU_PERSON_SET.has(p.mother));
    if (JSON.stringify(Object.fromEntries(parentage)) !== JSON.stringify(OU_PARENTAGE)) errors.push(`parentage mismatch: ${JSON.stringify(parentage)}`);
    const houses = Object.keys(w.lineage.houses).filter((h) => (OU_HOUSES as readonly string[]).includes(h)).sort();
    if (JSON.stringify(houses) !== JSON.stringify([...OU_HOUSES].sort())) errors.push(`houses mismatch: ${houses.join(',')}`);
    const memberships = w.lineage.memberships.filter((m: any) => OU_PERSON_SET.has(m.person));
    if (JSON.stringify(memberships) !== JSON.stringify(OU_MEMBERSHIPS)) errors.push(`memberships mismatch: ${JSON.stringify(memberships)}`);
    const births = Object.fromEntries(Object.keys(OU_PERSONS).filter((id) => w.persons[id]?.birth_month !== undefined)
      .map((id) => [id, w.persons[id].birth_month]));
    const expBirths = Object.fromEntries(Object.entries(OU_BIRTHS).map(([id, b]) => [id, b.birth_month]));
    if (JSON.stringify(births) !== JSON.stringify(expBirths)) errors.push(`birth_month mismatch: ${JSON.stringify(births)}`);
    return errors;
  }

  it('V1: 入力 SHA・153件の判定（83/21/5/44）・ID の重複なし・W-178 との差5件・裁定10件', () => {
    expect(OU_DATA.meta.inputs.final_check.sha256)
      .toBe('5b96cc78da9be56cbf5f8e1123027a34359163297af36578ce9a97582be11d9b');
    expect(OU_DATA.meta.counts).toEqual({ total: 153, adopted: 83, adopted_with_note: 21, downgraded: 5, held: 44, adjudications: 10 });
    const claimed = claimedOu(OU_DATA);
    expect(claimed).toHaveLength(153);
    expect(new Set(claimed.map((r: any) => r.claim_id)).size).toBe(153);
    const counts = claimed.reduce<Record<string, number>>((acc, r) => ({ ...acc, [r.verdict]: (acc[r.verdict] ?? 0) + 1 }), {});
    expect(counts).toEqual({ adopted: 83, adopted_with_note: 21, downgraded: 5, held: 44 });
    expect(OU_DATA.meta.w178_differences.map((d: any) => d.id).sort())
      .toEqual(['W168-R24', 'myoujou', 'nakaniida', 'osaki-five', 'oura-shonai']);
    for (const d of OU_DATA.meta.w178_differences) expect([d.w178, d.final]).toEqual(['注記つき採用', '格下げ']);
    expect(OU_DATA.meta.adjudications.map((a: any) => a.id)).toEqual(['A1', 'A2', 'A3', 'A4', 'A5', 'A6', 'A7', 'A8', 'A9', 'A10']);
    // 仮置きの地点の判定にも最終チェックの格下げが反映されている
    const stubPlaces = [...(stubsOu as any).places, ...(stubsOu as any).boundary_or_existing_places];
    expect(stubPlaces).toHaveLength(50);
    expect(stubPlaces.filter((p: any) => p.verdict === '格下げ').map((p: any) => p.id).sort())
      .toEqual(['myoujou', 'nakaniida', 'osaki-five', 'oura-shonai']);
    expect(OU_DATA.castles.map((c: any) => c.id).sort()).toEqual(stubPlaces.map((p: any) => p.id).sort());
  });

  it('V2: 世界の奥羽の人物は採用系の部分集合で、保留・格下げの ID は世界のどこにも無い', () => {
    const byId = (id: string) => OU_DATA.records.find((r: any) => r.kind === 'person' && r.id === id);
    for (const id of OU_PERSON_SET) expect(ADOPTED_CODES, id).toContain(byId(id).verdict);
    const worldText = JSON.stringify(worldBeforeSuccessors);
    const notPlaced = claimedOu(OU_DATA).filter((r: any) => !ADOPTED_CODES.includes(r.verdict) && ['person', 'castle', 'place'].includes(r.kind));
    expect(notPlaced.length).toBeGreaterThan(0);
    for (const r of notPlaced) {
      expect(worldText.includes(`"${r.id}"`), r.id).toBe(false);
      expect(r.in_world, r.id).toBe(false);
    }
    // 採用系でも置かない人物（裁定5・本拠の城に当たらない地点）は、世界に無い
    for (const id of ['date-masamune', 'tozawa-moriyasu', 'katakura-kagetsuna']) expect(worldText.includes(`"${id}"`), id).toBe(false);
    expect(verifyOuPlacement(worldBeforeSuccessors)).toEqual([]);
  });

  it('V2: 伊達政宗は persons・births・lineage・heirs のどこにも無い', () => {
    expect(world.persons).not.toHaveProperty('date-masamune');
    expect(world.births).not.toHaveProperty('date-masamune');
    expect(JSON.stringify(world.lineage)).not.toContain('date-masamune');
    expect(Object.values<any>(world.factions).flatMap((f) => f.heirs)).not.toContain('date-masamune');
    expect(OU_DATA.placement.not_placed_persons).toContain('date-masamune');
  });

  it('V2: 注記つき採用は note が空でなく、全文（最終チェックの根拠）を持つ', () => {
    for (const r of claimedOu(OU_DATA)) {
      if (r.verdict === 'adopted_with_note') {
        expect(String(r.note ?? '').trim().length, r.claim_id).toBeGreaterThan(0);
        expect(r.note, r.claim_id).toBe(r.review.basis);
      }
    }
  });

  it('V2: 世界の生年は固定表の9名だけで、非 Wikipedia の閲覧済み出典があり、輝宗は世界に無い。没年は世界に無い', () => {
    for (const [id, b] of Object.entries(OU_BIRTHS)) {
      expect(world.persons[id].birth_month, id).toBe(b.birth_month);
      const rec = OU_DATA.records.find((r: any) => r.kind === 'person' && r.id === id);
      expect(rec.life_history.birth_month, id).toBe(b.birth_month);
      expect(rec.life_history.month_assumed, id).toBe(b.month_assumed);
      expect(rec.birth_disposition, id).toBe('world');
      const independent = OU_DATA.sources.filter((s: any) => rec.birth_source_ids.includes(s.id) && s.access === 'viewed' && !s.url.includes('wikipedia.org'));
      expect(independent.length, id).toBeGreaterThan(0);
    }
    for (const id of ['date-terumune']) {
      expect(world.persons[id], id).not.toHaveProperty('birth_month');
      const rec = OU_DATA.records.find((r: any) => r.kind === 'person' && r.id === id);
      expect(rec.life_history.birth_year, id).toBe(1544);
      expect(rec.life_history.birth_month, id).toBeNull();
    }
    for (const id of OU_PERSON_SET) {
      expect(Object.keys(world.persons[id]).filter((k) => /died|death|life_history/.test(k)), id).toEqual([]);
    }
  });

  it('V2: 本拠の組・局地8件・通常化・地図の実座標が一覧と完全一致する', () => {
    expect(Object.keys(OU_HQ)).toEqual([...OU_FACTIONS]);
    const placedFactions = OU_DATA.placement.factions;
    expect(placedFactions.map((f: any) => [f.id, f.hq])).toEqual(Object.entries(OU_HQ));
    for (const [rid,parent,fid,hq] of OU_LOCAL) {
      expect(world.factions[fid], fid).toMatchObject({
        exists: true, status: 'active', treasury_supply: 0, maintainable_troops: 0, exhaustion: 0, home_region: rid,
      });
      expect(world.factions[fid], fid).not.toHaveProperty('stub');
      expect(world.regions[parent].controller, parent).toBeNull();
      expect(world.regions[rid], rid).toMatchObject({controller:fid,neighbors:[parent],occupier:null,occupation_months:0,terrain:'plain'});
      expect(world.regions[parent].neighbors,parent).toContain(rid);
      expect(Object.keys(world.regions).filter(id => world.regions[id].controller === fid)).toEqual([rid]);
      const rec = OU_DATA.castles.find((r: any) => r.id === hq);
      const placement = OU_DATA.local_seat_placement_20261231.sites.find((r: any) => r.region === rid);
      expect(rec.verdict).toBe('adopted');
      expect(placement).toMatchObject({parent,faction:fid,head:world.factions[fid].head,castle_id:hq,source_ids:rec.source_ids,
        resources:Object.fromEntries(['population','kokudaka','garrison','mobilizable_troops','supply_stock','appraised_kokudaka'].map(k=>[k,world.regions[rid][k]])),neighbors:[parent],activation:'normal_faction',basis:'model'});
      expect(placedFactions.find((r:any)=>r.id===fid)).toMatchObject({home_region:rid,previous_stub:{replace_with:fid,schedule:[]},activation:'normal_faction'});
      expect((mapSites as any)[rid]).toEqual((mapSites as any)[hq]);
      expect(NATIONAL_GEO.shapes[rid]).toBeDefined();
      expect((CHUBU_GEO.sites as any)[rid]).toBeUndefined();
    }
    for(const parent of ['mutsu','dewa']){
      const locals=OU_LOCAL.filter(([,p])=>p===parent).map(([id])=>world.regions[id]);
      const original={population:10000,kokudaka:3000,garrison:500,mobilizable_troops:200,supply_stock:200,
        appraised_kokudaka:(appraisal.records as any[]).find(r=>r.id===parent).whole_province_appraised_kokudaka};
      for(const [field,total] of Object.entries(original)){
        expect(Number.isSafeInteger(total), parent+':'+field).toBe(true);
        const shared=Math.floor(total*0.1);
        expect(world.regions[parent][field],parent+':'+field).toBe(total-shared);
        locals.forEach((local,i)=>expect(local[field],parent+':'+field).toBe(Math.floor(shared/locals.length)+Number(i<shared%locals.length)));
      }
    }
    expect(OU_DATA.local_seat_placement_20261231.sites.map((r:any)=>r.region)).toEqual(OU_LOCAL_REGIONS);
    // ワールドの地域に、奥羽の本拠の城・奥羽の勢力 ID を名前にした地域は無い
    const hqIds = Object.values(OU_HQ);
    for (const rid of Object.keys(world.regions)) expect([...hqIds, ...OU_FACTIONS], rid).not.toContain(rid);
    for (const c of OU_DATA.castles) {
      const hq = hqIds.includes(c.id);
      expect(Object.prototype.hasOwnProperty.call(mapSites, c.id), c.id).toBe(hq);
      if (!hq) continue;
      expect(ADOPTED_CODES, c.id).toContain(c.verdict);
      expect(c.effective_controller, c.id).toBeNull();
      expect(c.coordinates, c.id).toEqual((mapSites as any)[c.id]);
      expect(c.coordinate_source_id, c.id).toBe('W168-GSI');
      expect(String(c.coordinate_locator).length, c.id).toBeGreaterThan(0);
      expect(OU_DATA.sources.find((s: any) => s.id === c.coordinate_source_id), c.id).toBeDefined();
      expect(c.map_anchor_for).toBe(Object.keys(OU_HQ).find((f) => OU_HQ[f] === c.id));
    }
    // 全国シートの局地本拠は城座標の投影点に一致。固定アンカーは各局地。
    const pr = (mapProjection as any).national;
    const project = makeProjector(pr.north, pr.west, pr.latUnit, pr.lonUnit);
    for (const fid of OU_FACTIONS) {
      const anchor = NATIONAL_GEO.anchors[fid];
      expect(anchor, fid).toBeDefined();
      const [x, y] = project(...((mapSites as any)[OU_HQ[fid]] as [number, number]));
      expect(anchor.at[0], fid).toBeCloseTo(x, 6);
      expect(anchor.at[1], fid).toBeCloseTo(y, 6);
      expect(anchor.region, fid).toBe(OU_LOCAL.find(([, , id])=>id===fid)?.[0]);
      expect(factionAnchor(world, fid, NATIONAL_GEO), fid).not.toBeNull();
    }
    // 九州10家は局地拠点を得た。固定アンカーは本拠の実座標を投影した点。
    for (const [rid, , fid, site] of KYUSHU_LOCAL) {
      const [x, y] = project(...((mapSites as any)[site] as [number, number]));
      expect(NATIONAL_GEO.anchors[fid].at[0], fid).toBeCloseTo(x, 6);
      expect(NATIONAL_GEO.anchors[fid].at[1], fid).toBeCloseTo(y, 6);
      expect(NATIONAL_GEO.anchors[fid].region, fid).toBe(rid);
      expect(factionAnchor(world, fid, NATIONAL_GEO), fid).not.toBeNull();
    }
  });

  it('V2: 陸奥・出羽は無支配のまま局地辺だけ追加、奥羽外交4組を維持', () => {
    for (const rid of ['mutsu', 'dewa']) {
      expect(world.regions[rid].controller, rid).toBeNull();
      expect(world.regions[rid].neighbors, rid).toEqual([...(stubsOu as any).regions[rid].neighbors,...OU_LOCAL.filter(([,p])=>p===rid).map(([id])=>id)]);
    }
    const expected = [
      { between: ['nasu', 'ashina'], kind: 'hostile' },
      { between: ['satake', 'ashina'], kind: 'hostile' },
      { between: ['date', 'soma'], kind: 'hostile' },
      { between: ['ashina', 'tamura'], kind: 'hostile' },
    ];
    expect(world.relations.filter((r: any) => r.between.some((f: string) => OU_FACTION_SET.has(f)))).toEqual(expected);
    expect(OU_DATA.placement.relations).toEqual(expected);
  });

  it('V2: 実際の値の照合。表に無い父子・後継・役割を足した複製は不合格になる', () => {
    expect(verifyOuPlacement(worldBeforeSuccessors)).toEqual([]);
    // 表に無い父子（稙宗→中野）。両者が名簿にいても書かれない
    const extraParent = structuredClone(world);
    extraParent.lineage.parentage['nakano-munetoki'] = { father: 'date-tanemune', mother: null };
    expect(verifyOuPlacement(extraParent)).toContainEqual(expect.stringContaining('parentage mismatch'));
    const lostParent = structuredClone(world);
    delete lostParent.lineage.parentage['date-terumune'];
    expect(verifyOuPlacement(lostParent)).toContainEqual(expect.stringContaining('parentage mismatch'));
    const extraHeir = structuredClone(world);
    extraHeir.factions.ashina.heirs = ['ashina-moriuji'];
    expect(verifyOuPlacement(extraHeir)).toContainEqual(expect.stringContaining('heirs mismatch ashina'));
    const wrongRole = structuredClone(world);
    wrongRole.persons['date-tanemune'].role = 'lord';
    expect(verifyOuPlacement(wrongRole)).toContainEqual(expect.stringContaining('person mismatch date-tanemune'));
    const extraMembership = structuredClone(world);
    extraMembership.lineage.memberships.push({ person: 'nakano-munetoki', house: 'date-house', kind: 'birth', from: null, to: null });
    expect(verifyOuPlacement(extraMembership)).toContainEqual(expect.stringContaining('memberships mismatch'));
    const extraBirth = structuredClone(world);
    extraBirth.persons['date-terumune'].birth_month = 1544 * 12 + 1;
    expect(verifyOuPlacement(extraBirth)).toContainEqual(expect.stringContaining('birth_month mismatch'));
    const homeRegion = structuredClone(world);
    homeRegion.factions.date.home_region = 'dewa';
    expect(verifyOuPlacement(homeRegion)).toContainEqual(expect.stringContaining('home_region mismatch date'));
    // 後継の輝宗・義光は出生所属を持つので、系譜の判定で適格になる
    const engine = new IncidentEngine(structuredClone(world) as State, { worldSeed: 0, amplitude: 0 });
    expect(evaluateHeirs(engine.state, 'date', monthIndex(1560, 5))[0]).toBe('date-terumune');
    expect(evaluateHeirs(engine.state, 'mogami', monthIndex(1560, 5))[0]).toBe('mogami-yoshiaki');
  });

  it('V2: 確度は下書きを上限とし、格下げ・保留は null。判定原文は review に分けて残る', () => {
    const rank: Record<string, number> = { null: 0, probable: 1, confirmed: 2 };
    for (const r of claimedOu(OU_DATA)) {
      expect(rank[String(r.confidence)], r.claim_id).toBeLessThanOrEqual(rank[String(r.draft_confidence)]);
      if (!ADOPTED_CODES.includes(r.verdict)) expect(r.confidence, r.claim_id).toBeNull();
      expect(r.review.verdict_code, r.claim_id).toBe(r.verdict);
      if (r.evidence_type === 'compiled') expect(r.confidence, r.claim_id).not.toBe('confirmed');
    }
    const harumune = OU_DATA.records.find((r: any) => r.kind === 'person' && r.id === 'date-harumune');
    expect(harumune).toMatchObject({ verdict: 'adopted', confidence: 'probable', draft_confidence: 'probable' });
    expect(harumune.review.confidence).toBe('confirmed');
    // 下書きが未設定なら、最終チェックが confirmed でも台帳は null
    const terumune = OU_DATA.records.find((r: any) => r.kind === 'person' && r.id === 'date-tanemune');
    expect(terumune).toMatchObject({ verdict: 'adopted', confidence: null, draft_confidence: null });
    expect(terumune.review.confidence).toBe('confirmed');
    // 能力値は model の記録（既存13名＋追加8名）
    const stats = OU_DATA.records.filter((r: any) => r.kind === 'stats');
    expect(stats.map((r: any) => r.id).sort()).toEqual([...OU_PERSON_SET].sort());
    for (const sr of stats) {
      expect(sr).toMatchObject({ verdict: 'not_applicable', basis: 'model', evidence_type: 'model', confidence: null });
      expect(world.persons[sr.id].stats, sr.id).toEqual(sr.stats);
    }
  });

  it('V2: 裁定リスト10件は対象の属性だけを外し、残る属性は世界に置く', () => {
    const adj = (n: string) => OU_DATA.meta.adjudications.find((a: any) => a.id === n);
    expect(adj('A1').status).toBe('partially_placed');
    // 裁定1: 移譲年は置かず、晴宗→輝宗の父子と後継は置く
    expect(world.lineage.parentage['date-terumune']).toEqual({ father: 'date-harumune', mother: null });
    expect(world.factions.date.heirs).toEqual(['date-terumune']);
    // 裁定2: 義光の人物・父子・後継・生年は残る
    expect(world.lineage.parentage['mogami-yoshiaki']).toEqual({ father: 'mogami-yoshimori', mother: null });
    // 裁定3〜10の対象は世界に無い
    const removed = ['oura-tamenobu', 'shirakawa-harutsuna', 'shirakawa-yoshichika', 'kunohe-masazane', 'osaki-yoshinao', 'osaki-yoshitaka',
      'kasai-harutane', 'nikaido-teruyuki', 'nikaido-moriyoshi', 'tozawa-michimori', 'daibaoji-yoshimasu'];
    for (const id of removed) expect(world.persons, id).not.toHaveProperty(id);
    for (const fid of ['oura', 'kunohe', 'osaki', 'kasai', 'nikaido', 'tozawa', 'daibaoji', 'shirakawa-yuki', 'komine', 'ando-minato']) {
      expect(world.factions, fid).not.toHaveProperty(fid);
    }
  });

  it('V2: トレース目標・参照事実は奥羽の項目を足さない。期間内の採用系イベントは観測に置く', () => {
    const ouEvents = OU_DATA.records.filter((r: any) => r.kind === 'event').map((r: any) => r.id);
    for (const id of ouEvents) {
      expect(targetData.targets.some((t: any) => t.event_id === id), id).toBe(false);
      expect(JSON.stringify(referenceData), id).not.toContain(id);
    }
    expect(OU_DATA.observations.filter((o: any) => o.claim_id).map((o: any) => o.claim_id))
      .toEqual(['W168-E11', 'W168-E12', 'W168-E13', 'W168-E14', 'W168-E16', 'W168-E17', 'W168-E18']);
  });
});

describe('当主の継承月と出典記録（Issue #254）', () => {
  it('head_changed_month を持つ勢力は閲覧済みの出典を持ち、残りは「不明」と記録する', () => {
    const set = SIDECARS.flatMap((doc) => (doc.issue254?.head_succession ?? []).map((r: any) => ({ ...r, doc })));
    const unknown = SIDECARS.flatMap((doc) => doc.issue254?.head_succession_unknown ?? []);
    const placed = Object.entries<any>(world.factions).filter(([, f]) => f.head_changed_month !== undefined);
    expect(set.map((r: any) => r.faction).sort()).toEqual(placed.map(([id]) => id).sort());
    expect([...set, ...unknown].map((r: any) => r.faction).sort()).toEqual(Object.keys(world.factions).sort());
    for (const r of set) {
      const f = world.factions[r.faction];
      expect(f.head, r.faction).toBe(r.person);
      expect(f.head_changed_month, r.faction).toBe(r.head_changed_month);
      expect(f.head_changed_month, r.faction).toBeLessThanOrEqual(1560 * 12 + 5);
      expect(r.source_ids.some((id: string) => r.doc.sources.some((x: any) => x.id === id
        && x.access === 'viewed' && x.evidence_type === r.evidence_type && !x.url.includes('wikipedia.org'))), r.faction).toBe(true);
    }
  });
});

describe('1560年5月の外交関係の追加（Issue #264、W-783）', () => {
  // 盤面に置く組と、史実の判定は採用でも置かない組。どちらも正確な一覧で固定する
  const EXPECTED = [
    { name: '九州', doc: kyushu as any,
      placed: ['mori~otomo:hostile', 'munakata~otomo:hostile', 'kimotsuki~shimazu-hoshu:hostile'],
      notPlaced: ['munakata~mori:alliance', 'shimazu~shimazu-hoshu:alliance', 'hongo~shimazu-hoshu:alliance', 'shimazu~hongo:alliance'] },
    { name: '関東', doc: kanto as any,
      placed: ['narita~hojo:subordinate', 'yuki~oda-hitachi:hostile', 'yuki~hojo:alliance',
        // ゆうやの裁定（2026-12-27）で、以前の hostile・上杉との alliance から改めた
        'ota-iwatsuki~hojo:subordinate', 'yura~hojo:subordinate'],
      notPlaced: ['numata~hojo:subordinate', 'nasu~satake:alliance'] },
    { name: '奥羽', doc: ou as any,
      placed: ['nasu~ashina:hostile', 'satake~ashina:hostile', 'date~soma:hostile', 'ashina~tamura:hostile'], notPlaced: [] },
    { name: '北陸', doc: hokuriku as any,
      placed: ['uesugi~shiina:alliance', 'uesugi~hatakeyama-noto:alliance'], notPlaced: [] },
  ];
  const key = (r: any) => `${r.between.join('~')}:${r.kind}`;

  it.each(EXPECTED)('$name: 査読で採用された組だけを記録し、置く組と置かない組が世界と一致する', ({ doc, placed, notPlaced }) => {
    const draft = doc.review_draft_20261227_relations;
    expect(draft).toMatchObject({ issue: 264, as_of: '1560-05', status: 'reviewed_pending_owner', review: { work_id: 'W-783' } });
    expect(draft.relations.filter((r: any) => r.in_world).map(key)).toEqual(placed);
    expect(draft.relations.filter((r: any) => !r.in_world).map(key)).toEqual(notPlaced);
    const sources = draft.source_register.map((s: any) => s.id);
    for (const r of draft.relations) {
      expect(['adopted', 'adopted_with_note'], r.id).toContain(r.verdict);
      expect(r.basis, r.id).toBe('inference');
      expect(r.source_ids.length + r.related_judgment_ids.length, r.id).toBeGreaterThan(0);
      for (const id of r.source_ids) expect(sources, r.id).toContain(id);
      const inWorld = world.relations.filter((x: any) => r.between.every((f: string) => x.between.includes(f)));
      expect(inWorld, r.id).toEqual(r.in_world ? [{ between: r.between, kind: r.kind }] : []);
      expect(Boolean(r.not_placed_reason), r.id).toBe(!r.in_world);
      if (r.kind === 'subordinate') {
        expect(world.factions[r.between[0]].overlord ?? null, r.id).toBe(r.in_world ? r.between[1] : null);
      }
      if (r.replaces) expect(world.relations, r.id).not.toContainEqual(r.replaces);
    }
  });
});
