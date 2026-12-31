// #430: evaluate a local Oshi seat without assigning all Musashi to Narita.
// cd ui && node scripts/run-ts.mjs scripts/measure-narita-seat.ts [--full] [--open] [--legacy] [--initial] [--shares]
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { worlds } from '../src/data/worlds.ts';
import { IncidentConfig, IncidentEngine, validateInvariants, RULE_VERSION, canonicalStateHash, monthIndex, type State } from '../src/engine/incident/index.ts';
import { runWithNaming } from '../src/engine/integration/runner.ts';
import { assignTargets } from '../src/engine/integration/trace.ts';
import { checkReferenceFacts } from '../src/engine/integration/referenceFacts.ts';
import { observe } from '../src/spine/observe.ts';
import { score } from '../src/spine/score.ts';
import { controlReversalDiagnostics } from '../src/spine/controlReversals.ts';
const baseRevision='54342077fb1d76f1a7557c2637c27dc9bdf48ced';
const base=JSON.parse(execFileSync('git',['show',baseRevision+':data/national/world_1560.json'],{encoding:'utf8'})) as State;
const def=worlds().national_1560;
const id='musashi_oshi';
const names=['baseline','seat-stub','seat-normal','no-edge-normal','direct-alliance-normal'] as const;
type Variant=typeof names[number];
const resources=['population','kokudaka','garrison','mobilizable_troops','supply_stock','appraised_kokudaka'] as const;
function input(name:Variant,sharePercent=10){
 const w=structuredClone(base);
 if(name==='baseline') return w;
 const p=w.regions.musashi;
 const r={...structuredClone(p), controller:'narita', neighbors:name==='no-edge-normal'?[]:['musashi']};
 delete r.provisional;
 for(const k of resources){const n=p[k];if(n==null)throw Error(k+' missing');const s=Math.floor(n*sharePercent/100);r[k]=s;p[k]=n-s;}
 if(name!=='no-edge-normal')p.neighbors.push(id);
 w.regions[id]=r;
 w.factions.narita.home_region=id;
 if(name==='direct-alliance-normal')w.relations.push({between:['narita','ota-iwatsuki'],kind:'alliance'}); // counterfactual, not asserted history
 if(name!=='seat-stub')delete w.factions.narita.stub;
 validateInvariants(w);
 return w;
}
const legacy=new IncidentConfig({
 ALLIANCE_MUTUAL_MOTIVE:0,ALLIANCE_REFUSAL_MEMORY:0,ALLIANCE_THIRD_PARTY_DISSOLUTION:0,
 INFILTRATION_THRESHOLD:120,REAR_LEVY_ENABLED:0,DEFENSE_RELIEF_ENABLED:0,SEAT_RESIST_ENABLED:0,
 INTRIGUE_PERSON_GATE:0,LOYALTY_DEFEAT_BYSTANDER_RELIEF_PERCENT:0,INFILTRATION_WAR_BONUS:0,INFILTRATION_RESIST_MEMORY:0,
 INFILTRATION_CONTROL_COOLDOWN_MONTHS:0,HOSTILE_SOFTEN_MONTHS:0,MUTUAL_PEACE:0,LANDLESS_DISPERSAL_MONTHS:0,PREPARED_RELIEF_ENABLED:0,
 UNMOTIVATED_INVASION_PENALTY:0,PASSAGE_REQUEST:0,DEFENDER_SINGLE_REGION_ENABLED:0,
 SIEGE_MONTHS:0,SIEGE_GARRISON_RATIO:0,NON_COMBATANT_WIFE_ENABLED:0,LORD_COMMAND_CAP_PERCENT:0,SIEGE_SUPPLY_ENABLED:0,PEACE_HOLDS:0
});
const h=(x:unknown)=>createHash('sha256').update(JSON.stringify(x)).digest('hex').slice(0,16);
function run(w:State,c:number,amplitude:number,worldSeed:number) {
 const r=runWithNaming(w,{amplitude,worldSeed,config:new IncidentConfig({PROVISIONAL_VACANCY_CLOSED:c}),registry:def.registry,captureEveryMonth:true});
 if(r.abortedOnInvariantViolation||r.invariantViolations.length)throw Error(JSON.stringify(r.invariantViolations));
 const facts=checkReferenceFacts(r.chronicle,def.reference,m=>r.timeline.getStateAtMonth(m));
 const o=observe(r,assignTargets(r,def.traceTargets),facts,def.traceTargets),s=score(o),v=controlReversalDiagnostics(o,Object.keys(w.regions),s.rows.flatMap(row=>row.signals));
 return {r,metrics:{summary:s.summary,passed:s.rows.filter(x=>x.status==='合格（発生）').map(x=>x.id),reversals:v.returns,short:v.shortReturns,events:r.chronicle.length,hash:canonicalStateHash(r.state),
  naritaFinal:{exists:r.state.factions.narita.exists,head:r.state.factions.narita.head,held:Object.keys(r.state.regions).filter(k=>r.state.regions[k].controller==='narita')},
  naritaEvents:r.chronicle.filter(x=>Object.values(x.roles).includes('narita')||x.region_id===id).map(x=>({m:x.month_index,k:x.kind,r:x.region_id,roles:x.roles})).slice(0,20)}};
}
export function main(args:string[]){
 if(args.includes('--shares')){
  for(const sharePercent of [5,10,20,30,40,50]){const w=input('seat-normal',sharePercent),e=new IncidentEngine(w,{amplitude:0,worldSeed:0});const evaluations:unknown[]=[];e.ctx.invasionDecisionProbe=x=>{if(x.target===id&&x.attacker==='ota-iwatsuki')evaluations.push(x);};e.stepMonth(monthIndex(1560,5));console.log(JSON.stringify({sharePercent,evaluations,decisions:e.decisionLog[0]?.factions.filter(x=>['ota-iwatsuki','narita'].includes(x.faction)),maintainable:e.state.factions.narita.maintainable_troops}));}return;
 }
 if(args.includes('--initial')){
  for(const name of names){const w=input(name),e=new IncidentEngine(w,{amplitude:0,worldSeed:0});const evaluations:unknown[]=[];e.ctx.invasionDecisionProbe=x=>{if(x.attacker==='ota-iwatsuki'||x.attacker==='narita')evaluations.push(x);};e.stepMonth(monthIndex(1560,5));console.log(JSON.stringify({name,evaluations,decisions:e.decisionLog[0]?.factions.filter(x=>['ota-iwatsuki','narita'].includes(x.faction)),narita:e.state.factions.narita}));}return;
 }
 if(args.includes('--legacy')){
  for(const name of names){const w=input(name),e=new IncidentEngine(w,{amplitude:0,worldSeed:0,config:legacy});e.run();console.log(JSON.stringify({name,signature:[h(e.chronicle),h(e.decisionLog),canonicalStateHash(e.state).slice(0,16)].join(':'),events:e.chronicle.length}));}return;
 }
 const c=args.includes('--open')?0:1;const conditions=args.includes('--full')?[[0,0],[20,0],[20,7],[20,19]]:[[0,0]];
 for(const [amplitude,seed] of conditions){
  const before=run(input('baseline'),c,amplitude,seed);
  for(const name of names){
   const result=name==='baseline'?before:run(input(name),c,amplitude,seed);const a=before.r,b=result.r;
   const diff:Record<string,number>={};let alive=0,head=0;const control:Record<string,number>={};
   for(let m=a.first;m<=a.last;m++){
    for(const k of Object.keys(base.regions))if(a.seriesStates[m].regions[k].controller!==b.seriesStates[m].regions[k].controller)diff[k]=(diff[k]??0)+1;
    for(const k of Object.keys(base.persons))if(a.seriesStates[m].persons[k].alive!==b.seriesStates[m].persons[k].alive)alive++;
    for(const k of Object.keys(base.factions))if(a.seriesStates[m].factions[k].head!==b.seriesStates[m].factions[k].head)head++;
    const v=b.seriesStates[m].regions[id]?.controller??'none';control[v]=(control[v]??0)+1;
   }
   const reasons:Record<string,number>={};for(const m of b.decisionLog)for(const f of m.factions)if(f.faction==='narita'){const k=f.reason??'unreported';reasons[k]=(reasons[k]??0)+1;}
   console.log(JSON.stringify({baseRevision,version:RULE_VERSION,c,amplitude,seed,name,...result.metrics,diff,regionalMonthDiff:Object.values(diff).reduce((a,b)=>a+b,0),alive,head,control,reasons}));
  }
 }
}
