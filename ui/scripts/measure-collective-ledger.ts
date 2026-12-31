/** #102/#418/#453: external, experimental participation ledger.
 * No engine writes, battlefield decisions, or historical facts are generated.
 * node scripts/run-ts.mjs scripts/measure-collective-ledger.ts
 */
import assert from 'node:assert/strict';
import fixtures from '../src/engine/incident/fixtures.json';
import { IncidentEngine, IncidentConfig, canonicalStateHash, monthIndex, type State } from '../src/engine/incident/index.ts';
import { initial, step, type Group, type Status, type Policy } from './measure-collective-continuity.ts';

type Channel = 'central'|'local';
type Grant = {group:Group; region:string; controller:string|null; delegate:string; epoch:number; issuers:Record<Channel,string>};
type Request = {id:string; group:string; epoch:number; channel:Channel; issuer:string; expires:number};
type Event = {id:string; month:number} & (
  {kind:'grant'; group:string; previousEpoch:number; next:Grant}
  | {kind:'request'; request:Request}
  | {kind:'withdraw'; requestId:string; issuer:string}
  | {kind:'reply'; requestId:string; group:string; delegate:string; epoch:number; assent:boolean|null});
type Cell = {allowed:boolean; reason:string};
type Row = {month:number; groups:{id:string; central:Cell; local:Cell; capacity:number; support:number; status:Status}[]};
type Bundle = {snapshot:ReturnType<IncidentEngine['toSnapshot']>; ledger:{grants:Grant[]; events:Event[]; rows:Row[]; statuses:Status[]; invalidated:{group:string;epoch:number}[]}};
const order = ['grant','request','withdraw','reply'];
const cmp=(a:string,b:string)=>a<b?-1:a>b?1:0;
const p:Policy={threshold:30,delay:2};
const canonical=(x:unknown):string=>JSON.stringify(x,(_k,v)=>v&&typeof v==='object'&&!Array.isArray(v)?Object.fromEntries(Object.entries(v).sort(([a],[b])=>cmp(a,b))):v);

