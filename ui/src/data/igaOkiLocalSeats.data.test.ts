import { describe, expect, it } from 'vitest';
import data from '@data/national/world_1560.json';
import ledger from '@data/national/sources/background12.json';
import mapSites from '@data/national/map_sites.json';
import { NATIONAL_GEO } from './geography.regions';
import { validateInvariants, type State } from '../engine/incident/index';
import { FACTIONS } from './metadata';
const w=data as unknown as State;
const cases=[
  {parent:'iga',region:'iga_momochi',faction:'momochi-iga',coord:[34.737727,136.218007],appraisal:100000},
  {parent:'oki',region:'oki_kounoo',faction:'oki-kounoo',coord:[36.204610,133.320665],appraisal:10980},
] as const;
describe('伊賀・隠岐：局地の足場と当主欠測を区別（#450）',()=>{
  it.each(cases)('$region は史料を引く局地のみ、資源保存・親面保留・偽の当主なし',({parent,region,faction,coord,appraisal})=>{
    expect(w.regions[parent]).toMatchObject({controller:null,provisional:true});
    expect(w.regions[region]).toMatchObject({controller:faction,neighbors:[parent]});
    expect(w.regions[region]).not.toHaveProperty('provisional');
    expect(w.factions[faction]).toMatchObject({head:null,heir_status:'unknown',heirs:[],home_region:region,treasury_supply:0,maintainable_troops:0});
    expect(w.factions[faction]).not.toHaveProperty('stub');
    expect(Object.values(w.persons).filter(p=>p.faction===faction)).toHaveLength(0);
    expect(w.relations.filter(r=>r.between.includes(faction))).toEqual([]);
    expect(Object.keys(w.regions).filter(id=>w.regions[id].neighbors.includes(region))).toEqual([parent]);
    const budget={population:1000,kokudaka:300,garrison:50,mobilizable_troops:20,supply_stock:20,appraised_kokudaka:appraisal} as const;
    for(const k of Object.keys(budget) as (keyof typeof budget)[]){
      expect(w.regions[region][k],k).toBe(Math.floor(budget[k]/10));
      expect(w.regions[parent][k]!+w.regions[region][k]!,k).toBe(budget[k]);
    }
    expect(mapSites[region]).toEqual(coord);
    expect(NATIONAL_GEO.sites[region]).toBeDefined();
    expect(FACTIONS[faction].main).toMatch(/^#[a-f0-9]{6}$/i);
    for(const id of [region,faction]){
      const r=ledger.records.find(r=>r.id===id)!;
      expect(r).toMatchObject({in_world:true,basis:'inference',confidence:'probable'});
      for(const s of r.source_ids) expect(ledger.sources.some(x=>x.id===s),s).toBe(true);
    }
  });
  it('隠岐の海路と加賀の単一当主を作らず、不変条件を満たす',()=>{
    expect(w.regions.oki.neighbors).toEqual(['oki_kounoo']);
    expect(w.regions.kaga).toMatchObject({controller:null,provisional:true});
    expect(()=>validateInvariants(structuredClone(w))).not.toThrow();
  });
});
