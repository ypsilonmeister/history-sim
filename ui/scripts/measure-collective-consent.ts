/** #102: external, experimental monthly adapter. No production engine import of this script.
 * Reproduce: node scripts/run-ts.mjs scripts/measure-collective-consent.ts
 */
import assert from 'node:assert/strict';
import nationalData from '@data/national/world_1560.json';
import fixtures from '../src/engine/incident/fixtures.json';
import {IncidentEngine, IncidentConfig, canonicalStateHash, monthIndex, validateInvariants, isStub, type State} from '../src/engine/incident/index.ts';
import {anonymizedWorld, timeShiftedWorld, restoreIds, restoreMonths, stripDisplay} from '../src/engine/integration/transforms.ts';
import {worlds} from '../src/data/worlds.ts';
import {runWithNaming} from '../src/engine/integration/runner.ts';
import {checkReferenceFacts} from '../src/engine/integration/referenceFacts.ts';
import {assignTargets} from '../src/engine/integration/trace.ts';
import {observe} from '../src/spine/observe.ts';
import {score} from '../src/spine/score.ts';

type Assent = true|false|null;
type Grant = {region:string; local:string; epoch:number; controller:string|null; reserve:number};
type Request = {id:string; issuer:string; recipient:string; scopes:string[]; issued:number; expires:number; amount:number};
type Reply = {request:string; scope:string; local:string; epoch:number; at:number; assent:Assent};
type Receipt = {request:string; scope:string; amount:number; settled:number; signature:string};
type Row = {scope:string; status:string; amount:number};
const receiptKey=(id:string,scope:string)=>JSON.stringify([id,scope]);
const config = new IncidentConfig({});
const sum=(s:State)=>Object.values(s.regions).reduce((q,r)=>q+r.supply_stock,0)+Object.values(s.factions).reduce((q,f)=>q+f.treasury_supply,0);

// A consent body is not automatically a daimyō. "reserve" is a synthetic floor
// for this experiment, not a historical land right/entitlement amount.
// A request/reply carries exact scope, grant epoch and period. Each delivery uses
// the last publicly serialized engine state, not a guessed after-economy amount.
export function settleAtBoundary(engine:IncidentEngine, request:Request, grants:Grant[], replies:Reply[],
  recognition:Record<string,string|null>, at:number, prior:Receipt[]):{engine:IncidentEngine;receipts:Receipt[];rows:Row[]} {
  const snap=engine.toSnapshot();
  if(snap.current_month===null||at!==snap.current_month+1)throw Error('must settle at the next month boundary');
  if(!Number.isSafeInteger(request.amount)||request.amount<0||!Number.isSafeInteger(at)||request.expires<request.issued||
     new Set(request.scopes).size!==request.scopes.length)throw Error('invalid request');
  const rows:Row[]=[]; const receipts=structuredClone(prior);
  const signature=JSON.stringify([request.issuer,request.recipient,[...request.scopes].sort(),request.issued,request.expires,request.amount]);
  if(receipts.some(r=>r.request===request.id&&r.signature!==signature))throw Error('request ID reused with different terms');
  const seen=new Set(receipts.map(r=>receiptKey(r.request,r.scope)));
  if(seen.size!==receipts.length)throw Error('duplicate receipt in ledger');
  const recipient=snap.state.factions[request.recipient];
  for(const scope of [...request.scopes].sort()){
    const reject=(status:string)=>rows.push({scope,status,amount:0});
    if(seen.has(receiptKey(request.id,scope))){reject('already-settled');continue;}
    if(at<request.issued||at>request.expires){reject('out-of-window');continue;}
    const recognizedIssuer=recognition[scope]??null;
    if(recognizedIssuer===null){reject('unknown-issuer');continue;}
    if(recognizedIssuer!==request.issuer){reject('unrecognized-issuer');continue;}
    const matching=grants.filter(g=>g.region===scope);
    const g=matching[0]; const region=snap.state.regions[scope];
    if(!g||matching.length!==1||!region||g.controller!==region.controller){reject('unknown-or-changed-scope');continue;}
    if(!Number.isSafeInteger(g.reserve)||g.reserve<0||!Number.isSafeInteger(g.epoch))throw Error('invalid grant');
    if(!recipient||!recipient.exists||recipient.status!=='active'||recipient.head===null||isStub(snap.state,request.recipient)){
      reject('recipient-unavailable');continue;
    }
    // Conflicting same-time replies do not resolve by array order.
    const candidates=replies.filter(r=>r.request===request.id&&r.scope===scope&&r.local===g.local&&r.epoch===g.epoch&&
        r.at>=request.issued&&r.at<=at&&r.at<=request.expires).sort((a,b)=>b.at-a.at);
    if(!candidates.length||candidates.filter(r=>r.at===candidates[0].at).some(r=>r.assent!==candidates[0].assent)||
       candidates[0].assent===null){reject('unresolved');continue;}
    if(candidates[0].assent===false){reject('refused');continue;}
    if(region.supply_stock-g.reserve<request.amount){reject('insufficient');continue;}
    if(!Number.isSafeInteger(recipient.treasury_supply+request.amount))throw Error('overflow');
    region.supply_stock-=request.amount;recipient.treasury_supply+=request.amount;
    receipts.push({request:request.id,scope,amount:request.amount,settled:at,signature});
    seen.add(receiptKey(request.id,scope));rows.push({scope,status:'settled',amount:request.amount});
  }
  assert.equal(sum(engine.state),sum(snap.state),'monthly transfer conserves the two resource ledgers');
  validateInvariants(snap.state);
  // Public constructor/serialized snapshot only. External receipts, not engine incidents.
  return {engine:IncidentEngine.fromSnapshot(snap),receipts,rows};
}

