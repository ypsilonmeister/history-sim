import { describe, expect, it } from 'vitest';
import rawWorld from '@data/national/world_1560.json';
import ledger from '@data/national/sources/background12.json';
import appraisal from '@data/national/sources/appraisal.json';
import terrain from '@data/national/sources/terrain.json';
import oldIse from '@data/national/sources/ise.json';
import abdication from '@data/national/sources/abdication.json';
import { validateInvariants, type State } from '../engine/incident/index.ts';

const w = rawWorld as unknown as State;
const parents = ['izumi','kii','tajima','mimasaka','iki','tsushima','izu','ise_north','iga','sado','oki','tango'];
const budget = { population:1000, kokudaka:300, garrison:50, mobilizable_troops:20, supply_stock:20 };
const split = {
  izumi:['izumi_kishiwada','miyoshi'], kii:['kii_kameyama','yukawa-hidaka'],
  tajima:['tajima_konosumiyama','yamana-tajima'], mimasaka:['mimasaka_takada','miura-mimasaka'],
  iki:['iki_tateishi','tateishi-iki'], tsushima:['tsushima_kaneishi','so-tsushima'], ise_north:['ise_north_kanbe','kanbe-ise'],
  sado:['sado_hamochi','honma-hamochi'], tango:['tango_fuchu','isshiki-tango'],
  iga:['iga_momochi','momochi-iga'], oki:['oki_kounoo','oki-kounoo'],
} as Record<string,[string,string]>;
const appraised = {izumi:141513,kii:243550,tajima:114235,mimasaka:186018,izu:69832,iga:100000,sado:17030,oki:10980,tango:110784} as Record<string,number>;
const heads = {
  'yukawa-hidaka':'yukawa-naomitsu','yamana-tajima':'yamana-suketoyo',
  'miura-mimasaka':'miura-sadakatsu','so-tsushima':'so-yoshishige',
};
const unknownHeads = ['honma-hamochi','isshiki-tango','kanbe-ise','tateishi-iki','momochi-iga','oki-kounoo'];

