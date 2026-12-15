/** Issue #127: 全国の仮置き（令制国1つ＝地域1つ）のデータ整合（V1）。 */
import { describe, expect, it } from 'vitest';
import worldData from '@data/national/world_1560.json';
import adjacency from '../../../scripts/map/national/province_adjacency.json';
import { STUB_FACTIONS, STUB_NEIGHBORS, STUB_REGIONS, STUB_SIDECARS } from './stubs127.fixture';

const world = worldData as any;
const ADOPTED = ['採用', '注記つき採用'];
/** 支配者を持つ新しい地域。国の地点の支配候補が単一の勢力で、検証が採用したものだけ（設計 G4）。 */
const CONTROLLERS: Record<string, string> = { aki: 'mori', suo: 'mori', nagato: 'mori', izumo: 'amago' };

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
const CHUGOKU_PERSONS = [
  'mori-takamoto', 'mori-motonari', 'mori-terumoto', 'kikkawa-motoharu', 'kobayakawa-takakage',
  'shishido-takaie', 'amago-haruhisa', 'amago-yoshihisa',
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

  it('資源・地形は全地域で同じテンプレート値（basis=model）で、峠・川の障害は置かない', () => {
    for (const id of STUB_REGIONS) {
      const { controller: _c, neighbors: _n, ...rest } = world.regions[id];
      expect(rest, id).toEqual({
        occupier: null, occupying_campaign_id: null, occupation_months: 0, terrain: 'plain', population: 10000,
        kokudaka: 3000, devastation: 0, garrison: 500, mobilizable_troops: 200, supply_stock: 200,
      });
    }
    for (const sc of Object.values(STUB_SIDECARS)) {
      expect(sc.meta).toMatchObject({ issue: 127, provisional: true, basis: 'model' });
      expect(sc.meta.note).toContain('史実の推定値ではない');
    }
  });

  it('仮置き16勢力＋九州10勢力＝26勢力、既存102名＋毛利・尼子8名＋九州16名＝126名で、mori・amago の仮勢力契約を維持する', () => {
    expect(Object.keys(world.factions)).toHaveLength(16 + KYUSHU_FACTIONS.length);
    for (const id of STUB_FACTIONS) {
      expect(world.factions[id], id).toMatchObject({
        exists: true, status: 'active', treasury_supply: 200, maintainable_troops: 0,
        exhaustion: 0, stub: { replace_with: id, schedule: [] },
      });
    }
    const kyushuSet = new Set<string>(KYUSHU_FACTIONS);
    const chugokuPersons = Object.keys(world.persons).filter((id) => STUB_FACTIONS.includes(world.persons[id].faction));
    const kyushuPersons = Object.keys(world.persons).filter((id) => kyushuSet.has(world.persons[id].faction));
    const basePersons = Object.keys(world.persons).filter((id) => !STUB_FACTIONS.includes(world.persons[id].faction) && !kyushuSet.has(world.persons[id].faction));
    expect(basePersons).toHaveLength(102);
    expect(chugokuPersons.sort()).toEqual([...CHUGOKU_PERSONS].sort());
    expect(kyushuPersons.sort()).toEqual([...KYUSHU_PERSONS].sort());
    expect(Object.keys(world.persons)).toHaveLength(102 + CHUGOKU_PERSONS.length + KYUSHU_PERSONS.length);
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