// Exogenous information about the local purpose; no case-specific historical
// assumptions or universal scoring weights. Unknown stays pending.
function decideLocal(need:Assent,available:number,reserve:number,request:number):Assent {
  return need===null?null:need&&available-reserve>=request;
}
function synthetic(connected=false):State {
  const w=structuredClone(fixtures.runs.find(x=>x.name==='abc')!.state) as unknown as State;
  w.period={start:[1560,5],end:[1560,12]};
  if(!connected){w.relations=[];
    for(const r of Object.values(w.regions))r.neighbors=[];
  }
  // Keep two independent sources and a recipient; no new actor, no actual historical location.
  w.regions.reg_1.supply_stock=200;w.regions.reg_2.supply_stock=200;
  return w;
}
const start=monthIndex(1560,5);
const request:Request={id:'shared-purpose',issuer:'institution',recipient:'fac_c',scopes:['reg_1','reg_2'],issued:start+1,expires:start+3,amount:20};
const grants:Grant[]=[{region:'reg_1',controller:'fac_a',local:'assembly-1',epoch:1,reserve:20},{region:'reg_2',controller:'fac_b',local:'assembly-2',epoch:1,reserve:20}];
function reply(r:Request,g:Grant,at:number,assent:Assent):Reply {
  return {request:r.id,scope:g.region,local:g.local,epoch:g.epoch,at,assent};
}
function execute(w:State,r:Request,gs:Grant[],needs:Assent[],first:number,seed:number,amplitude=0){
  let engine=new IncidentEngine(w,{worldSeed:seed,amplitude,config});
  engine.stepMonth(first);
  let receipts:Receipt[]=[];const rows:Row[][]=[];const before=sum(engine.state);
  // First local body decides at issue; second waits to the next month.
  // A late answer for a new decision-maker may not spend a former body's consent.
  const firstReply=reply(r,gs[0],first+1,decideLocal(needs[0],engine.state.regions[gs[0].region].supply_stock,gs[0].reserve,r.amount));
  const secondEarly=reply(r,gs[1],first+1,null);
  let second:Reply|null=null;
  for(let i=1;i<=4;i++){
    const at=first+i;
    if(i===2)second=reply(r,gs[1],at,decideLocal(needs[1],engine.state.regions[gs[1].region].supply_stock,gs[1].reserve,r.amount));
    const offered=[firstReply,secondEarly,...(second?[second]:[])];
    // Repeat the same request every month to exercise receipt idempotence.
    const next=settleAtBoundary(engine,r,gs,offered,Object.fromEntries(gs.map(g=>[g.region,'institution'])),at,receipts);
    rows.push(next.rows);engine=next.engine;receipts=next.receipts;
    engine.stepMonth(at);
  }
  return {state:engine.state,chronicle:engine.chronicle,decisions:engine.decisionLog,receipts,rows,before};
}
const compare=(a:unknown,b:unknown)=>assert.deepEqual(a,b);
function normalized(r:ReturnType<typeof execute>){
  return {state:stripDisplay(r.state),chronicle:stripDisplay(r.chronicle),decisions:stripDisplay(r.decisions)};
}
export async function main(){
  const world=synthetic();const rows=[];let transformations=0;
  const proxyRun=execute(world,request,grants,[true,true],start,7);
  const directProxy=proxyRun.receipts.reduce((n,r)=>n+r.amount,0);
  assert.equal(directProxy,40);
  const material=(r:Receipt)=>({request:r.request,scope:r.scope,amount:r.amount,settled:r.settled});
  for(const a of [false,null,true] as Assent[])for(const b of [false,null,true] as Assent[]){
    const base=execute(world,request,grants,[a,b],start,7);
    const again=execute(world,request,grants,[a,b],start,7);compare(base,again);
    const amount=base.receipts.reduce((n,r)=>n+r.amount,0);
    assert.equal(amount,(a===true?20:0)+(b===true?20:0));
    assert.equal(new Set(base.receipts.map(r=>receiptKey(r.request,r.scope))).size,base.receipts.length);
    const anon=anonymizedWorld(world);
    const ar={...request,recipient:anon.maps.factions[request.recipient],scopes:request.scopes.map(s=>anon.maps.regions[s])};
    const ag=grants.map(g=>({...g,region:anon.maps.regions[g.region],controller:g.controller===null?null:anon.maps.factions[g.controller]}));
    const x=execute(anon.world,ar,ag,[a,b],start,7);
    // Strip metadata set solely by the repo's anonymizer. Existing transformations
    // restore engine identifiers; external fields use the corresponding explicit map.
    const restored=restoreIds(normalized(x),anon.maps);
    const expected=normalized(base);
    delete (restored.state as any).meta;delete (expected.state as any).meta;
    compare(restored,expected);
    compare(x.receipts.map(r=>({...material(r),scope:Object.keys(anon.maps.regions).find(k=>anon.maps.regions[k]===r.scope)!})),base.receipts.map(material));
    transformations++;
    const shifted=timeShiftedWorld(world,100);
    const sr={...request,issued:request.issued+1200,expires:request.expires+1200};
    const y=execute(shifted.world,sr,grants,[a,b],start+1200,7);
    compare(restoreMonths(normalized(y),100),normalized(base));
    compare(y.receipts.map(r=>({...material(r),settled:r.settled-1200})),base.receipts.map(material));
    transformations++;
    rows.push({a,b,delivered:amount,directProxy,recipientTreasury:base.state.factions[request.recipient].treasury_supply,sourceStocks:grants.map(g=>base.state.regions[g.region].supply_stock),chronicleDiffFromProxy:JSON.stringify(base.chronicle)!==JSON.stringify(proxyRun.chronicle),events:base.receipts.map(r=>({scope:r.scope,offset:r.settled-start}))});
  }
  // Exploratory connected fixture: compare consent denied vs all affirmatively
  // agreed against identical base, no parameter search or history gate.
  const connectedCases=[];
  for(const amplitude of [0,20])for(const seed of [0,7,19]){
    const board=synthetic(true);
    const none=execute(board,request,grants,[false,false],start,seed,amplitude);
    const all=execute(board,request,grants,[true,true],start,seed,amplitude);
    const replay=execute(board,request,grants,[true,true],start,seed,amplitude);
    compare(all,replay);
    const n=all.receipts.reduce((q,r)=>q+r.amount,0);
    assert.equal(none.receipts.length,0);
    assert(n>=0&&n<=40);
    connectedCases.push({seed,amplitude,delivered:n,
      decisionMonthsDifferent:all.decisions.filter((r,i)=>JSON.stringify(r)!==JSON.stringify(none.decisions[i])).length,
      chronicleDifferent:JSON.stringify(all.chronicle)!==JSON.stringify(none.chronicle),
      finalControllersDifferent:Object.keys(all.state.regions).filter(k=>all.state.regions[k].controller!==none.state.regions[k].controller),
      treasuryDelta:all.state.factions[request.recipient].treasury_supply-none.state.factions[request.recipient].treasury_supply});
  }
  // Boundary tests: grants expire/are revoked, wrong body, pending, missing authority,
  // supply changed after consultation. A request is not an economic claim.
  let engine=new IncidentEngine(world,{config});engine.stepMonth(start);
  const v=engine.state.regions.reg_1.supply_stock;
  const selected=[reply(request,grants[0],start+1,true)];
  const recognized={reg_1:'institution',reg_2:'institution'};
  const old=settleAtBoundary(engine,request,grants,selected,recognized,start+1,[]);
  assert.equal(old.rows[0].status,'settled');
  assert.throws(()=>settleAtBoundary(engine,{...request,amount:21},grants,selected,recognized,start+1,old.receipts),/request ID reused/);
  const changed=grants.map((g,i)=>i===0?{...g,epoch:2}:g);
  assert.equal(settleAtBoundary(engine,request,changed,selected,recognized,start+1,[]).rows[0].status,'unresolved');
  assert.equal(settleAtBoundary(engine,request,grants,[...selected,reply(request,grants[0],start+1,false)],recognized,start+1,[]).rows[0].status,'unresolved');
  assert.equal(settleAtBoundary(engine,request,grants,selected,{},start+1,[]).rows[0].status,'unknown-issuer');
  const both=[...selected,reply(request,grants[1],start+1,true)];
  const partial=settleAtBoundary(engine,request,grants,both,{reg_1:'another',reg_2:'institution'},start+1,[]);
  assert.deepEqual(partial.rows.map(r=>r.status),['unrecognized-issuer','settled']);
  assert.equal(settleAtBoundary(engine,request,[{...grants[0],reserve:v},grants[1]],selected,recognized,start+1,[]).rows[0].status,'insufficient');
  assert.equal(settleAtBoundary(engine,request,[{...grants[0],controller:'fac_b'},grants[1]],selected,recognized,start+1,[]).rows[0].status,'unknown-or-changed-scope');
  assert.equal(settleAtBoundary(engine,{...request,expires:start,issued:start},grants,selected,recognized,start+1,[]).rows[0].status,'out-of-window');
  // No-action adapter must be transparent: one snapshot round trip on the current national
  // board, with no fabricated collective grants and no modifications. Preserve all data.
  const national=nationalData as unknown as State,def=worlds().national_1560;
  const opts={worldSeed:0,amplitude:0,registry:def.registry,config:new IncidentConfig({PROVISIONAL_VACANCY_CLOSED:1,ROUTE_PASSAGE_ENABLED:0})};
  const r=runWithNaming(national,opts);
  const o=observe(r,assignTargets(r,def.traceTargets),checkReferenceFacts(r.chronicle,def.reference,m=>r.timeline.getStateAtMonth(m)),def.traceTargets);
  const s=score(o);
  const e=new IncidentEngine(national,{worldSeed:0,amplitude:0,config:opts.config});
  const nStart=monthIndex(1560,5),nEnd=monthIndex(1573,12);
  e.stepMonth(nStart);
  const noRequest:Request={id:'none',issuer:'unknown',recipient:'unknown',scopes:[],issued:nStart+1,expires:nStart+1,amount:0};
  const n=settleAtBoundary(e,noRequest,[],[],{},nStart+1,[]);
  assert.deepEqual(n.receipts,[]);
  const plain=new IncidentEngine(national,{worldSeed:0,amplitude:0,config:opts.config});plain.run();
  n.engine.run(nStart+1,nEnd);
  assert.equal(canonicalStateHash(n.engine.state),canonicalStateHash(plain.state));
  compare(n.engine.chronicle,plain.chronicle);compare(n.engine.decisionLog,plain.decisionLog);
  console.log(JSON.stringify({rows,connectedCases,transformations,replayCases:rows.length,boundaryChecks:9,national:{stateEqual:true,chronicleEqual:true,decisionEqual:true,score:s.summary,passed:s.rows.filter(x=>x.status==='合格（発生）').map(x=>x.id)}},null,2));
}
