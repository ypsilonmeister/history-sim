import {describe, expect, it} from 'vitest';
import world from '@data/national/world_1560.json';
import appraisal from '@data/national/sources/appraisal.json';
import terrain from '@data/national/sources/terrain.json';
import appendixT from '@data/national/sources/tanba.json';
import appendixM from '@data/national/sources/mori.json';

const regions = world.regions as Record<string, {
  controller: string|null; provisional?: boolean; neighbors: string[]; terrain: string;
  population: number; kokudaka: number; garrison: number; mobilizable_troops: number;
  supply_stock: number; appraised_kokudaka?: number;
}>;
const cases = [
  ['tamba_kuroi', 'tamba', 'akai', 263887],
  ['harima_tatsuno', 'harima', 'akamatsu-tatsuno', 358534],
  ['bizen_tenjinyama', 'bizen', 'uragami', 203388],
  ['bitchu_tsurukubi', 'bitchu', 'mimura', 176929],
  ['hoki_kawaoka', 'hoki', 'amago', 100947],
] as const;

describe('1560年5月の西方五局地', () => {
  it.each(cases)('%s：親国の資源を保存し、支配と1本の辺を局地に限定する', (id, parent, faction, appraisalBefore) => {
    const [p, local] = [regions[parent], regions[id]];
    expect(p).toMatchObject({controller:null, provisional:true});
    expect(local).toMatchObject({controller:faction, neighbors:[parent]});
    expect(Object.keys(regions).filter(key => regions[key].neighbors.includes(id))).toEqual([parent]);
    const old = {population:10000,kokudaka:3000,garrison:500,mobilizable_troops:200,supply_stock:200,appraised_kokudaka:appraisalBefore};
    for (const key of Object.keys(old) as (keyof typeof old)[]) {
      expect(local[key]).toBe(Math.floor(old[key] / 10));
      expect(p[key]).toBe(old[key] - Math.floor(old[key] / 10));
    }
    expect(appraisal.records.find(r => r.id===id)).toMatchObject({
      parent, basis:'model', raw_kokudaka:appraisalBefore, appraised_kokudaka:local.appraised_kokudaka,
    });
    expect(appraisal.records.find(r => r.id===parent)).toMatchObject({
      whole_province_appraised_kokudaka:appraisalBefore, appraised_kokudaka:p.appraised_kokudaka,
    });
    // 山城の立地点と平地モデルを混同しない。親から引き継いだ挙動を確認。
    expect(terrain.records.find(r => r.id===id)).toMatchObject({value:p.terrain, basis:'model'});
    expect(local.terrain).toBe(p.terrain);
  });
  it('5拠点の出典は解決でき、5人物は既存ID・既存調整値を再利用する', () => {
    const people: string[] = [];
    for(const ledger of [appendixT, appendixM]){
      const sources = new Set(ledger.sources.map(r => r.id));
      for(const seat of ledger.local_seats_20261231.sites){
        expect(regions[seat.region].controller).toBe(seat.controller);
        for(const sid of seat.source_ids) expect(sources.has(sid), sid).toBe(true);
        people.push(...seat.persons);
        if (seat.head) {
          const faction = world.factions[seat.controller as keyof typeof world.factions];
          expect(faction).toMatchObject({head:seat.head, home_region:seat.region, heirs:[], heir_status:'unknown'});
          if (!("house" in faction)) throw new Error("House missing for " + seat.controller);
          expect(world.lineage.houses).toHaveProperty(faction.house);
          expect(world.relations.some(r => r.between.includes(seat.controller))).toBe(false);
        }
        for (const pid of seat.persons) {
          const person = world.persons[pid as keyof typeof world.persons];
          const row = appendixT.records.find(r => r.kind==='person' && r.id===pid);
          const stats = row?.stats_proposal ?? appendixM.records.find(r => r.kind==='stats' && r.id===pid)?.stats;
          expect(stats).toBeDefined();
          expect(person).toMatchObject({alive:true, faction:seat.controller, role:pid===seat.head ? 'head':'lord', stats});
          expect(person).not.toHaveProperty('birth_month');
        }
      }
    }
    expect(people.sort()).toEqual(['akai-naomasa','akamatsu-masahide','mimura-iechika','ukita-naoie','uragami-munekage']);
    expect(world.factions).not.toHaveProperty('ukita');
    expect(world.persons['ukita-naoie']).not.toHaveProperty('home_region');
    expect(world.factions.amago.seat_region).toBe('izumo');
    const kawaoka=appendixM.local_seats_20261231.sites.find(r=>r.region==='hoki_kawaoka');
    expect(kawaoka).toMatchObject({castle:null,head:null,persons:[],basis:'inference'});
    expect(world.persons).not.toHaveProperty('kawaoka-hisasada');
  });
});
