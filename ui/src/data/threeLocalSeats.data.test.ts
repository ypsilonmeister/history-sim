import {describe,it,expect} from 'vitest';
import world from '@data/national/world_1560.json';
import hokuriku from '@data/national/sources/hokuriku.json';
import kyushu from '@data/national/sources/kyushu.json';
import appraisal from '@data/national/sources/appraisal.json';
import coordinates from '@data/national/map_sites.json';
import {NATIONAL_GEO} from './geography.regions';
const w = world as any;
const seats = [
  ['hida_hagiwara','hida','miki', [35.8790651,137.2100031]],
  ['buzen_myokendake','buzen','otomo',[33.481652,131.322381]],
  ['chikugo_takao','chikugo','tajiri',[33.129882,130.444622]],
] as const;
describe('2026-12-31 3局地追加',()=>{
 it.each(seats)('%s: 親資源保存、局地だけの支配、抽象的な1辺と地図', (id,parent,faction,point)=>{
   expect(w.regions[parent]).toMatchObject({controller:null,provisional:true});
   expect(w.regions[id]).toMatchObject({controller:faction,neighbors:[parent]});
   expect(w.regions[parent].neighbors).toContain(id);
   const original = {population:10000,kokudaka:3000,garrison:500,mobilizable_troops:200,supply_stock:200,
      appraised_kokudaka:(appraisal.records as any[]).find(r=>r.id===parent).whole_province_appraised_kokudaka};
   for(const [field,total] of Object.entries(original)){
      expect(w.regions[id][field]).toEqual(Math.floor(total/10));
      expect(w.regions[parent][field]+w.regions[id][field]).toEqual(total);
   }
   expect((coordinates as any)[id]).toEqual(point);
   expect(NATIONAL_GEO.sites[id].geo).toEqual(point);
   expect(NATIONAL_GEO.shapes[id]).toBeDefined();
 });
 it('当主のみ：既存保留は維持し、田尻の大友配下と大友本拠を区別する',()=>{
   expect(w.factions.miki).toMatchObject({head:'miki-yoshiyori',home_region:'hida_hagiwara',heir_status:'unknown',heirs:[]});
   expect(w.factions.tajiri).toMatchObject({head:'tajiri-chikatane',home_region:'chikugo_takao',overlord:'otomo'});
   expect(w.relations).toContainEqual({between:['tajiri','otomo'],kind:'subordinate'});
   expect(w.factions.otomo.home_region).toBe('bungo_funai');
   expect(w.persons['miki-yoritsuna']).toBeUndefined();
   expect(NATIONAL_GEO.sites.hida_hagiwara).toMatchObject({kind:'area',name:'萩原周辺'});
   expect(NATIONAL_GEO.attribution?.some(a=>a.url==='https://doi.org/10.20676/00000456')).toBe(true);
   expect(w.persons['tahara-chikakata']).toBeUndefined();
   for (const id of ['miki-yoshiyori','tajiri-chikatane']){
      expect(w.persons[id]).toMatchObject({alive:true,role:'head'});
      expect(w.persons[id]).not.toHaveProperty('birth_month');
   }
   expect((hokuriku as any).local_seat_placement_20261231.sites[0].region).toBe('hida_hagiwara');
   expect((kyushu as any).local_seat_batch_20261231.sites.map((x:any)=>x.region)).toEqual(['buzen_myokendake','chikugo_takao']);
   expect((hokuriku.records as any[]).find(r=>r.id==='miki-yoshiyori'&&r.kind==='stats').stats).toEqual(w.persons['miki-yoshiyori'].stats);
   expect((kyushu.records as any[]).find(r=>r.id==='tajiri-chikatane'&&r.kind==='person').stats).toEqual(w.persons['tajiri-chikatane'].stats);
 });
});
