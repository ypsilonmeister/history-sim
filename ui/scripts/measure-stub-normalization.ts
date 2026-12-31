/** #430. Removing a stub in a cloned input is a diagnostic, not a claim that it can govern.
 * cd ui && node scripts/run-ts.mjs scripts/measure-stub-normalization.ts [--full]
 */
import { execFileSync } from 'node:child_process';
import { worlds } from '../src/data/worlds.ts';
import { IncidentConfig, validateInvariants, RULE_VERSION, canonicalStateHash, monthIndex, type State } from '../src/engine/incident/index.ts';
import { runWithNaming } from '../src/engine/integration/runner.ts';
import { assignTargets } from '../src/engine/integration/trace.ts';
import { checkReferenceFacts } from '../src/engine/integration/referenceFacts.ts';
import { observe } from '../src/spine/observe.ts';
import { score } from '../src/spine/score.ts';
import { controlReversalDiagnostics } from '../src/spine/controlReversals.ts';

const def=worlds().national_1560;
const baseRevision='4529b97d3869ce3c329547474725f27424ec8661';
// Pin the original input so the diagnostic still runs after production normalization.
const base=JSON.parse(execFileSync('git',['show',baseRevision+':data/national/world_1560.json'],{encoding:'utf8'})) as State;
const held=(s:State,fid:string)=>Object.entries(s.regions).filter(([,r])=>r.controller===fid).map(([id])=>id);
function inventory(s:State){
 return Object.entries(s.factions).filter(([,f])=>f.stub!=null).map(([id,f])=>{
   const territories=held(s,id);
   const own=territories.map(k=>s.regions[k]);
   const head=f.head===null?null:s.persons[f.head];
   const validHead=head!=null&&head.alive&&head.faction===id;
   const hasResources=own.some(r=>r.population>0&&r.kokudaka>0);
   const hasEdge=own.some(r=>r.neighbors.length>0);
   return {id,head:f.head,validHead,territories,hasResources,hasEdge,treasury:f.treasury_supply,maintainable:f.maintainable_troops,schedule:f.stub!.schedule.length,people:Object.values(s.persons).filter(p=>p.faction===id).length};
 });
}
const start=inventory(base);
const groups:Record<string,string[]>={baseline:[],allHeaded:start.filter(x=>x.validHead).map(x=>x.id),headedLand:start.filter(x=>x.validHead&&x.territories.length).map(x=>x.id),
 headedLandless:start.filter(x=>x.validHead&&!x.territories.length).map(x=>x.id),headLandResourceEdge:start.filter(x=>x.validHead&&x.hasResources&&x.hasEdge).map(x=>x.id),
 headedZeroOrNoEdge:start.filter(x=>x.validHead&&x.territories.length&&(!x.hasResources||!x.hasEdge)).map(x=>x.id)};
function run(amplitude:number,worldSeed:number,remove:string[],closed:number){
 const w=structuredClone(base);for(const id of remove){if(w.factions[id].stub?.schedule.length!==0)throw Error('nonempty schedule: '+id);delete w.factions[id].stub;}
 validateInvariants(w);
 const r=runWithNaming(w,{amplitude,worldSeed,config:new IncidentConfig({PROVISIONAL_VACANCY_CLOSED:closed}),registry:def.registry,captureEveryMonth:true});
 if(r.abortedOnInvariantViolation||r.invariantViolations.length)throw Error(JSON.stringify(r.invariantViolations));
 const facts=checkReferenceFacts(r.chronicle,def.reference,m=>r.timeline.getStateAtMonth(m));
 const o=observe(r,assignTargets(r,def.traceTargets),facts,def.traceTargets),s=score(o),v=controlReversalDiagnostics(o,Object.keys(w.regions),s.rows.flatMap(row=>row.signals));
 return {r,metrics:{summary:s.summary,passed:s.rows.filter(x=>x.status==='合格（発生）').map(x=>x.id),reversals:v.returns,short:v.shortReturns,chronicle:r.chronicle.length,hash:canonicalStateHash(r.state),
 changedFactions:remove.map(id=>({id,exists:r.state.factions[id].exists,head:r.state.factions[id].head,controlled:held(r.state,id),dispersals:r.chronicle.filter(i=>i.kind==='faction_dispersed'&&i.roles.faction===id).map(i=>i.month_index)}))}};
}
export function main(args:string[]){
 if(args.includes('--gate')||args.includes('--gate-nagano')) {
   for(const amplitude of [10,20,40]) for(const [name,remove] of (args.includes('--gate-nagano')?[['nagano',['nagano-minowa']]] as const:[['baseline',[]],['pair',['nagano-minowa','yura']],['nagano',['nagano-minowa']]] as const)){
     const w=structuredClone(base);for(const id of remove)delete w.factions[id].stub;
     const gains:Record<string,number>={kozuke_west:0,kozuke_east:0,shinano_north:0};
     for(let seed=0;seed<20;seed++){
       const r=runWithNaming(w,{worldSeed:seed,amplitude,enableNaming:false,end:monthIndex(1562,12),captureStateHashes:false});
       if(r.abortedOnInvariantViolation || r.invariantViolations.length)throw Error('invariant failed');
       for(const id of Object.keys(gains))if(r.chronicle.some(i=>i.state_diffs.some(d=>d.path===('regions.'+id+'.controller')&&d.after==='uesugi')))gains[id]++;
     }
     console.log(JSON.stringify({baseRevision,amplitude,name,gains,upper:[10,20,40].indexOf(amplitude)===0?2:5}));
   }
   return;
 }
 const closed=args.includes('--open')?0:1;
 const selected=args.includes('--kanto')?{baseline:[],nagano:['nagano-minowa'],yura:['yura'],pair:['nagano-minowa','yura']}:groups;
 const pairs=args.includes('--full')?[[0,0],[20,0],[20,7],[20,19]]:[[0,0]];
 for(const [amplitude,seed] of pairs){
  const before=run(amplitude,seed,[],closed);
  for(const [name,remove] of Object.entries(selected)){
   const result=name==='baseline'?before:run(amplitude,seed,remove,closed);const a=before.r,b=result.r;
   const diff:Record<string,number>={};let alive=0,head=0;
   for(let m=a.first;m<=a.last;m++){
     for(const id of Object.keys(base.regions))if(a.seriesStates[m].regions[id].controller!==b.seriesStates[m].regions[id].controller)diff[id]=(diff[id]??0)+1;
     for(const id of Object.keys(base.persons))if(a.seriesStates[m].persons[id].alive!==b.seriesStates[m].persons[id].alive)alive++;
     for(const id of Object.keys(base.factions))if(a.seriesStates[m].factions[id].head!==b.seriesStates[m].factions[id].head)head++;
   }
   const reasons=Object.fromEntries(remove.map(id=>{const counts:Record<string,number>={};for(const m of b.decisionLog)for(const f of m.factions)if(f.faction===id){const reason=f.reason??'unreported';counts[reason]=(counts[reason]??0)+1;}return [id,counts];}));
   const decisionMonthDiff=a.decisionLog.filter((m,i)=>JSON.stringify(m)!==JSON.stringify(b.decisionLog[i])).length;
   console.log(JSON.stringify({version:RULE_VERSION,baseRevision,closed,amplitude,seed,name,remove,...result.metrics,reasons,decisionMonthDiff,regionalMonthDiff:Object.values(diff).reduce((x,y)=>x+y,0),diff,personAliveMonthDiff:alive,factionHeadMonthDiff:head,inventory:name==='baseline'?start:undefined}));
  }
 }
}
