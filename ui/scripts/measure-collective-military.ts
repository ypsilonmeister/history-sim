import {localCommandWorld} from '../src/data/worlds/localAutonomy.tsx';
import {AutonomousCollectiveDriver} from '../src/engine/incident/localAutonomy.ts';
import {runWithNaming} from '../src/engine/integration/runner.ts';
import {assignTargets} from '../src/engine/integration/trace.ts';
import {checkReferenceFacts} from '../src/engine/integration/referenceFacts.ts';
import {observe} from '../src/spine/observe.ts';
import {score} from '../src/spine/score.ts';
export function main(){
 const d=localCommandWorld();let control:Record<number,Record<string,string|null>>={},canonical=Object.keys(d.world.regions).filter(k=>!['kaga-local-hypothesis','kaga-enuma-local','kaga-nomi-local'].includes(k));
 for(const label of ['matched-no-consent','command','scale-zero','unknown-commander','unknown-relation','no-defense']){
  const s=structuredClone(d.world),m=s.collective_military!;
  if(label==='matched-no-consent')m.policy.council=false;
  if(label==='scale-zero')m.regionScale=0;
  if(label==='unknown-commander')m.policy.commanderAssent=null;
  if(label==='unknown-relation')m.policy.relationAssent=null;
  if(label==='no-defense')m.policy.defenseAssent=false;
  const run=runWithNaming(s,{registry:d.registry,worldSeed:0,amplitude:0,captureStateHashes:false,captureEveryMonth:true,createDriver:AutonomousCollectiveDriver.start});
  const facts=checkReferenceFacts(run.chronicle,d.reference,x=>run.timeline.getStateAtMonth(x)),trace=assignTargets(run,d.traceTargets),{summary,rows}=score(observe(run,trace,facts,d.traceTargets));
  let diff=0;
  for(let i=run.first;i<=run.last;i++){const state=run.timeline.getStateAtMonth(i),a=Object.fromEntries(canonical.map(k=>[k,state.regions[k].controller]));
   if(label==='matched-no-consent')control[i]=a;else diff+=canonical.filter(k=>a[k]!==control[i][k]).length;
  }
  const launches=run.chronicle.filter(e=>e.kind==='invasion_launched'&&e.outcome.collective_order);
  const ids=new Set(launches.map(e=>e.campaign_id));
  console.log(JSON.stringify({label,summary,spine:rows.filter(r=>r.status==='合格（発生）').map(r=>r.id),required:rows.filter(r=>r.required&&r.status==='合格（発生）').map(r=>r.id),diff,violations:run.invariantViolations,
    orders:run.state.collective_military!.orders,
    operations:run.chronicle.filter(e=>e.campaign_id&&ids.has(e.campaign_id)).map(e=>({kind:e.kind,t:e.month_index-run.first,roles:e.roles,outcome:e.outcome})),
    aid:run.chronicle.filter(e=>e.kind==='collective_local_aid').map(e=>e.outcome.amount)}));
 }
}
