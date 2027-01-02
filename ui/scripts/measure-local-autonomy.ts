import { nationalWorld } from '../src/data/worlds/national.ts';
import { INSTITUTIONAL_INPUT } from '../src/data/worlds/institutional.tsx';
import { AutonomousCollectiveDriver,projectAutonomy } from '../src/engine/incident/localAutonomy.ts';
import { runWithNaming } from '../src/engine/integration/runner.ts';
import { assignTargets } from '../src/engine/integration/trace.ts';
import { checkReferenceFacts } from '../src/engine/integration/referenceFacts.ts';
import { observe } from '../src/spine/observe.ts';
import { score } from '../src/spine/score.ts';
import { LOCAL_INPUT } from '../src/data/worlds/localAutonomy.tsx';
export function main(args:string[]=[]){
 const d=nationalWorld(),rows=args.length?args:['base','local10','local30','both30','unknown30','refuse30','closed30','central30'];
 let baseline:Record<number,Record<string,string|null>>={};
 for(const label of rows){
  const local=label!=='base';const i=structuredClone(INSTITUTIONAL_INPUT);
  const input=structuredClone(LOCAL_INPUT);
  if(label!=='local10')i.defense!.share=30;
  if(label==='both30')input.units[1].aid=true;
  if(label==='unknown30')input.units[0].aid=null;
  if(label==='refuse30')input.receiveAid=false;
  if(label==='closed30')input.units[0].route=false;
  if(label==='central30')i.negotiate=false;
  const world=local?projectAutonomy(d.world,i,input):d.world;
  const run=runWithNaming(world,{registry:d.registry,worldSeed:0,amplitude:0,captureStateHashes:false,captureEveryMonth:true,
    createDriver:local?AutonomousCollectiveDriver.start:undefined});
  const facts=checkReferenceFacts(run.chronicle,d.reference,m=>run.timeline.getStateAtMonth(m)),trace=assignTargets(run,d.traceTargets);
  const {rows:sr,summary}=score(observe(run,trace,facts,d.traceTargets));let diff=0;
  for(let m=run.first;m<=run.last;m++){
   const s=run.timeline.getStateAtMonth(m),a=Object.fromEntries(Object.keys(d.world.regions).map(k=>[k,s.regions[k].controller]));
   if(!local)baseline[m]=a;else if(baseline[m])diff+=Object.keys(a).filter(k=>baseline[m][k]!==a[k]).length;
  }
  const c=run.state.local_autonomy;
  console.log(JSON.stringify({label,summary,spine:sr.filter(r=>r.status==='合格（発生）').map(r=>r.id),required:sr.filter(r=>r.required&&r.status==='合格（発生）').map(r=>r.id),
   trace:Object.keys(trace).filter(k=>trace[k].passed),facts:Object.keys(facts).filter(k=>facts[k]),diff,violations:run.invariantViolations,
   aid:run.chronicle.filter(e=>e.kind==='collective_local_aid').map(e=>({month:e.month_index-run.first,outcome:e.outcome,diffs:e.state_diffs})),
   battles:run.chronicle.filter(e=>e.kind==='battle'&&e.region_id===i.defense!.seat).map(e=>[e.month_index-run.first,e.outcome.battle_outcome]),
   units:c?.units.map(u=>({id:u.id,activity:u.activity,civil:u.civil.map(e=>[e.stage,e.reason]),aid:u.aid.map(a=>[a.stage,a.amount,a.reason,a.month-run.first]),controller:run.state.regions[c.input.units.find(x=>x.id===u.id)!.seat].controller})),
   ownInvasions:run.chronicle.filter(e=>e.kind==='invasion_launched'&&c?.units.some(u=>u.id===e.roles.attacker)).length}));
 }
}
