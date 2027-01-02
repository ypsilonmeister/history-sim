/** #102 diagnostic only: no modifications to world JSON or the production engine. */
import { worlds } from '../src/data/worlds.ts';
import { IncidentConfig, IncidentEngine, RULE_VERSION, validateInvariants, type State } from '../src/engine/incident/index.ts';
import { canAct, resolveMutualPeaces } from '../src/engine/incident/repertoire.ts';
import { relationKind } from '../src/engine/incident/relations.ts';
import { runWithNaming } from '../src/engine/integration/runner.ts';
import { checkReferenceFacts } from '../src/engine/integration/referenceFacts.ts';
import { assignTargets } from '../src/engine/integration/trace.ts';
import { observe } from '../src/spine/observe.ts';
import { score } from '../src/spine/score.ts';
import { monthLabel } from '../src/engine/integration/text.ts';
import { twoSides, person, faction, region, START } from '../src/test-fixtures/twoSides.ts';
import { runCase } from './measure-collective-lineage.ts';

type Mode='base'|'edge'|'proxy-no-edge'|'proxy-edge'|'proxy-hostile-no-edge'|'proxy-hostile-edge';
const proxy='synthetic-local-representative';
const group='synthetic-local-group';
const cfg=new IncidentConfig();
export function projection(input:State,mode:Mode):State {
  const w=structuredClone(input);
  if(['edge','proxy-edge','proxy-hostile-edge'].includes(mode)){
    for(const [a,b] of [['kaga','echizen'],['echizen','kaga']]){
      const r=w.regions[a];
      if(!r.neighbors.includes(b))r.neighbors.push(b);
      r.crossings={...r.crossings,[b]:{obstacle:'none',route:'highway'}};
    }
  }
  if(mode.startsWith('proxy')){
    w.factions[group]={...faction(proxy),seat_region:'kaga',treasury_supply:0,heir_status:'unknown'};
    w.persons[proxy]={...person(group),name:'Synthetic test proxy (not a historical person)'};
    w.regions.kaga.controller=group;
    delete w.regions.kaga.provisional;
    if(mode.includes('hostile'))w.relations.push({between:['asakura',group],kind:'hostile'});
  }
  validateInvariants(w);return w;
}
export function national(mode:Mode) {
  const d=worlds().national_1560;
  const w=projection(d.world,mode);
  const r=runWithNaming(w,{registry:d.registry,config:cfg,amplitude:0,worldSeed:0,captureEveryMonth:true,captureStateHashes:false,catchInvariantErrors:true});
  if(r.abortedOnInvariantViolation||r.invariantViolations.length)return {mode,error:r.invariantViolations};
  const facts=checkReferenceFacts(r.chronicle,d.reference,m=>r.timeline.getStateAtMonth(m));
  const assignments=assignTargets(r,d.traceTargets);
  const {rows,summary}=score(observe(r,assignments,facts,d.traceTargets));
  const events=r.chronicle.filter(e=>['invasion_launched','battle','control_changed','alliance_formed','alliance_dissolved','relation_changed'].includes(e.kind)
    &&(e.region_id==='kaga'||e.region_id==='echizen'||(Array.isArray(e.roles.factions)&&e.roles.factions.includes(group))));
  const changes=[];let old='';
  for(const m of Object.keys(r.seriesStates).map(Number).sort((a,b)=>a-b)){
    const s=r.timeline.getStateAtMonth(m);
    const row={kaga:s.regions.kaga.controller,echizen:s.regions.echizen.controller,
      relation:relationKind(s,'asakura',group),proxyExists:s.factions[group]?.exists??false};
    const key=JSON.stringify(row);
    if(key!==old){changes.push({month:monthLabel(m),...row});old=key;}
  }
  return {mode,summary,spine:rows.filter(x=>x.status==='合格（発生）').map(x=>x.id),
    required:rows.filter(x=>x.required&&x.status==='合格（発生）').map(x=>x.id),
    facts:Object.keys(facts).filter(k=>facts[k]),trace:Object.keys(assignments).filter(k=>assignments[k].passed),
    series:Object.fromEntries(Object.entries(r.seriesStates).map(([m,s])=>[m,Object.fromEntries(Object.entries(s.regions).map(([id,v])=>[id,v.controller]))])),
    changes,events:events.map(e=>({month:monthLabel(e.month_index),kind:e.kind,region:e.region_id,roles:e.roles,outcome:e.outcome}))};
}
type Consent=true|false|null;
export function toyWorld(common:boolean,consent:Consent,kind:'hostile'|'war'='hostile',names=['a','b','c'],shift=0) {
  const [a,b,c]=names;
  const w=twoSides();
  w.period={start:[1+shift/12,1],end:[3+shift/12,12]};
  // Hypothetical representation of fresh assent at this boundary, NOT a production authority mapping.
  const verdict=runCase([0,1],[true,true],consent,shift,false,true,{purpose:'diplomatic-offer',to:b}).verdict;
  w.factions=Object.fromEntries(names.map((f,i)=>[f,{...faction('head-'+f),maintainable_troops:i===2?2000:1000}]));
  w.persons=Object.fromEntries(names.map(f=>['head-'+f,{...person(f),stats:{...person(f).stats,politics:90}}]));
  w.regions=Object.fromEntries(names.map((f,i)=>['r-'+f,region(f,names.filter(g=>g!==f).map(g=>'r-'+g),
    {garrison:i===2?1000:500,mobilizable_troops:i===2?2000:1000,supply_stock:500,kokudaka:10000})]));
  w.relations=[{between:[a,b],kind},...(common?[{between:[a,c],kind:'hostile'},{between:[b,c],kind:'hostile'}]:[])];
  if(verdict!=='可'){w.factions[a].head=null;w.factions[a].status='regency';w.persons['head-'+a].role='retainer';}
  validateInvariants(w);
  return {w,verdict};
}
export function synthetic(common:boolean,consent:Consent,kind:'hostile'|'war'='hostile',allowWar=false,names=['a','b','c'],shift=0){
  const [a,b]=names;const {w,verdict}=toyWorld(common,consent,kind,names,shift);
  const c=new IncidentConfig({WAR_MUTUAL_PEACE:allowWar?1:0,REGION_SCALE_INCOME:0});
  const e=new IncidentEngine(w,{config:c,amplitude:0,worldSeed:0});
  e.ctx.month_index=START+shift;
  resolveMutualPeaces(e.ctx);
  validateInvariants(e.state);
  const direct=relationKind(e.state,a,b);
  // Independently run the unmodified engine from the same initial conditions.
  const full=new IncidentEngine(w,{config:c,amplitude:0,worldSeed:0});
  const series=[];
  for(let i=0;i<6;i++){full.stepMonth(START+shift+i);series.push(relationKind(full.state,a,b));}
  return {verdict,canAct:canAct(w,a),direct,full:series,events:full.chronicle.filter(x=>
    Array.isArray(x.roles.factions)&&x.roles.factions.includes(a)&&x.roles.factions.includes(b)&&['alliance_formed','relation_changed','alliance_dissolved'].includes(x.kind))
    .map(x=>({offset:x.month_index-START-shift,kind:x.kind,outcome:x.outcome}))};
}
export function main(){
  const synth=[];
  for(const common of [false,true])for(const consent of [true,false,null] as const)for(const kind of ['hostile','war'] as const)for(const allowWar of [false,true]){
    const result=synthetic(common,consent,kind,allowWar);
    synth.push({common,consent,kind,allowWar,...result});
  }
  const results=(['base','edge','proxy-no-edge','proxy-edge','proxy-hostile-no-edge','proxy-hostile-edge'] as const).map(national);
  const baseline=results[0].series;
  if(!baseline)throw Error('baseline failed');
  const compared=results.map(r=>{
    if(!r.series)return r;
    const {series,...rest}=r;
    const diff=Object.entries(series).reduce((n,[month,s])=>n+Object.entries(s).filter(([id,c])=>id!=='kaga'&&baseline[month]?.[id]!==c).length,0);
    return {...rest,otherControlDiff:diff};
  });
  console.log(JSON.stringify({rule:RULE_VERSION,synth,results:compared},null,2));
}
