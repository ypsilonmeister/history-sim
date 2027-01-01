import { describe, expect, it } from 'vitest';
import { episodes, summarize, observePair } from '../../scripts/measure-alliance-purpose.ts';
import { worlds } from './worlds.ts';
import { IncidentConfig } from '../engine/incident/index.ts';

const world=worlds().national_1560.world;
const cfg=new IncidentConfig();
const obs=observePair(world,1,['matsudaira','takeda'],'alliance',cfg);
const frame=(m:number, enemies: [string[],string[]],conflicts:string[]=[])=>({...obs,month:m,enemies,conflicts});

describe('alliance purpose: observation rather than a rule',()=>{
  it('does not mutate source and excludes the pair from third parties',()=>{
    const before=JSON.stringify(world);
    const o=observePair(world,1,['matsudaira','takeda'],'alliance',cfg);
    expect(o.enemies.flat()).not.toContain('matsudaira');
    expect(o.enemies.flat()).not.toContain('takeda');
    expect(JSON.stringify(world)).toBe(before);
  });
  it('counts loss, return, incompatible third-party relationships, and separately restarted episodes',()=>{
    const frames=[[frame(1,[['c'],['c']])],[frame(2,[[],['c']],['takeda:d'])],[frame(3,[['c'],['c']])],[],[frame(5,[['c'],['c']])]];
    const results=episodes(frames,new Set([JSON.stringify([obs.pair,obs.kind])]),()=>null,[1,2,3,4,5]).map(summarize);
    expect(results).toHaveLength(2);
    expect(results[0]).toMatchObject({initial:true, start:1,end:4,lostCommon:2,lostSide:[2,null],returningSide:[3,null],newConflict:2});
    expect(results[1]).toMatchObject({initial:false,start:5,end:null,lostCommon:null,lostSide:[null,null],newConflict:null});
  });
  it('does not interpret absence at formation as a loss or right censoring as dissolution',()=>{
    const [e]=episodes([[frame(1,[[],[]])],[frame(2,[['c'],[]])] ],new Set(),()=>null,[1,2]).map(summarize);
    expect(e).toMatchObject({initial:false,end:null,lostCommon:null,lostSide:[null,null]});
  });
});