describe('旧背景12面：1560年5月の実効帰属と数値の根拠', () => {
  it('当主の欠測を含めて既存の世界不変条件を満たす', () => {
    expect(() => validateInvariants(structuredClone(w))).not.toThrow();
    for (const fid of unknownHeads) {
      expect(w.factions[fid]).toMatchObject({ exists:true, status:'active', head:null, heirs:[], heir_status:'unknown' });
      expect(w.factions[fid]).not.toHaveProperty('stub');
      expect(Object.values(w.persons).filter(p=>p.faction===fid)).toHaveLength(0);
    }
    for (const [fid,pid] of Object.entries(heads)) {
      const f=w.factions[fid];
      expect(f).toMatchObject({head:pid,heir_status:'unknown',heirs:[]});
      expect(w.persons[pid]).toMatchObject({faction:fid,role:'head',alive:true,stats:{ambition:50,leadership:50,valor:50,intellect:50,politics:50,loyalty:70}});
      expect(w.persons[pid]).not.toHaveProperty('birth_month');
      expect(abdication.houses[f.house as keyof typeof abdication.houses].verdict).toBe('insufficient');
    }
    const headIds = Object.values(heads);
    expect(w.lineage?.memberships?.filter(m=>headIds.includes(m.person)).map(m=>[m.person,m.house,m.kind]).sort()).toEqual([
      ['so-yoshishige','so-tsushima-house','birth'],['yamana-suketoyo','yamana-tajima-house','birth'],
    ]);
  });
  it.each(parents)('%s：親と局地で予算を保存し、資料にない全域支配を作らない', p => {
    const parent=w.regions[p]; const pair=split[p];
    const local=pair ? w.regions[pair[0]] : undefined;
    expect(parent.controller).toBe(p==='izu'?'hojo':null);
    if(p!=='izu')expect(parent.provisional).toBe(true);
    if(local){
      expect(local.controller).toBe(pair[1]); expect(local.neighbors).toEqual([p]);
      expect(Object.keys(w.regions).filter(key=>w.regions[key].neighbors.includes(pair[0]))).toEqual([p]);
    }
    for(const key of Object.keys(budget) as (keyof typeof budget)[]){
      expect(parent[key] + (local?.[key] ?? 0)).toBe(budget[key]);
      if(local)expect(local[key]).toBe(Math.floor(budget[key]/10));
    }
    for(const id of [p,...(pair ? [pair[0]] : [])]){
      expect(terrain.records.find(r=>r.kind==='terrain' && r.id===id)).toMatchObject({value:w.regions[id].terrain,basis:'model'});
      expect(ledger.records.filter(r=>r.kind==='region' && r.id===id)).toHaveLength(1);
      if (id === 'izu') {
        expect(w.regions[id].crossings).toEqual({ sagami: 'pass' });
        expect(terrain.records.find(r => r.kind === 'crossing' && r.id === 'izu~sagami')).toMatchObject({
          value: 'pass', evidence_type: 'official_secondary', verdict: 'adopted',
        });
      } else {
        expect(w.regions[id]).not.toHaveProperty('crossings');
      }
    }
    if(p in appraised){
      expect((parent.appraised_kokudaka ?? 0)+(local?.appraised_kokudaka ?? 0)).toBe(appraised[p]);
      if (local) expect(local.appraised_kokudaka).toBe(Math.floor(appraised[p]/10));
      expect(appraisal.records.find(r=>r.id===p)).toMatchObject({raw_kokudaka:appraised[p],appraised_kokudaka:parent.appraised_kokudaka});
    }else{
      expect(parent).not.toHaveProperty('appraised_kokudaka');
      if(local)expect(local).not.toHaveProperty('appraised_kokudaka');
    }
  });
  it('壱岐・対馬・佐渡・隠岐に作戦用の海路を生やさず、参考石高欠測は5地域に限定', () => {
    for(const p of ['iki','tsushima','sado','oki']){
      expect(w.regions[p].neighbors).toEqual(split[p]?[split[p][0]]:[]);
    }
    expect(Object.keys(appraisal.meta.unallocated_or_unlisted).sort()).toEqual(['iki','iki_tateishi','ise_north','ise_north_kanbe','tsushima','tsushima_kaneishi']);
  });
  it('神戸城は既存の考証を再利用し、友盛・十河一存の所属を変更しない', () => {
    const cross=oldIse.background12_20261231;
    expect(oldIse.castles.find(r=>r.id===cross.castle_record)).toMatchObject({claim_id:cross.castle_claim, controller_candidate:cross.faction});
    expect(w.persons[cross.person_record].faction).toBe('kitabatake');
    expect(w.regions[cross.region].controller).toBe(cross.faction);
    expect(Object.values(rawWorld.persons).filter(p=>p.name==='神戸友盛')).toHaveLength(1);
    expect(w.persons['sogo-kazumasa'].faction).toBe('miyoshi');
    expect(w.regions.sanuki_sogo.controller).toBe('miyoshi');
    expect(w.regions.izumi_kishiwada.controller).toBe('miyoshi');
  });
  it('12組すべての出典を公開資料まで引け、家・人物・地域のレコードを識別できる', () => {
    expect(ledger.provinces.map(row=>row.parent).sort()).toEqual([...parents].sort());
    const ids=new Set(ledger.sources.map(s=>s.id));
    const claims=new Set(ledger.records.map(r=>r.claim_id));
    expect(ids.size).toBe(ledger.sources.length); expect(claims.size).toBe(ledger.records.length);
    for(const r of ledger.records) {
      expect(r.source_ids.length,r.id).toBeGreaterThan(0);
      for(const id of r.source_ids)expect(ids.has(id),r.id).toBe(true);
    }
    for(const row of [...Object.values(heads), ...Object.keys(heads), ...unknownHeads]) {
      expect(ledger.records.some(r=>r.id===row),row).toBe(true);
    }
  });
});
