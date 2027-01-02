import { describe, expect, it } from 'vitest';
import references from '@data/national/map_institutions.json';
import rawWorld from '@data/national/world_1560.json';
import ledger from '@data/national/sources/hokuriku.json';
import projections from '@data/national/map_projection.json';
import { makeProjector, OKEHAZAMA_GEO } from './geography';
import { CHUBU_GEO } from './geography.chubu';
import { NATIONAL_GEO } from './geography.regions';

describe('制度拠点の開始時の史料参考（#102）', () => {
  it('地図参照だけを増やし、領地・勢力・作戦点・本拠を増やさない', () => {
    expect(references.as_of).toBe('1560-05');
    expect(rawWorld.regions.kaga).toMatchObject({controller:null, provisional:true});
    expect(Object.keys(rawWorld.regions)).toHaveLength(124);
    expect(Object.keys(rawWorld.factions)).toHaveLength(73);
    expect(Object.keys(rawWorld.persons)).toHaveLength(279);
    expect(NATIONAL_GEO.localSiteIds?.size).toBe(54);
    expect(OKEHAZAMA_GEO.institutionRefs).toBeUndefined();
    expect(CHUBU_GEO.institutionRefs).toBeUndefined();
    expect(NATIONAL_GEO.institutionRefs?.map(r=>r.id)).toEqual(references.records.map(r=>r.id));
    const ids=references.records.map(r=>r.id);
    expect(new Set(ids).size).toBe(ids.length);
    const {north,west,latUnit,lonUnit}=projections.national;
    const project=makeProjector(north,west,latUnit,lonUnit);
    for(const record of references.records){
      const ref=NATIONAL_GEO.institutionRefs!.find(r=>r.id===record.id)!;
      expect(record).toMatchObject({engine_input:false,basis:'inference',confidence:'probable'});
      expect(record.sources.length).toBeGreaterThanOrEqual(2);
      expect(ref.at).toEqual(project(record.coordinates[0],record.coordinates[1]));
      expect(ref.description).toContain('1560-05史料参考');
      expect(ref.description).toContain('領有・兵力・現在の存続を表さない');
      expect(NATIONAL_GEO.sites).not.toHaveProperty(record.id);
      expect(NATIONAL_GEO.shapes).not.toHaveProperty(record.id);
      expect(NATIONAL_GEO.localSiteIds?.has(record.id)).toBe(false);
      expect(Object.values(NATIONAL_GEO.anchors).some(r=>r.region===record.id)).toBe(false);
      expect(rawWorld.regions).not.toHaveProperty(record.id);
      expect(rawWorld.factions).not.toHaveProperty(record.id);
    }
    expect(references.records[0].coordinates).toEqual([36.564893,136.658151]);
    expect(references.records[1].coordinates).toEqual([34.686822,135.528735]);
    for(const id of references.records.flatMap(r=>r.ledger_refs)){
      const match=[...ledger.records,...ledger.castles,...ledger.observations].find(r=>r.id===id);
      expect(match).toMatchObject({in_world:false,verdict:'adopted'});
    }
    expect(NATIONAL_GEO.note).toContain('制度拠点');
  });
});
