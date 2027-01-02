/** #102, opt-in national sensitivity. No event dates or expected gates edited. */
import { nationalWorld } from '../src/data/worlds/national.ts';
import { INSTITUTIONAL_INPUT, evidenceOnlyInput } from '../src/data/worlds/institutional.tsx';
import { InstitutionalNationalDriver, institutionalProjection, type InstitutionalInput } from '../src/engine/incident/institutionalNational.ts';
import { runWithNaming } from '../src/engine/integration/runner.ts';
import { assignTargets } from '../src/engine/integration/trace.ts';
import { checkReferenceFacts } from '../src/engine/integration/referenceFacts.ts';
import { observe } from '../src/spine/observe.ts';
import { score } from '../src/spine/score.ts';
import { factionTotalTroops } from '../src/engine/incident/state.ts';
import { relationKind } from '../src/engine/incident/relations.ts';

export function main(args:string[]=[]){
  const seed=Number(args.find(a=>a.startsWith('--seed='))?.split('=')[1]??0);
  const amplitude=Number(args.find(a=>a.startsWith('--amp='))?.split('=')[1]??0);
  if(!Number.isSafeInteger(seed)||!Number.isFinite(amplitude)||amplitude<0)throw new Error('invalid seed or amplitude');
  const labels=args.filter(a=>!a.startsWith('--'));
  const d=nationalWorld(),group=INSTITUTIONAL_INPUT.group,owner=INSTITUTIONAL_INPUT.grantor,
    seat=INSTITUTIONAL_INPUT.defense!.seat;
  const modeled=(share?:number,connection=true,extra:Partial<InstitutionalInput>={}):InstitutionalInput=>({
    ...structuredClone(INSTITUTIONAL_INPUT),defense:share?{...INSTITUTIONAL_INPUT.defense!,share,connection}:undefined,...extra,
  });
  const conditions:[string,InstitutionalInput|null][]=[
    ['base',null],['evidence',evidenceOnlyInput()],['civil-only',modeled()],
    ...[5,10,30,50,75].map(share=>['local-'+share,modeled(share)] as [string,InstitutionalInput]),
    ['no-edge',modeled(10,false)],['local-refusal',modeled(10,true,{localConsent:false,localPerformance:false})],
    ['no-implementation',modeled(undefined,true,{grantPerformance:null})],
  ];
  let baseline:Record<number,Record<string,string|null>>={};
  const summarize=(input:InstitutionalInput|null)=>{
    const w=input?institutionalProjection(d.world,input):d.world;
    const run=runWithNaming(w,{registry:d.registry,worldSeed:seed,amplitude,captureEveryMonth:true,captureStateHashes:false,
      createDriver:input?InstitutionalNationalDriver.start:undefined});
    const assignments=assignTargets(run,d.traceTargets),facts=checkReferenceFacts(run.chronicle,d.reference,m=>run.timeline.getStateAtMonth(m));
    const {rows,summary}=score(observe(run,assignments,facts,d.traceTargets));
    let diff=0,deltaMonths=0;const series:Record<number,Record<string,string|null>>={};const sequence=[];let key='';
    for(let m=run.first;m<=run.last;m++){
      const s=run.timeline.getStateAtMonth(m), map=Object.fromEntries(Object.keys(d.world.regions).map(id=>[id,s.regions[id].controller]));
      series[m]=map;const changed=input?Object.keys(map).filter(id=>baseline[m]?.[id]!==map[id]).length:0;
      diff+=changed;if(changed)deltaMonths++;
      const c=s.institutional_case;
      if(!c)continue;
      const v={relation:relationKind(s,group,owner),control:s.regions[seat]?.controller??null,exists:s.factions[group].exists,
        peace:c.peaceLedger.at(-1)?.stage??null,civil:c.civilLedger.at(-1)?.stage??null,right:c.rights,activity:c.activity};
      const k=JSON.stringify(v);if(k!==key){sequence.push({m:m-run.first,...v});key=k;}
    }
    if(!input)baseline=series;
    const battles=run.chronicle.filter(x=>x.kind==='battle'&&x.region_id===seat);
    return {months:run.last-run.first+1,summary,spine:rows.filter(x=>x.status==='合格（発生）').map(x=>x.id),
      required:rows.filter(x=>x.required&&x.status==='合格（発生）').map(x=>x.id),
      trace:Object.keys(assignments).filter(k=>assignments[k].passed),facts:Object.keys(facts).filter(k=>facts[k]),otherRegionMonthDiff:diff,changedMonths:deltaMonths,
      battles:battles.map(e=>e.month_index-run.first),sequence,groupTroops:input?factionTotalTroops(run.state,group):null,
      ownInvasions:run.chronicle.filter(e=>e.kind==='invasion_launched'&&e.roles.attacker===group).length,
      civilHistory:run.state.institutional_case?.history??[],invariantViolations:run.invariantViolations};
  };
  for(const [label,input] of conditions)if(!labels.length||label==='base'||labels.includes(label))console.log(JSON.stringify({label,seed,amplitude,...summarize(input)}));
}
