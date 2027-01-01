/** #102: connect the synthetic lineage verdict and rights to the public snapshot boundary.
 * The existing engine really runs; no production code or default rules change.
 */
import assert from 'node:assert/strict';
import fixtures from '../src/engine/incident/fixtures.json';
import nationalData from '@data/national/world_1560.json';
import { IncidentEngine, IncidentConfig, monthIndex, type State } from '../src/engine/incident/index.ts';
import type { StrategyProbeEvent } from '../src/engine/incident/probes.ts';
import { anonymizedWorld,timeShiftedWorld,restoreIds,restoreMonths,stripDisplay } from '../src/engine/integration/transforms.ts';
import { runCase } from './measure-collective-lineage.ts';
import { settleAtBoundary } from './measure-collective-consent.ts';
const start=monthIndex(1560,5);
const scenarios=['off','old','unknown','refuse','no-right','fresh40','fresh100','proxy'] as const;
type Scenario=typeof scenarios[number];
type Scope={source:string;owner:string;recipient:string};
const original:Scope={source:'reg_1',owner:'fac_a',recipient:'fac_c'};
const config=new IncidentConfig({});
const signature=(value:unknown)=>JSON.stringify(value);
function synthetic(treasury:number,months=8):State{
  const w=structuredClone(fixtures.runs.find(x=>x.name==='abc')!.state) as unknown as State;
  w.period={start:[1560,5],end:months===8?[1560,12]:start+months-1};
  w.factions[original.recipient].treasury_supply=treasury;
  return w;
}
function transfer(engine:IncidentEngine,scenario:Scenario,scope:Scope,at:number,shift=0,rename=false){
  const amount=scenario==='fresh40'?40:100;
  const purpose=signature(['transfer-stock',scope.source,scope.owner,amount]);
  const fresh=scenario==='refuse'?false:['fresh40','fresh100','no-right'].includes(scenario)?true:null;
  const lineage=runCase([0,1],[scenario!=='no-right',scenario!=='no-right'&&amount===100],fresh,shift,rename,true,{purpose,to:scope.recipient,at});
  const verdict=scenario==='old'?lineage.old:scenario==='proxy'?lineage.proxyVerdict:lineage.verdict;
  const capacity=scenario==='proxy'?100:lineage.joined[0];
  if(scenario==='off'||verdict!=='可'||capacity<amount)return {engine,delivered:0,reason:scenario==='off'?'disabled':verdict!=='可'?verdict:'no-right',receipt:[]};
  const request={id:'lineage-transfer',issuer:'institution',recipient:scope.recipient,scopes:[scope.source],issued:at,expires:at,amount};
  const grants=[{region:scope.source,local:'new-generation',epoch:1,controller:scope.owner,reserve:20}];
  const replies=[{request:request.id,scope:scope.source,local:grants[0].local,epoch:1,at,assent:true}];
  const recognized={[scope.source]:'institution'};
  const settled=settleAtBoundary(engine,request,grants,replies,recognized,at,[]);
  const again=settleAtBoundary(IncidentEngine.fromSnapshot(JSON.parse(JSON.stringify(settled.engine.toSnapshot()))),request,grants,replies,recognized,at,settled.receipts);
  assert.deepEqual(again.receipts,settled.receipts);
  assert.deepEqual(again.engine.toSnapshot(),settled.engine.toSnapshot());
  if(settled.receipts.length)assert.equal(again.rows[0].status,'already-settled');
  // Scope/epoch authorization fails even with an otherwise affirmative reply and available rights.
  const wrong=settleAtBoundary(engine,request,[{...grants[0],controller:scope.recipient}],replies,recognized,at,[]);
  assert.equal(wrong.receipts.length,0);
  const wrongReply=settleAtBoundary(engine,request,grants,[{...replies[0],epoch:2}],recognized,at,[]);
  assert.equal(wrongReply.receipts.length,0);
  return {engine:settled.engine,delivered:settled.receipts.reduce((sum,r)=>sum+r.amount,0),reason:settled.rows[0].status,receipt:settled.receipts};
}
function execute(w:State,scenario:Scenario,seed:number,amplitude:number,scope=original,shift=0,rename=false,resume=false,months=8){
  let e=new IncidentEngine(w,{worldSeed:seed,amplitude,config});
  const probes:StrategyProbeEvent[]=[];
  const watch=()=>{e.ctx.strategyProbe=v=>probes.push(structuredClone(v));};
  watch();e.stepMonth(start+shift);
  const before=e.toSnapshot();
  const tx=transfer(e,scenario,scope,start+shift+1,shift,rename);
  e=tx.engine;
  assert.equal(e.state.regions[scope.source].supply_stock,before.state.regions[scope.source].supply_stock-tx.delivered);
  assert.equal(e.state.factions[scope.recipient].treasury_supply,before.state.factions[scope.recipient].treasury_supply+tx.delivered);
  watch();
  for(let i=1;i<months;i++){
    if(resume&&i===4){e=IncidentEngine.fromSnapshot(JSON.parse(JSON.stringify(e.toSnapshot())));watch();}
    e.stepMonth(start+shift+i);
  }
  return {state:e.state,chronicle:e.chronicle,decisions:e.decisionLog,probes,delivered:tx.delivered,reason:tx.reason,receipts:tx.receipt};
}
type Run=ReturnType<typeof execute>;
const normalized=(r:Run)=>stripDisplay({state:r.state,chronicle:r.chronicle,decisions:r.decisions,probes:r.probes});
function compare(a:Run,b:Run){
  const sig=(p:StrategyProbeEvent)=>signature([p.chosen,p.selected??null,p.idle]);
  const baseline=new Map(b.probes.map(p=>[signature([p.month,p.faction]),sig(p)]));
  const events=(r:Run)=>r.chronicle.map(v=>[v.month_index,v.kind,v.campaign_id,v.region_id,v.roles]);
  const chosen=a.probes.filter(p=>baseline.get(signature([p.month,p.faction]))!==sig(p)).length;
  const aKeys=new Set(a.probes.map(p=>signature([p.month,p.faction])));
  return {
    chosen:chosen+b.probes.filter(p=>!aKeys.has(signature([p.month,p.faction]))).length,
    decisionMonths:a.decisions.filter((r,i)=>signature(r)!==signature(b.decisions[i])).length,
    chronicle:signature(a.chronicle)!==signature(b.chronicle),
    eventSequence:signature(events(a))!==signature(events(b)),
    probeChanged:signature(a.probes)!==signature(b.probes),
    finalControllers:Object.keys(a.state.regions).filter(k=>a.state.regions[k].controller!==b.state.regions[k].controller).length,
    treasuryDelta:a.state.factions[original.recipient].treasury_supply-b.state.factions[original.recipient].treasury_supply,
  };
}
export function verifyBoundary(){
  const rows=[];
  for(const treasury of [0,100,200])for(const amplitude of [0,20])for(const seed of [0,7,19]){
    const w=synthetic(treasury),base=execute(w,'off',seed,amplitude);
    for(const scenario of scenarios){
      const r=scenario==='off'?base:execute(w,scenario,seed,amplitude);
      const cmp=compare(r,base);
      if(['off','old','unknown','refuse','no-right'].includes(scenario)){
        assert.equal(r.delivered,0);assert.deepEqual(normalized(r),normalized(base));
        if(scenario==='no-right')assert.equal(r.reason,'no-right');
      }else assert(r.delivered===0||r.delivered===(scenario==='fresh40'?40:100));
      rows.push({treasury,amplitude,seed,scenario,delivered:r.delivered,reason:r.reason,...cmp});
    }
  }
  const w=synthetic(100),base=execute(w,'fresh100',0,0);
  assert.deepEqual(execute(w,'fresh100',0,0,original,0,false,true),base);
  const anon=anonymizedWorld(w);
  const ar=execute(anon.world,'fresh100',0,0,{source:anon.maps.regions[original.source],owner:anon.maps.factions[original.owner],recipient:anon.maps.factions[original.recipient]},0,true,true);
  const restored=restoreIds(normalized(ar),anon.maps),expected=normalized(base);
  delete (restored.state as Partial<State>).meta;delete (expected.state as Partial<State>).meta;
  assert.deepEqual(restored,expected);
  const shifted=timeShiftedWorld(w,100);
  const tr=execute(shifted.world,'fresh100',0,0,original,1200,false,true);
  const restoredTime=restoreMonths(normalized(tr),100);
  // The repository restorer knows month_index fields; probe.month is a separate contract.
  restoredTime.probes=restoredTime.probes.map(p=>({...p,month:p.month-1200}));
  assert.deepEqual(restoredTime,normalized(base));
  assert.equal(ar.delivered,base.delivered);assert.equal(tr.delivered,base.delivered);
  return rows;
}
function nationalTransparent(seed=0,amplitude=0){
  const w=nationalData as unknown as State;
  const direct=new IncidentEngine(w,{worldSeed:seed,amplitude,config}), roundtrip=new IncidentEngine(w,{worldSeed:seed,amplitude,config});
  direct.run();let e=roundtrip;
  const idx=(v:number|number[])=>typeof v==='number'?v:monthIndex(v[0],v[1]);
  const first=idx(w.period.start),last=idx(w.period.end);
  for(let m=first;m<=last;m++){e=IncidentEngine.fromSnapshot(e.toSnapshot());e.stepMonth(m);}
  assert.deepEqual(e.toSnapshot(),direct.toSnapshot());
  return {seed,amplitude,months:last-first+1,stateEqual:true,chronicleEqual:true,decisionEqual:true};
}
function summarize(rows:ReturnType<typeof verifyBoundary>,which:readonly Scenario[]=scenarios){
  return which.map(scenario=>{
    const rs=rows.filter(r=>r.scenario===scenario);
    return {scenario,cases:rs.length,delivered:[...new Set(rs.map(r=>r.delivered))],chosenCases:rs.filter(r=>r.chosen>0).length,decisionCases:rs.filter(r=>r.decisionMonths>0).length,
      chronicleCases:rs.filter(r=>r.chronicle).length,eventSequenceCases:rs.filter(r=>r.eventSequence).length,probeCases:rs.filter(r=>r.probeChanged).length,controllerCases:rs.filter(r=>r.finalControllers>0).length,treasuryDeltas:[...new Set(rs.map(r=>r.treasuryDelta))]};
  });
}
function longer(){
  const rows=[];
  for(const treasury of [0,100,200])for(const amplitude of [0,20])for(const seed of [0,7,19]){
    const w=synthetic(treasury,36),base=execute(w,'off',seed,amplitude,original,0,false,false,36);
    for(const scenario of ['off','fresh40','fresh100'] as const){
      const r=scenario==='off'?base:execute(w,scenario,seed,amplitude,original,0,false,false,36);
      rows.push({treasury,amplitude,seed,scenario,delivered:r.delivered,reason:r.reason,...compare(r,base)});
    }
  }
  return rows;
}
export function main(){
  const rows=verifyBoundary(),longRows=longer();
  console.log(JSON.stringify({counts:summarize(rows),rows,longCounts:summarize(longRows,['off','fresh40','fresh100']),longRows,national:[nationalTransparent(),nationalTransparent(7,20)]},null,2));
}
