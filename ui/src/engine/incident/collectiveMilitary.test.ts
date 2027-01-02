import {describe,it,expect} from 'vitest';
import {localCommandWorld} from '../../data/worlds/localAutonomy.tsx';
import {AutonomousCollectiveDriver,transformAutonomy} from './localAutonomy.ts';
import {anonymizedWorld,timeShiftedWorld} from '../integration/transforms.ts';
import {monthIndex} from './index.ts';
import {freeCommanders} from './state.ts';
import {invasionDecisionMaker} from './state.ts';
const start=monthIndex(1560,5),world=()=>structuredClone(localCommandWorld().world);
const launches=(d:AutonomousCollectiveDriver)=>d.core.chronicle.filter(e=>e.kind==='invasion_launched'&&e.outcome.collective_order);
const steps=(d:AutonomousCollectiveDriver,n:number,from=0)=>{for(let t=from;t<n;t++)d.stepMonth(start+t);return d;};
describe('independent local military authorization in the monthly engine',()=>{
 it('real launch, battle, withdrawal, fixed local pool and no invented head',()=>{
   const d=steps(AutonomousCollectiveDriver.start(world()),8),s=d.core.state,m=s.collective_military!,p=m.policy;
   expect(m.orders.map(o=>o.stage)).toEqual(['used']);
   const [e]=launches(d);expect(launches(d)).toHaveLength(1);
   expect(e.outcome).toMatchObject({troops:112,supply:16,collective_order:m.orders[0].id});
   expect(e.state_diffs.filter(x=>x.path.endsWith('.mobilizable_troops')||x.path.endsWith('.supply_stock')).every(x=>x.path.startsWith('regions.'+p.origin+'.'))).toBe(true);
   const b=d.core.chronicle.find(x=>x.kind==='battle'&&x.campaign_id===e.campaign_id)!;
   expect(b.roles.attacker_commander).toBe(p.commander);
   expect(d.core.chronicle.some(x=>x.kind==='retreat'&&x.campaign_id===e.campaign_id&&x.month_index===e.month_index)).toBe(true);
   expect(s.campaigns[e.campaign_id!].phase).toBe('retreated');
   expect(s.regions[p.target].controller).toBe(p.opponent);
   expect(s.factions[p.faction].head).toBeNull();
   expect(invasionDecisionMaker(s,p.faction)).toBeNull();
   expect(freeCommanders(s,p.faction)).not.toContain(p.commander);
 });
 it.each(['council-no','commander-no','unknown','relation-no','scale-zero','route-closed','withdraw','revision','death','target-changed'] as const)('holds or invalidates %s',kind=>{
   const s=world(),m=s.collective_military!,p=m.policy;
   if(kind==='council-no')p.council=false;
   if(kind==='commander-no')p.commanderAssent=false;
   if(kind==='unknown')p.council=null;
   if(kind==='relation-no')p.relationAssent=null;
   if(kind==='scale-zero')m.regionScale=0;
   if(kind==='route-closed'){s.regions[p.origin].neighbors=[];s.regions[p.target].neighbors=s.regions[p.target].neighbors.filter(x=>x!==p.origin);delete s.regions[p.origin].crossings;delete s.regions[p.target].crossings![p.origin];}
   const d=steps(AutonomousCollectiveDriver.start(s),5),now=d.core.state,policy=now.collective_military!.policy;
   if(kind==='withdraw')policy.council=false;
   if(kind==='revision')now.factions[policy.faction].collective_diplomacy!.revision='changed';
   if(kind==='death')now.persons[policy.commander].alive=false;
   if(kind==='target-changed')policy.opponent='oda';
   steps(d,7,5);expect(launches(d)).toHaveLength(0);
 });
 it('defense consent is independent from an offensive mandate',()=>{
   const s=world();s.collective_military!.policy.defenseAssent=false;
   const d=steps(AutonomousCollectiveDriver.start(s),12);
   expect(launches(d)).toHaveLength(1);
   expect(d.core.chronicle.filter(e=>e.kind==='battle'&&e.roles.defender_commander===s.collective_military!.policy.commander)).toHaveLength(0);
 });
 it('resumes after ratification and has equal anonymous time-shifted decisions',()=>{
   const s=world(),a=steps(AutonomousCollectiveDriver.start(s),5);
   const r=AutonomousCollectiveDriver.resume(JSON.parse(JSON.stringify(a.snapshot())));
   steps(a,7,5);steps(r,7,5);expect(r.snapshot()).toEqual(a.snapshot());
   const shifted=transformAutonomy(s,w=>{const x=anonymizedWorld(w);return {...x,world:timeShiftedWorld(x.world,100).world};});
   const b=AutonomousCollectiveDriver.start(shifted);
   for(let t=0;t<7;t++)b.stepMonth(start+t+1200);
   expect(launches(b).map(e=>[e.month_index-1200,e.outcome.troops,e.outcome.supply])).toEqual(launches(a).map(e=>[e.month_index,e.outcome.troops,e.outcome.supply]));
 });
 it('rejects duplicate, invalid cap and fabricated execution record after save',()=>{
   const d=steps(AutonomousCollectiveDriver.start(world()),5);
   const dup=d.snapshot();dup.core.state.collective_military!.orders.push(structuredClone(dup.core.state.collective_military!.orders[0]));
   expect(()=>AutonomousCollectiveDriver.resume(dup)).toThrow('invalid collective command ledger');
   const cap=d.snapshot();cap.core.state.collective_military!.orders[0].maxTroops=-1;
   expect(()=>AutonomousCollectiveDriver.resume(cap)).toThrow('invalid collective command ledger');
   const done=steps(d,7,5).snapshot();done.core.state.collective_military!.orders[0].launch='not-an-event';
   expect(()=>AutonomousCollectiveDriver.resume(done)).toThrow('invalid collective command ledger');
 });
});
