import { describe, expect, it } from 'vitest';
import rawWorld from '@data/national/world_1560.json';
import mori from '@data/national/sources/mori.json';
import background from '@data/national/sources/background12.json';
import appraisal from '@data/national/sources/appraisal.json';
import mapSites from '@data/national/map_sites.json';
import {validateInvariants,type State} from '../engine/incident/index.ts';
const w = rawWorld as unknown as State;
const cases = [
  {parent:'inaba',region:'inaba_fuse_tenjin',faction:'yamana-inaba',source:mori,coord:[35.509373,134.176461],budget:{population:10000,kokudaka:3000,garrison:500,mobilizable_troops:200,supply_stock:200,appraised_kokudaka:88500}},
  {parent:'iki',region:'iki_tateishi',faction:'tateishi-iki',source:background,coord:[33.805100,129.687300],budget:{population:1000,kokudaka:300,garrison:50,mobilizable_troops:20,supply_stock:20}},
] as const;
describe('因幡・壱岐の局地限定、当主欠測',()=>{
  it.each(cases)('$region: 家だけを置き、親面・資源・既存人物を保存',({parent,region,faction,source,coord,budget})=>{
    expect(w.regions[parent]).toMatchObject({controller:null,provisional:true});
    expect(w.regions[region]).toMatchObject({controller:faction,neighbors:[parent]});
    expect(w.regions[region]).not.toHaveProperty('provisional');
    expect(w.factions[faction]).toMatchObject({head:null,heir_status:'unknown',heirs:[],home_region:region,treasury_supply:0,maintainable_troops:0});
    expect(w.factions[faction]).not.toHaveProperty('stub');
    expect(Object.values(w.persons).filter(p=>p.faction===faction)).toHaveLength(0);
    expect(Object.keys(w.regions).filter(k=>w.regions[k].neighbors.includes(region))).toEqual([parent]);
    for(const [k,total] of Object.entries(budget)){
      const key=k as keyof typeof budget;
      const local=Math.floor(total/10);
      expect(w.regions[region][key],k).toBe(local);
      expect(w.regions[parent][key],k).toBe(total-local);
    }
    expect(mapSites[region]).toEqual(coord);
    for(const id of [region,faction]){
      const r=source.records.find(r=>r.id===id)!;
      expect(r).toMatchObject({in_world:true,basis:'inference',confidence:'probable'});
      for(const s of r.source_ids) expect(source.sources.some(x=>x.id===s),s).toBe(true);
    }
  });
  it('壱岐の海路・参考石高欠測と因幡別家の区別を維持し、不変条件を満たす',()=>{
    expect(w.regions.iki.neighbors).toEqual(['iki_tateishi']);
    expect(w.regions.iki).not.toHaveProperty('appraised_kokudaka');
    expect(w.regions.iki_tateishi).not.toHaveProperty('appraised_kokudaka');
    expect(appraisal.meta.unallocated_or_unlisted.iki_tateishi.province).toBe('iki');
    expect(w.factions['yamana-tajima'].head).toBe('yamana-suketoyo');
    expect(()=>validateInvariants(structuredClone(w))).not.toThrow();
  });
});
