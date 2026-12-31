// #450: compare local footholds while retaining uncertainty at province scale.
// cd ui && node scripts/run-ts.mjs scripts/measure-iga-oki-seats.ts [--full] [--legacy]
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { worlds } from '../src/data/worlds.ts';
import { IncidentConfig, IncidentEngine, validateInvariants, RULE_VERSION, canonicalStateHash, type State } from '../src/engine/incident/index.ts';
import { runWithNaming } from '../src/engine/integration/runner.ts';
import { assignTargets } from '../src/engine/integration/trace.ts';
import { checkReferenceFacts } from '../src/engine/integration/referenceFacts.ts';
import { observe } from '../src/spine/observe.ts';
import { score } from '../src/spine/score.ts';
import { controlReversalDiagnostics } from '../src/spine/controlReversals.ts';
const baseRevision='1fd5c01234dde436889a128ab8b3c8cb30c998c0';
const base=JSON.parse(execFileSync('git',['show',baseRevision+':data/national/world_1560.json'],{encoding:'utf8'})) as State;
const def=worlds().national_1560;
const seats=[
 {parent:'iga',region:'iga_momochi',faction:'momochi-iga',name:'喰代百地'},
 {parent:'oki',region:'oki_kounoo',faction:'oki-kounoo',name:'隠岐（国府尾）'}
] as const;
const variants=['baseline','iga','oki','both'] as const;
type Variant=typeof variants[number];
const resources=['population','kokudaka','garrison','mobilizable_troops','supply_stock','appraised_kokudaka'] as const;
function input(name:Variant){
 const w=structuredClone(base);
 for(const {parent,region,faction,name:label} of seats){
  if(name!==parent&&name!=='both') continue;
  if(w.regions[region]||w.factions[faction])throw Error('duplicate');
  const p=w.regions[parent]; const r={...structuredClone(p),controller:faction,neighbors:[parent]}; delete r.provisional; delete r.crossings;
  for(const k of resources){const n=p[k];if(n==null)continue;const s=Math.floor(n/10);r[k]=s;p[k]=n-s;}
  p.neighbors.push(region);w.regions[region]=r;
  w.factions[faction]={exists:true,status:'active',head:null,heir_status:'unknown',heirs:[],treasury_supply:0,maintainable_troops:0,exhaustion:0,name:label,home_region:region,stub:{replace_with:faction,schedule:[]}};
 }
 validateInvariants(w);return w;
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
function run(w:State,c:number,amplitude:number,worldSeed:number){
 const r=runWithNaming(w,{amplitude,worldSeed,config:new IncidentConfig({PROVISIONAL_VACANCY_CLOSED:c}),registry:def.registry,captureEveryMonth:true});
 if(r.abortedOnInvariantViolation||r.invariantViolations.length)throw Error(JSON.stringify(r.invariantViolations));
 const facts=checkReferenceFacts(r.chronicle,def.reference,m=>r.timeline.getStateAtMonth(m));
 const o=observe(r,assignTargets(r,def.traceTargets),facts,def.traceTargets),s=score(o),v=controlReversalDiagnostics(o,Object.keys(w.regions),s.rows.flatMap(row=>row.signals));
 return {r,metrics:{summary:s.summary,passed:s.rows.filter(x=>x.status==='合格（発生）').map(x=>x.id),reversals:v.returns,short:v.shortReturns,events:r.chronicle.length}};
}
export function main(args:string[]){
 if(args.includes('--legacy')){for(const name of variants){const e=new IncidentEngine(input(name),{amplitude:0,worldSeed:0,config:legacy});e.run();console.log(JSON.stringify({name,signature:[h(e.chronicle),h(e.decisionLog),canonicalStateHash(e.state).slice(0,16)].join(':'),events:e.chronicle.length}));}return;}
 const conditions=args.includes('--full')?[[1,0,0],[0,0,0],[1,20,0],[1,20,7],[1,20,19]]:[[1,0,0]];
 for(const [c,amplitude,seed] of conditions){
 const before=run(input('baseline'),c,amplitude,seed);
 for(const name of variants){
 const result=name==='baseline'?before:run(input(name),c,amplitude,seed),a=before.r,b=result.r;
 const diff:Record<string,number>={};let alive=0,head=0;const local:Record<string,Record<string,number>>={};
 for(let m=a.first;m<=a.last;m++){
 for(const k of Object.keys(base.regions))if(a.seriesStates[m].regions[k].controller!==b.seriesStates[m].regions[k].controller)diff[k]=(diff[k]??0)+1;
 for(const k of Object.keys(base.persons))if(a.seriesStates[m].persons[k].alive!==b.seriesStates[m].persons[k].alive)alive++;
 for(const k of Object.keys(base.factions))if(a.seriesStates[m].factions[k].head!==b.seriesStates[m].factions[k].head)head++;
 for(const {region} of seats){if(!b.seriesStates[m].regions[region])continue;const counts=local[region]??(local[region]={});const key=b.seriesStates[m].regions[region].controller??'none';counts[key]=(counts[key]??0)+1;}
 }
 console.log(JSON.stringify({baseRevision,version:RULE_VERSION,c,amplitude,seed,name,...result.metrics,diff,regionalMonthDiff:Object.values(diff).reduce((a,b)=>a+b,0),alive,head,local}));
 }
 }
}
