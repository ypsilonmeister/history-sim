import { describe,expect,it } from 'vitest';
import { nationalWorld } from '../../data/worlds/national.ts';
import { INSTITUTIONAL_INPUT } from '../../data/worlds/institutional.tsx';
import { LOCAL_INPUT,localAutonomyWorld } from '../../data/worlds/localAutonomy.tsx';
import { AutonomousCollectiveDriver,projectAutonomy,transformAutonomy } from './localAutonomy.ts';
import { anonymizedWorld,timeShiftedWorld } from '../integration/transforms.ts';
import { monthIndex } from './index.ts';
import { runWithNaming } from '../integration/runner.ts';
const start=monthIndex(1560,5),base=()=>nationalWorld().world;
function input(){const i=structuredClone(INSTITUTIONAL_INPUT);i.defense!.share=30;return i;}
const project=(l=structuredClone(LOCAL_INPUT),i=input())=>projectAutonomy(base(),i,l);
const run=(l=structuredClone(LOCAL_INPUT),i=input(),n=8)=>{
 const d=AutonomousCollectiveDriver.start(project(l,i));for(let m=start;m<start+n;m++)d.stepMonth(m);return d;
};
const aid=(d:AutonomousCollectiveDriver)=>d.core.chronicle.filter(e=>e.kind==='collective_local_aid');
describe('independent local collectives in actual national monthly engine',()=>{
 it('preserves all parent resources, does not create a historical head or whole-country lord, and rejects overlap',()=>{
  const w=project(),ids=['kaga',input().defense!.seat,...LOCAL_INPUT.units.map(x=>x.seat)];
  for(const k of ['population','kokudaka','garrison','mobilizable_troops','supply_stock','appraised_kokudaka'] as const)
    expect(ids.reduce((n,id)=>n+w.regions[id][k]!,0)).toBe(base().regions.kaga[k]);
  expect(w.regions.kaga.controller).toBeNull();expect(w.persons).toEqual(base().persons);
  for(const u of LOCAL_INPUT.units){expect(w.factions[u.id].head).toBeNull();expect(w.regions[u.seat].controller).toBe(u.id);}
  expect(w.relations).toEqual(base().relations);
  const bad=structuredClone(LOCAL_INPUT);bad.units[1].share=70;expect(()=>project(bad)).toThrow('parent partition exceeded');
  const dup=structuredClone(LOCAL_INPUT);dup.units[1].seat=dup.units[0].seat;expect(()=>project(dup)).toThrow('invalid local unit');
 });
 it('offers then agrees then actually transfers stock; neighboring refusal remains independent',()=>{
  const d=run(),c=d.core.state.local_autonomy!,e=aid(d);
  expect(e).toHaveLength(1);
  expect(c.units[0].aid[0].history.map(h=>h.stage)).toEqual(['proposed','agreed','fulfilled']);
  expect(c.units[1].aid[0].stage).toBe('refused');
  const n=Number(e[0].outcome.amount);expect(n).toBeGreaterThan(0);expect(n).toBeLessThanOrEqual(c.units[0].aid[0].offered);expect(e[0].outcome.offered).toBe(c.units[0].aid[0].offered);
  expect(e[0].state_diffs).toHaveLength(2);
  expect(e[0].state_diffs.map(x=>Number(x.after)-Number(x.before))).toEqual([-n,n]);
  expect(c.units[0].activity).toBe(true);expect(c.units[1].activity).toBe(false);
  expect(d.core.state.relations.some(r=>r.kind==='alliance'&&LOCAL_INPUT.units.some(u=>r.between.includes(u.id)))).toBe(false);
 });
 it.each(['unknown','refused','closed','withdrawn','changed-representative'] as const)('does not transfer with %s',condition=>{
  const l=structuredClone(LOCAL_INPUT);
  if(condition==='unknown')l.units[0].aid=null;
  if(condition==='refused')l.receiveAid=false;
  if(condition==='closed')l.units[0].route=false;
  const d=AutonomousCollectiveDriver.start(project(l));
  for(let m=start;m<start+8;m++){
   if(m===start+2&&condition==='withdrawn')d.core.state.local_autonomy!.input.units[0].aid=false;
   if(m===start+2&&condition==='changed-representative')d.core.state.factions[l.units[0].id].collective_diplomacy!.revision='new';
   d.stepMonth(m);
  }
  // Representation change must invalidate the old scoped transfer; a new grant
  // can only proceed with a NEW proposal and two later stages, never reuse it.
  if(condition==='changed-representative'){
   expect(d.core.state.local_autonomy!.units[0].aid[0].stage).toBe('ended');
   expect(aid(d).every(e=>Number(e.outcome.proposed)>=start+2)).toBe(true);
  }else expect(aid(d)).toHaveLength(0);
  if(condition==='closed')expect(d.core.state.local_autonomy!.units[0].activity).toBe(true);
 });
 it('rejects a duplicated local roster or tampered grant amount on resume',()=>{
   const d=run(),s=d.snapshot();s.core.state.local_autonomy!.units[0].aid[0].amount=s.core.state.local_autonomy!.units[0].aid[0].offered+1;
   expect(()=>AutonomousCollectiveDriver.resume(s)).toThrow('invalid autonomous ledger');
   const clone=d.snapshot();clone.core.state.local_autonomy!.input.units[1].seat=clone.core.state.local_autonomy!.input.units[0].seat;
   expect(()=>AutonomousCollectiveDriver.resume(clone)).toThrow('invalid autonomous ledger');
 });
 it('central diplomatic refusal does not prevent a local party from conducting its own civil petition',()=>{
  const i=input();i.negotiate=false;const d=run(structuredClone(LOCAL_INPUT),i);
  expect(d.core.state.institutional_case!.activity).toBe(false);
  expect(d.core.state.local_autonomy!.units.map(u=>u.activity)).toEqual([true,false]);
 });
 it('an unobserved new activity does not start merely from a fulfilled permission',()=>{
   const d=run(structuredClone(LOCAL_INPUT),input(),3),u=d.core.state.local_autonomy!.units[0];
   expect(u.rights).toBe('permitted');expect(u.activity).toBe(false);
   d.core.state.local_autonomy!.input.units[0].localPerformance=null;d.stepMonth(start+3);
   expect(u.rights).toBe('permitted');expect(u.activity).toBe(false);
   d.core.state.local_autonomy!.input.units[0].localPerformance=true;d.stepMonth(start+4);
   expect(u.activity).toBe(true);
 });
 it('one local performance breach ends that compact but not the other one',()=>{
  const l=structuredClone(LOCAL_INPUT);l.units[1].localPerformance=true;
  const d=run(l,input(),4);expect(d.core.state.local_autonomy!.units.map(u=>u.activity)).toEqual([true,true]);
  d.core.state.local_autonomy!.input.units[0].localPerformance=false;
  d.stepMonth(start+4);
  expect(d.core.state.local_autonomy!.units.map(u=>u.rights)).toEqual(['restricted','permitted']);
 });
 it('two assenting independent pools do not double count when the roster order reverses',()=>{
   const l=structuredClone(LOCAL_INPUT);l.units[1].aid=true;l.units[1].localPerformance=true;
   const a=run(l),b=run({...l,units:[...l.units].reverse()});
   const receipt=(d:AutonomousCollectiveDriver)=>Object.fromEntries(aid(d).map(e=>[String(e.outcome.from),e.outcome.amount]));
   expect(receipt(a)).toEqual(receipt(b));expect(Object.keys(receipt(a))).toHaveLength(2);
   expect(a.core.state.regions[input().defense!.seat].supply_stock).toBe(b.core.state.regions[input().defense!.seat].supply_stock);
 });
 it('replays JSON and anonymous 100-year-shifted worlds with the same local outcomes',()=>{
  const w=project(),a=AutonomousCollectiveDriver.start(w),b=AutonomousCollectiveDriver.start(transformAutonomy(w,z=>{const x=anonymizedWorld(z);return {...x,world:timeShiftedWorld(x.world,100).world};}));
  for(let m=0;m<7;m++){
   a.stepMonth(start+m);b.stepMonth(start+m+1200);
   const view=(d:AutonomousCollectiveDriver)=>d.core.state.local_autonomy!.units.map(u=>[u.rights,u.activity,u.civil.map(e=>e.stage),u.aid.map(e=>[e.stage,e.amount])]);
   expect(view(b)).toEqual(view(a));
   if(m===2){const r=AutonomousCollectiveDriver.resume(JSON.parse(JSON.stringify(a.snapshot())));r.stepMonth(start+m+1);const t=AutonomousCollectiveDriver.resume(a.snapshot());t.stepMonth(start+m+1);expect(r.snapshot()).toEqual(t.snapshot());}
  }
 });
 it('viewer factory holds the local state through normal timeline and rewind',()=>{
  const d=localAutonomyWorld(),r=runWithNaming(d.world,{createDriver:d.createDriver,enableNaming:false,end:[1560,10]});
  expect(r.timeline.getStateAtMonth(start-1).local_autonomy?.units[0].aid).toEqual([]);
  expect(r.timeline.getStateAtMonth(start+3).local_autonomy?.units[0].aid[0].stage).toBe('fulfilled');
 });
});