// Only synthetic, already-authorized commands are accepted here. The model
// checks scope/epoch, not human identity/authentication. Unknown is not assent.
function advance(b:Bundle, month:number, incoming:Event[]):Bundle{
  if(month!==Number(b.snapshot.current_month)+1 || b.snapshot.current_month===null)
    throw Error('not the next month');
  const x=structuredClone(b), l=x.ledger, e=IncidentEngine.fromSnapshot(x.snapshot);
  assert.equal(l.grants.length,l.statuses.length);
  if(new Set(l.grants.map(g=>g.group.id)).size!==l.grants.length)throw Error('duplicate group');
  if(l.rows.length&&l.rows.at(-1)!.month!==b.snapshot.current_month)throw Error('ledger/snapshot month mismatch');
  const prior=new Map(l.events.map(v=>[v.id,canonical(v)]));
  if(prior.size!==l.events.length)throw Error('duplicate persisted event');
  const seen=new Map<string,Event>();
  for(const v of incoming){
    if(v.month!==month)throw Error('event month mismatch');
    if(prior.has(v.id))throw Error('historical event ID reuse');
    if(seen.has(v.id)&&canonical(seen.get(v.id))!==canonical(v))throw Error('conflicting event ID');
    seen.set(v.id,v);
  }
  const batches=[...seen.values()].sort((a,b)=>order.indexOf(a.kind)-order.indexOf(b.kind)||cmp(a.id,b.id));
  const grantChanges=new Set<string>(), requests=new Map<string,Request>();
  const history=[...l.events,...batches];
  for(const ev of l.events)if(ev.kind==='request')requests.set(ev.request.id,ev.request);
  const getGrant=(id:string)=>l.grants.find(g=>g.group.id===id);
  const scopeValid=(g:Grant)=>e.state.regions[g.region]?.controller===g.controller;
  const invalid=(g:Grant)=>l.invalidated.some(v=>v.group===g.group.id&&v.epoch===g.epoch);
  const invalidateScopes=()=>{for(const g of l.grants)if(!scopeValid(g)&&!invalid(g))
    l.invalidated.push({group:g.group.id,epoch:g.epoch});};
  invalidateScopes();
  for(const v of batches){
    if(v.kind==='grant'){
      const i=l.grants.findIndex(g=>g.group.id===v.group), old=l.grants[i];
      if(!old || grantChanges.has(v.group) || old.epoch!==v.previousEpoch ||
          v.next.epoch!==old.epoch+1 || v.next.group.id!==v.group ||
          canonical(v.next.group)!==canonical(old.group) || v.next.region!==old.region ||
          !scopeValid(v.next))throw Error('invalid grant transition');
      l.grants[i]=v.next; grantChanges.add(v.group);
    }else if(v.kind==='request'){
      const r=v.request,g=getGrant(r.group);
      if(!g||!scopeValid(g)||invalid(g)||g.epoch!==r.epoch||g.issuers[r.channel]!==r.issuer||
          !Number.isSafeInteger(r.expires)||r.expires<month||requests.has(r.id))
        throw Error('invalid request');
      requests.set(r.id,r);
    }else if(v.kind==='withdraw'){
      const r=requests.get(v.requestId);
      if(!r||r.issuer!==v.issuer||l.events.some(w=>w.kind==='withdraw'&&w.requestId===r.id)||
          batches.filter(w=>w.kind==='withdraw'&&w.requestId===r.id).length!==1)throw Error('invalid withdrawal');
    }else if(v.kind==='reply'){
      const r=requests.get(v.requestId),g=getGrant(v.group);
      if(!r||!g||!scopeValid(g)||invalid(g)||r.group!==v.group||r.epoch!==v.epoch||g.epoch!==v.epoch||
          v.delegate!==g.delegate||month>r.expires||history.some(w=>w.kind==='withdraw'&&w.requestId===r.id))
        throw Error('invalid reply');
    }
  }
  l.events.push(...batches);
  function cell(g:Grant,channel:Channel):Cell{
    const no=(reason:string)=>({allowed:false,reason});
    if(!scopeValid(g)||invalid(g))return no('scope-changed');
    const current=[...requests.values()].filter(r=>r.group===g.group.id&&r.epoch===g.epoch&&
      r.channel===channel&&r.issuer===g.issuers[channel]&&r.expires>=month&&
      !l.events.some(ev=>ev.kind==='withdraw'&&ev.requestId===r.id));
    if(current.length!==1)return no(current.length?'ambiguous-request':'no-current-request');
    const r=current[0];
    const answers=l.events.filter((ev):ev is Extract<Event,{kind:'reply'}>=>ev.kind==='reply'&&
      ev.requestId===r.id&&ev.group===g.group.id&&ev.delegate===g.delegate&&ev.epoch===g.epoch);
    const last=Math.max(-1,...answers.map(a=>a.month));
    const latest=answers.filter(a=>a.month===last);
    if(!latest.length||latest.some(a=>a.assent===null))return no('unresolved');
    if(latest.some(a=>a.assent!==latest[0].assent))return no('conflicting-replies');
    return latest[0].assent?{allowed:true,reason:'assented'}:no('refused');
  }
  const row:Row={month,groups:l.grants.map((g,i)=>{
    const central=cell(g,'central'),local=cell(g,'local');
    const o=step(g.group,{central:central.allowed,local:local.allowed},l.statuses[i],p);
    l.statuses[i]=o.status;
    return {id:g.group.id,central,local,capacity:g.group.capacity,support:o.coordinated,status:o.status};
  })};
  l.rows.push(row);
  // Commit both parts together as a single value; no external resource transfer.
  // The recorded cohort decision reflects the start-of-month scope, and is
  // not applied to the engine. Any controller change invalidates next month.
  e.stepMonth(month); invalidateScopes(); x.snapshot=e.toSnapshot();
  return x;
}
const start=monthIndex(1560,5);
function setup(seed:number,amplitude:number,shift=0,rename=false):Bundle{
  const w=structuredClone(fixtures.runs.find(x=>x.name==='abc')!.state) as unknown as State;
  const offset=shift/12;
  assert(Number.isInteger(offset));
  w.period={start:[1560+offset,5],end:[1561+offset,3]};
  w.relations=[];for(const r of Object.values(w.regions))r.neighbors=[];
  const e=new IncidentEngine(w,{worldSeed:seed,amplitude,config:new IncidentConfig({})});
  e.stepMonth(start+shift);
  const g=(id:string,region:string,centralShare:number):Grant=>({group:{id,members:100,eligible:80,centralShare,capacity:60},
    region,controller:e.state.regions[region].controller,delegate:id+'-delegate',epoch:1,issuers:{central:'center',local:id+'-local'}});
  return {snapshot:e.toSnapshot(),ledger:{grants:[g(rename?'red':'a','reg_1',100),g(rename?'blue':'b','reg_2',0)],events:[],rows:[],statuses:[initial(),initial()],invalidated:[]}};
}
function eventPlan(b:Bundle,month:number):Event[][]{
  const [a,bb]=b.ledger.grants;
  const req=(id:string,g:Grant,channel:Channel,epoch=g.epoch):Request=>({id,group:g.group.id,epoch,channel,issuer:g.issuers[channel],expires:month+9});
  const request=(r:Request,m:number):Event=>({id:'req-'+r.id,month:m,kind:'request',request:r});
  const reply=(id:string,r:Request,g:Grant,m:number,assent:boolean|null):Event=>({id,month:m,kind:'reply',requestId:r.id,group:g.group.id,delegate:g.delegate,epoch:g.epoch,assent});
  const ra=req('central-one',a,'central'),rb=req('local-one',bb,'local');
  const newer={...bb,delegate:bb.delegate+'-new',epoch:2};
  const rn=req('local-two',newer,'local',2);
  return [
    [request(ra,month),reply('a-yes',ra,a,month,true),request(rb,month),reply('b-yes',rb,bb,month,true)],
    [],[{id:'central-stop',month:month+2,kind:'withdraw',requestId:ra.id,issuer:ra.issuer}],[],
    [{id:'renew-b',month:month+4,kind:'grant',group:bb.group.id,previousEpoch:1,next:newer}],[],
    [request(rn,month+6),reply('new-yes',rn,newer,month+6,true)],[]];
}
const summary=(b:Bundle)=>b.ledger.rows.map(r=>r.groups.map(g=>[g.support,g.status.phase]));
export function simulate(seed:number,amplitude:number,resumeAt=-1,shift=0,rename=false,reverse=false,duplicate=false){
  let b=setup(seed,amplitude,shift,rename);
  const plan=eventPlan(b,start+shift+1), baseline=IncidentEngine.fromSnapshot(b.snapshot);
  for(const [i,events] of plan.entries()){
    const month=start+shift+i+1;
    if(i===resumeAt)b=JSON.parse(JSON.stringify(b)) as Bundle;
    b=advance(b,month,duplicate?[...events,...events]:reverse?[...events].reverse():events);
    baseline.stepMonth(month);
  }
  assert.equal(canonicalStateHash(b.snapshot.state),canonicalStateHash(baseline.state));
  assert.deepEqual(b.snapshot,baseline.toSnapshot(),'no-action engine state/history equal');
  return b;
}
export function main(){
  const expected=[[[60,'inactive'],[60,'inactive']],[[60,'active'],[60,'active']],
    [[0,'active'],[60,'active']],[[0,'inactive'],[60,'active']],
    [[0,'inactive'],[0,'active']],[[0,'inactive'],[0,'inactive']],
    [[0,'inactive'],[60,'inactive']],[[0,'inactive'],[60,'active']]];
  let trajectories=0, resumes=0;
  for(const amplitude of [0,20])for(const seed of [0,7,19]){
    const b=simulate(seed,amplitude);
    assert.deepEqual(summary(b),expected);
    assert.deepEqual(simulate(seed,amplitude,-1,0,false,true),b);
    assert.deepEqual(simulate(seed,amplitude,-1,0,false,false,true),b);
    assert.deepEqual(summary(simulate(seed,amplitude,-1,1200,true)),expected);
    for(let i=0;i<8;i++){assert.deepEqual(simulate(seed,amplitude,i),b);resumes++;}
    trajectories++;
  }
  const b=setup(0,0),month=start+1,plan=eventPlan(b,month);
  const before=canonical(b);
  assert.throws(()=>advance(b,month+1,plan[0]),/next month/);
  assert.throws(()=>advance(b,month,[...plan[0],{...plan[0][0],month:month+1}]),/event month/);
  const first=plan[0][0];assert(first.kind==='request');
  assert.throws(()=>advance(b,month,[...plan[0],{...first,request:{...first.request,expires:month}}]),/conflicting event ID/);
  const answer=plan[0][1];assert(answer.kind==='reply');
  assert.throws(()=>advance(b,month,[...plan[0].filter(e=>e.id!==answer.id),{...answer,delegate:'wrong'}]),/invalid reply/);
  assert.throws(()=>advance(b,month,[...plan[0].filter(e=>e.id!==answer.id),{...answer,epoch:0}]),/invalid reply/);
  assert.equal(canonical(b),before,'failed operations must not alter previous transaction');
  const conflict=advance(b,month,[...plan[0],{...answer,id:'conflict',assent:false}]);
  assert.equal(conflict.ledger.rows[0].groups[0].central.reason,'conflicting-replies');
  assert.equal(conflict.ledger.rows[0].groups[0].support,0);
  const undecided=advance(b,month,plan[0].filter(e=>e.id!==answer.id));
  assert.equal(undecided.ledger.rows[0].groups[0].central.reason,'unresolved');
  const one=advance(b,month,plan[0]);
  // A local body's explicit change of mind neither cancels the other body's
  // permission nor removes its membership; the same valid request can receive
  // a later assent, unlike a withdrawn request.
  const bAnswer=plan[0][3];assert(bAnswer.kind==='reply');
  const refuse=advance(one,month+1,[{...bAnswer,id:'local-no',month:month+1,assent:false}]);
  assert.equal(refuse.ledger.rows.at(-1)!.groups[1].local.reason,'refused');
  assert.equal(refuse.ledger.rows.at(-1)!.groups[0].central.reason,'assented');
  assert.equal(advance(refuse,month+2,[{...bAnswer,id:'local-yes',month:month+2}]).ledger.rows.at(-1)!.groups[1].local.reason,'assented');
  assert.equal(advance(one,month+1,[{...bAnswer,id:'local-uncertain',month:month+1,assent:null}]).ledger.rows.at(-1)!.groups[1].local.reason,'unresolved');
  assert.throws(()=>advance(one,month+1,[{...answer,month:month+1}]),/historical event/);
  const two=advance(one,month+1,[]),three=advance(two,month+2,plan[2]);
  assert.throws(()=>advance(three,month+3,[{...answer,id:'after-withdraw',month:month+3}]),/invalid reply/);
  const lost=structuredClone(one);
  lost.snapshot.state.regions.reg_1.controller='fac_b';
  const invalidated=advance(lost,month+1,[]);
  assert.equal(invalidated.ledger.rows.at(-1)!.groups[0].central.reason,'scope-changed');
  assert.deepEqual(invalidated.ledger.invalidated,[{group:'a',epoch:1}]);
  const returned=structuredClone(invalidated);
  returned.snapshot.state.regions.reg_1.controller='fac_a';
  assert.equal(advance(returned,month+2,[]).ledger.rows.at(-1)!.groups[0].central.reason,'scope-changed',
    'restored controller must not revive stale authority');
  const returnedGrant={...returned.ledger.grants[0],epoch:2};
  const renewed=advance(returned,month+2,[{id:'regain',month:month+2,kind:'grant',group:'a',previousEpoch:1,next:returnedGrant}]);
  assert.equal(renewed.ledger.rows.at(-1)!.groups[0].central.reason,'no-current-request');
  const expired=advance(b,month,plan[0].map(v=>v.id===first.id?{...first,request:{...first.request,expires:month}}:v));
  assert.equal(advance(expired,month+1,[]).ledger.rows.at(-1)!.groups[0].central.reason,'no-current-request');
  const next=advance(advance(three,month+3,[]),month+4,plan[4]);
  const oldReply=plan[0][3];assert(oldReply.kind==='reply');
  assert.throws(()=>advance(next,month+5,[{...oldReply,id:'stale-again',month:month+5}]),/invalid reply/);
  const newRequest={...first.request,id:'overlap'};
  assert.equal(advance(b,month,[...plan[0],{...first,id:'req-overlap',request:newRequest}]).ledger.rows[0].groups[0].central.reason,'ambiguous-request');
  console.log(JSON.stringify({trajectories,resumes,expected,atomicRejections:8,boundaries:'scope,expiry,ambiguous,unknown,conflict,withdrawal,stale,duplicate,restore',engine:'unchanged snapshot/chronicle/decision log'},null,2));
}
