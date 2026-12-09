/** 全国版の第1単位（Issue #46、DESIGN.md §11-19）のデータ整合と、4軸ゲート・予定・西進の確認。 */
import { describe, expect, it } from 'vitest';
import baseReference from '@data/integration/okehazama_reference.json';
import baseWorld from '@data/integration/okehazama_world.json';
import baseTargets from '@data/integration/trace_targets.json';
import evalExtra from '@data/national/naming_eval_cases.json';
import patternExtra from '@data/national/patterns.json';
import referenceData from '@data/national/reference.json';
import hojo from '@data/national/sources/hojo.json';
import takeda from '@data/national/sources/takeda.json';
import terrain from '@data/national/sources/terrain.json';
import { NATIONAL_GEO } from './geography.national';
import uesugi from '@data/national/sources/uesugi.json';
import targetData from '@data/national/trace_targets.json';
import worldData from '@data/national/world_1560.json';
import patternBase from '@data/patterns/s0_patterns.json';
import { validateInvariants, type State } from '../engine/incident/index';
import { buildRegistry, mergePatternData } from '../engine/naming/index';
import { mergeEvalCases } from '../engine/integration/gates';
import { } from '../engine/integration/referenceFacts';
import { } from '../engine/integration/trace';

const world = worldData as any;
const base = baseWorld as any;
const SIDECARS = [takeda, uesugi, hojo] as any[];
const NEW_REGIONS = ['kai', 'shinano_south', 'shinano_north', 'echigo', 'kozuke', 'sagami'];
const NEW_FACTIONS = ['takeda', 'uesugi', 'hojo'];
const STATS = ['ambition', 'intellect', 'leadership', 'loyalty', 'politics', 'valor'];
const SCHEDULE = world.factions.uesugi.stub.schedule as any[];

describe('全国版のデータ整合', () => {
  it('不変条件・隣接の対称性・ID 参照・能力値', () => {
    expect(() => validateInvariants(structuredClone(world) as State)).not.toThrow();
    for (const [id, r] of Object.entries<any>(world.regions)) {
      for (const n of r.neighbors) expect(world.regions[n].neighbors, `${id}-${n}`).toContain(id);
    }
    for (const [id, p] of Object.entries<any>(world.persons)) {
      expect(Object.keys(world.factions), id).toContain(p.faction);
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

  it('既存の4勢力・人物・4地域は縦切りと同じで、差は追加の隣接と関係だけ', () => {
    for (const section of ['factions', 'persons'] as const) {
      for (const [id, value] of Object.entries(base[section])) expect(world[section][id], id).toEqual(value);
    }
    const added: Record<string, string[]> = { suruga: ['kai', 'sagami'], mikawa: ['shinano_south'], mino: ['shinano_south'] };
    for (const [id, r] of Object.entries<any>(base.regions)) {
      const { crossings: _c, ...own } = world.regions[id];
      expect(own, id).toEqual({ ...r, neighbors: [...r.neighbors, ...(added[id] ?? [])] });
    }
    expect(world.relations.slice(0, base.relations.length)).toEqual(base.relations);
    expect(world.period).toEqual(base.period);
  });

  it('新規6地域の資源は同じ1組', () => {
    for (const id of NEW_REGIONS) {
      const { controller: _c, neighbors: _n, terrain: _t, crossings: _x, ...resources } = world.regions[id];
      expect(resources, id).toEqual({
        occupier: null, occupying_campaign_id: null, occupation_months: 0, population: 10000, kokudaka: 3000,
        devastation: 0, garrison: 500, mobilizable_troops: 200, supply_stock: 200,
      });
    }
  });

  it('追加した人物・地域・勢力・予定にサイドカーがあり、確認済みの種別は閲覧した出典を持つ', () => {
    const records = SIDECARS.flatMap((s) => s.records);
    const has = (kind: string, id: string) => records.some((r) => r.kind === kind && r.id === id);
    for (const [id, p] of Object.entries<any>(world.persons)) {
      if (NEW_FACTIONS.includes(p.faction)) expect(has('person', id), id).toBe(true);
    }
    for (const id of NEW_REGIONS) expect(has('region', id), id).toBe(true);
    for (const id of NEW_FACTIONS) expect(has('faction', id), id).toBe(true);
    for (const entry of SCHEDULE) expect(has('schedule', entry.id), entry.id).toBe(true);
    for (const sidecar of SIDECARS) {
      for (const r of [...sidecar.records, ...(sidecar.castles ?? [])]) {
        // 判定案があるのは武田だけ。仮勢力には採用の印を付けない
        expect(sidecar === takeda ? ['adopted', 'adopted_with_note', 'downgraded', 'held', 'not_applicable']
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
        if (r.kind !== 'person' || (world.persons[r.id].birth_month ?? null) === null) continue;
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
    for (const key of ['reference_facts', 'historical_series']) {
      expect(reference[key]).toEqual(expect.arrayContaining(original[key]));
    }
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

describe('地形と経路の障害の根拠（Issue #57、sources/terrain.json）', () => {
  const records = terrain.records as any[];
  const edgeId = (a: string, b: string) => [a, b].sort().join('~');
  const edges = Object.entries<any>(world.regions).flatMap(([a, r]) => Object.entries<string>(r.crossings ?? {})
    .filter(([b]) => a < b).map(([b, kind]) => [edgeId(a, b), kind] as const));

  it('世界の terrain・crossings がサイドカーのレコードと過不足なく一致する', () => {
    const terrains = Object.fromEntries(records.filter((r) => r.kind === 'terrain').map((r) => [r.id, r.value]));
    expect(terrains).toEqual(Object.fromEntries(Object.entries<any>(world.regions).map(([id, r]) => [id, r.terrain])));
    const crossings = Object.fromEntries(records.filter((r) => r.kind === 'crossing').map((r) => [r.id, r.value]));
    expect(crossings).toEqual(Object.fromEntries(edges));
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

  it('辺の map_feature は、地図に描いた河川・山地の名前か、明示の null', () => {
    const rivers = NATIONAL_GEO.rivers.map((r) => r.name);
    const mountains = NATIONAL_GEO.mountains.map((m) => m.name);
    for (const r of records.filter((x) => x.kind === 'crossing')) {
      expect(r, r.id).toHaveProperty('map_feature');
      if (r.map_feature !== null) expect(r.value === 'river' ? rivers : mountains, r.id).toContain(r.map_feature);
    }
  });
});
