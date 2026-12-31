/** Reproduce the #431 authority hash failure, restoring ONLY the removed stub.
 * cd ui && node scripts/run-ts.mjs scripts/measure-authority-stub-parity.ts
 */
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {isDeepStrictEqual} from 'node:util';
import {IncidentConfig, IncidentEngine, canonicalStateHash, monthIndex, type State} from '../src/engine/incident/index.ts';
import worldData from '@data/national/world_1560.json';
import owariData from '@data/owari/world_1552.json';
import okehazamaData from '@data/integration/okehazama_world.json';
const oldCommit='bf5c7d8a808a8d852b4d7a9b4a010d822b0a6fae';

const before=JSON.parse(execFileSync('git',['show',oldCommit+':data/national/world_1560.json'],{encoding:'utf8'})) as State;
const after=worldData as unknown as State;
const cfg=new IncidentConfig({
 ALLIANCE_MUTUAL_MOTIVE:0,ALLIANCE_REFUSAL_MEMORY:0,ALLIANCE_THIRD_PARTY_DISSOLUTION:0,
 INFILTRATION_THRESHOLD:120,REAR_LEVY_ENABLED:0,DEFENSE_RELIEF_ENABLED:0,SEAT_RESIST_ENABLED:0,
 INTRIGUE_PERSON_GATE:0,LOYALTY_DEFEAT_BYSTANDER_RELIEF_PERCENT:0,INFILTRATION_WAR_BONUS:0,INFILTRATION_RESIST_MEMORY:0,
 INFILTRATION_CONTROL_COOLDOWN_MONTHS:0,HOSTILE_SOFTEN_MONTHS:0,MUTUAL_PEACE:0,LANDLESS_DISPERSAL_MONTHS:0,PREPARED_RELIEF_ENABLED:0,
 UNMOTIVATED_INVASION_PENALTY:0,PASSAGE_REQUEST:0,DEFENDER_SINGLE_REGION_ENABLED:0,
 SIEGE_MONTHS:0,SIEGE_GARRISON_RATIO:0,NON_COMBATANT_WIFE_ENABLED:0,LORD_COMMAND_CAP_PERCENT:0,SIEGE_SUPPLY_ENABLED:0,PEACE_HOLDS:0
});
const h=(x:unknown)=>createHash('sha256').update(JSON.stringify(x)).digest('hex').slice(0,16);
const signature=(e:IncidentEngine)=>[h(e.chronicle),h(e.decisionLog),canonicalStateHash(e.state).slice(0,16)].join(':');
const index=(w:number|number[])=>typeof w==='number'?w:monthIndex(w[0],w[1]);
function run(w:State){
 const e=new IncidentEngine(w,{amplitude:0,worldSeed:0,config:cfg});
 const series=[];for(let m=index(w.period.start);m<=index(w.period.end);m++){
 e.stepMonth(m);
 series.push({month:m,regions:Object.fromEntries(Object.entries(e.state.regions).map(([id,r])=>[id,r.controller])),heads:Object.fromEntries(Object.entries(e.state.factions).map(([id,f])=>[id,f.head])),alive:Object.fromEntries(Object.entries(e.state.persons).map(([id,p])=>[id,p.alive]))});
 }
 return {e,series};
}
const event=(e:IncidentEngine,i:number)=>{const v=e.chronicle[i];return v?{month:v.month_index,id:v.incident_id,kind:v.kind,roles:v.roles,region:v.region_id,outcome:v.outcome}:null;};
function mainResult(){
 const inverse=structuredClone(after);inverse.factions['nagano-minowa'].stub=structuredClone(before.factions['nagano-minowa'].stub!);
 const inputOnlyStub=isDeepStrictEqual(inverse,before);
 const a=run(before), b=run(after), z=run(inverse);
 const newSig=signature(b.e), oldSig=signature(a.e), restoredSig=signature(z.e);
 const firstEvent=a.e.chronicle.findIndex((v,i)=>!isDeepStrictEqual(v,b.e.chronicle[i]));
 const firstDecision=a.e.decisionLog.findIndex((v,i)=>!isDeepStrictEqual(v,b.e.decisionLog[i]));
 const rd:Record<string,number>={},hd:Record<string,number>={},ad:Record<string,number>={};
 for(let i=0;i<a.series.length;i++)for(const [field,delta] of [['regions',rd],['heads',hd],['alive',ad]] as const)for(const [id,x] of Object.entries(a.series[i][field]))if(x!==b.series[i][field][id])delta[id]=(delta[id]??0)+1;
 return {inputOnlyStub,oldSig,newSig,restoredSig,restoredFull:isDeepStrictEqual([a.e.chronicle,a.e.decisionLog,a.e.state],[z.e.chronicle,z.e.decisionLog,z.e.state]),oldEventCount:a.e.chronicle.length,newEventCount:b.e.chronicle.length,firstEvent,oldEvent:event(a.e,firstEvent),newEvent:event(b.e,firstEvent),firstDecision,oldDecision:a.e.decisionLog[firstDecision]?.factions.find(x=>x.faction==='nagano-minowa'),newDecision:b.e.decisionLog[firstDecision]?.factions.find(x=>x.faction==='nagano-minowa'),rd,hd,ad,others:Object.fromEntries([['owari_1552',owariData],['okehazama',okehazamaData]].map(([id,w])=>{const e=new IncidentEngine(w as unknown as State,{amplitude:0,worldSeed:0,config:cfg});e.run();return [id,signature(e)];}))};
}
export function main(){console.log(JSON.stringify(mainResult(),null,2));}
