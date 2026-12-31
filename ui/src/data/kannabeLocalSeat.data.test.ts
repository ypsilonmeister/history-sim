import { describe, expect, it } from 'vitest';
import world from '@data/national/world_1560.json';
import ledger from '@data/national/sources/mori.json';
import appraisal from '@data/national/sources/appraisal.json';
import terrain from '@data/national/sources/terrain.json';
import mapSites from '@data/national/map_sites.json';

describe('備後神辺城の局地限定配置', () => {
  it('初期の国全域支配を断定せず既存人物・勢力を再利用する', () => {
    const site = ledger.kannabe_local_seat_20261231;
    expect(world.regions.bingo.controller).toBeNull();
    expect(world.regions.bingo_kannabe).toMatchObject({controller:'mori',neighbors:['bingo']});
    expect(world.persons[site.castellan as keyof typeof world.persons]).toMatchObject({faction:'mori',role:'lord',alive:true});
    for (const id of site.source_ids) expect(ledger.sources.some(s=>s.id===id),id).toBe(true);
    expect(Object.entries(world.regions).filter(([,r])=>r.neighbors.includes('bingo_kannabe' as never)).map(([id])=>id)).toEqual(['bingo']);
    expect(mapSites.bingo_kannabe).toEqual(site.coordinate);
  });
  it('親の六資源を保存し既存局地と同じ10%を整数分割する', () => {
    const totals = {population:10000,kokudaka:3000,garrison:500,mobilizable_troops:200,supply_stock:200,appraised_kokudaka:186100};
    for(const k of Object.keys(totals) as (keyof typeof totals)[]){
      const share=Math.floor(totals[k]/10);
      expect(world.regions.bingo_kannabe[k],k).toBe(share);
      expect(world.regions.bingo[k],k).toBe(totals[k]-share);
    }
    expect(appraisal.records.find(r=>r.id==='bingo_kannabe')).toMatchObject({parent:'bingo',basis:'model',appraised_kokudaka:18610});
    expect(terrain.records.find(r=>r.id==='bingo_kannabe')).toMatchObject({basis:'model',value:'plain'});
  });
});
