/** #102: connect the external monthly collective evidence to #458, not the engine. */
import assert from 'node:assert/strict';
import { simulate } from './measure-collective-ledger.ts';
import { project, unionBounds } from './measure-collective-overlap.ts';
import { judge, settle, emptyLedger, fromLedgerReason, type Ledger, type Request, type Right, type Moved, type Verdict, type LedgerReason } from './action-permission.ts';
import type { State } from '../src/engine/incident/index.ts';
import { person, region } from '../src/test-fixtures/twoSides.ts';

type History = ReturnType<typeof simulate>['ledger'];
type Cohorts = Parameters<typeof project>[0];
type Assignments = Parameters<typeof project>[2];
type Binding = { source: string; group: string; channel: 'central'|'local'; epoch: number;
  issuer: string; actionId: string; person: string; action: Request['action']; to: string; region: string };
type Decision = { verdict: Verdict; reason: string };
const decision = (verdict: Verdict, reason: string): Decision => ({verdict,reason});

/** No implicit permission is derived by matching a group name or a region alone.
 * The binding is an independently supplied, synthetic authorization of this action. */
function authorize(history: History, month: number, request: Request, b: Binding | undefined): Decision {
  if (!b) return decision('不明','no-binding');
  if (b.actionId!==request.id || b.person!==request.person || b.action!==request.action ||
      b.to!==request.to || b.region!==request.region) return decision('不可','binding-mismatch');
  const row = history.rows.find(r=>r.month===month);
  if (!row) return decision('不明','no-current-row');
  const cell = row.groups.find(g=>g.id===b.group)?.[b.channel];
  if (!cell) return decision('不明','no-group');
  const grant=history.grants.find(g=>g.group.id===b.group);
  if (!grant || grant.region!==b.region) return decision('不可','scope-mismatch');
  // The source ledger forbids grant region changes. Reconstruct the epoch as of
  // the row (not the final grant) using the request and grant transitions.
  const events=history.events.filter(e=>e.month<=month);
  const registered=events.find(e=>e.kind==='request'&&e.request.id===b.source);
  if (!registered || registered.kind!=='request') return decision('不明','no-source-request');
  const source=registered.request;
  if (source.group!==b.group||source.channel!==b.channel||source.epoch!==b.epoch||
      source.issuer!==b.issuer) return decision('不可','source-mismatch');
  if(events.some(e=>e.kind==='grant'&&e.group===b.group&&e.next.epoch>b.epoch))
    return decision('不可','scope-changed');
  if(source.expires<month||events.some(e=>e.kind==='withdraw'&&e.requestId===b.source))
    return decision('不可','old-request');
  // #454 may aggregate several simultaneous current requests into ambiguity.
  // Only its positive cell plus this exact, current source is sufficient.
  const mapped=fromLedgerReason(cell.reason as LedgerReason,true,false);
  return decision(mapped.verdict,mapped.reason);
}

function bridge(history:History, month:number, state:State, ledger:Ledger, requests:Request[],
  bindings:Binding[], cohorts:Cohorts|null, allocations:Assignments|null, accepted?:string[]) {
  const row=history.rows.find(r=>r.month===month);
  const base=structuredClone(ledger);
  // Never inherit a previously issued consent in the synthetic integration.
  for(const r of requests) delete base.consents[r.id];
  const grants=(row?.groups??[]).map(g=>({group:g.id,cap:g.support,authorized:g.central.allowed||g.local.allowed}));
  let allocationFailure:Decision|null=null, assigned=0;
  if(!cohorts||!allocations) allocationFailure=decision('不明','allocation-unverified');
  else {
    try{assigned=project(cohorts,grants,allocations).assigned;}
    catch{allocationFailure=decision('不可','invalid-allocation');}
  }
  const gates=requests.map(r=>{
    // Existing personal defection is unaffected, not a collective independence.
    if(r.action!=='independent-with-base') return decision('対象外','no-consent-needed');
    const matches=bindings.filter(b=>b.actionId===r.id);
    if(matches.length>1) return decision('不明','ambiguous-binding');
    const b=matches[0];
    // With no explicit selection, competing proposals cannot be distinguished.
    if(!accepted && requests.filter(q=>q.person===r.person).length!==1)
      return decision('不明','ambiguous-move-event');
    const auth=authorize(history,month,r,b);
    if(auth.verdict!=='可') return auth;
    if(bindings.filter(x=>x.source===b.source).length!==1) return decision('不明','ambiguous-source-binding');
    if(allocationFailure) return allocationFailure;
    // An allocation to a group cannot be spent twice on simultaneous actions.
    if(bindings.filter(x=>x.group===b.group && requests.some(r=>r.id===x.actionId)).length!==1)
      return decision('不明','ambiguous-action-allocation');
    const units=allocations!.filter(a=>a.group===b.group).reduce((n,a)=>n+a.units,0);
    if(units<50) return decision('不可','insufficient-assigned');
    // Exact request binding: synthesize the consent only after checking both layers.
    base.consents[r.id]={person:r.person,action:r.action,to:r.to,reason:'assented',scope:[r.region],
      epoch:base.controlEpoch[r.region]??0,delegateEpoch:base.delegateEpoch[r.region]??0,expires:month};
    return auth;
  });
  const judged=requests.map(r=>judge(state,base,r,month));
  const before=structuredClone(state),after=structuredClone(state);
  const selected=accepted===undefined?requests.filter(r=>requests.filter(q=>q.person===r.person).length===1):
    requests.filter(r=>accepted.includes(r.id));
  if(accepted && (new Set(accepted).size!==accepted.length||selected.length!==accepted.length||
    new Set(selected.map(r=>r.person)).size!==selected.length)) throw Error('invalid accepted actions');
  const events:Moved[]=selected.map(r=>({request:r.id,person:r.person,from:state.persons[r.person].faction!,to:r.to,month}));
  // Synthetic counterfactual: personal movement is supplied explicitly.
  for(const r of selected) after.persons[r.person].faction=r.to;
  const snapshot=structuredClone([before,after,base]);
  const result=settle(before,after,base,judged,events,month);
  assert.deepEqual([before,after,base],snapshot,'no engine or input ledger writes');
  assert.deepEqual(state,before,'no engine state writes');
  return {gates,assigned,judged,...result,before,after,events};
}
const expected={base:1,troops:150,revenue:150};
function scenario(history:History, names=(x:string)=>x) {
  const [a,b]=history.grants.map(g=>g.group.id);
  const cohorts:Cohorts=[{id:names('only-a'),groups:[a],members:40,eligible:20},
    {id:names('shared'),groups:[a,b],members:60,eligible:60},{id:names('only-b'),groups:[b],members:40,eligible:20}];
  const both:Assignments=[{cohort:names('only-a'),group:a,units:20},{cohort:names('shared'),group:a,units:30},
    {cohort:names('shared'),group:b,units:30},{cohort:names('only-b'),group:b,units:20}];
  const bOnly:Assignments=[{cohort:names('shared'),group:b,units:40},{cohort:names('only-b'),group:b,units:20}];
  const requests:Request[]=[a,b].map((_g,i)=>({id:names('action'+i),person:names('person'+i),region:history.grants[i].region,
    to:names('destination'+i),action:'independent-with-base',rights:Object.fromEntries(['base','troops','revenue'].map(k=>[k,[names('right'+i+k)]]))}));
  const world={persons:Object.fromEntries(requests.map(r=>[r.person,person(names('original'))])),
    regions:Object.fromEntries(requests.map(r=>[r.region,region(names('original'),[],{garrison:1000,kokudaka:1000,resource_bases:[r.person]})]))} as unknown as State;
  const rights:Right[]=requests.flatMap(r=>['base','troops','revenue'].map(k=>({id:r.rights[k as 'base']![0],holder:r.person,grantor:names('issuer'),
    kind:k as 'base'|'troops'|'revenue',region:r.region,amount:k==='base'?1:150,percent:null,reference:null,upper:null,
    from:0,to:null,basis:'model',epoch:0,parent:null})));
  const ledger={...emptyLedger(),rights};
  const bindings=(i:number):Binding[]=>requests.map((r,j)=>({source:j===0?'central-one':i>=6?'local-two':'local-one',
    group:j===0?a:b,channel:j===0?'central':'local',epoch:j===0||i<6?1:2,
    issuer:j===0?'center':b+'-local',actionId:r.id,person:r.person,action:r.action,to:r.to,region:r.region}));
  return {requests,world,ledger,cohorts,bindings,plans:[both,both,bOnly,bOnly,[],[],bOnly,bOnly],a,b};
}
export function verifyBridge() {
  const expectedUnits=[100,100,60,60,0,0,60,60];
  const expectedAssets=[[expected,expected],[expected,expected],[{},expected],[{},expected],[{},{}],[{},{}],[{},expected],[{},expected]];
  let trajectories=0,variants=0;
  for(const amp of [0,20]) for(const seed of [0,7,19]){
    for(const variant of ['base','rename-shift','reverse','resume'] as const){
      const rename=variant==='rename-shift', history=simulate(seed,amp,variant==='resume'?4:-1,rename?1200:0,rename,variant==='reverse').ledger;
      const s=scenario(history,rename?x=>'anon-'+x:undefined), rows=history.rows.map((r,i)=>{
        const reverse=variant==='reverse', req=reverse?[...s.requests].reverse():s.requests;
        const result=bridge(history,r.month,s.world,s.ledger,req,s.bindings(i),reverse?[...s.cohorts].reverse():s.cohorts,
          reverse?[...s.plans[i]].reverse():s.plans[i]);
        const moved=s.requests.map(q=>result.outcomes.find(o=>o.id===q.id)!.moved);
        assert.deepEqual(moved,expectedAssets[i]);
        assert.equal(result.assigned,expectedUnits[i]);
        assert.deepEqual(s.ledger.moved,{});
        for(const r of s.requests) for(const part of ['troops','revenue'] as const){
          const sum=Object.values(result.ledger.moved[r.region+':'+part]??{}).reduce((a,b)=>a+b,0);
          assert(sum>=0&&sum<=1000,'resource conservation');
        }
        return [result.assigned,moved];
      });
      assert.equal(rows.length,8);variants++;
    }
    trajectories++;
  }
  const h=simulate(0,0).ledger,s=scenario(h),m=h.rows[0].month,bind=s.bindings(0);
  const run=(over:Partial<{history:History;month:number;requests:Request[];bindings:Binding[];cohorts:Cohorts|null;allocations:Assignments|null;ledger:Ledger}>={})=>
    bridge(over.history??h,over.month??m,s.world,over.ledger??s.ledger,over.requests??s.requests,over.bindings??bind,
      over.cohorts===undefined?s.cohorts:over.cohorts,over.allocations===undefined?s.plans[0]:over.allocations);
  const noMove=(x:ReturnType<typeof run>)=>assert(x.outcomes.every(o=>Object.keys(o.moved).length===0));
  noMove(run({ledger:emptyLedger()}));
  noMove(run({cohorts:null}));
  assert.deepEqual(unionBounds(140,[100,100,0]),{lower:100,upper:140});
  noMove(run({allocations:[{cohort:'shared',group:s.a,units:60},{cohort:'shared',group:s.b,units:60}]}));
  noMove(run({allocations:[]}));
  noMove(run({bindings:[]}));
  const duplicate=run({bindings:[...bind,{...bind[0],actionId:'other-action'}]});
  assert.equal(duplicate.gates[0].reason,'ambiguous-source-binding');
  assert.deepEqual(duplicate.outcomes[0].moved,{});
  const wrongAction=run({bindings:bind.map(b=>({...b,action:'move-with-base'}))});
  noMove(wrongAction);
  const partial=run({ledger:{...s.ledger,rights:s.ledger.rights.filter(r=>r.kind!=='revenue')}});
  assert(partial.gates.every(d=>d.verdict==='可'));noMove(partial);
  const missingRow=run({month:m-1,allocations:[]});
  noMove(missingRow);assert(missingRow.gates.every(g=>g.reason==='no-current-row'));
  const wrongScope=structuredClone(h);wrongScope.grants[0].region='other';
  const wrongScopeResult=run({history:wrongScope});
  assert.deepEqual(wrongScopeResult.gates[0],decision('不可','scope-mismatch'));
  assert.deepEqual(wrongScopeResult.outcomes.map(o=>o.moved),[{},expected]);
  const wrongSource=run({bindings:[{...bind[0],issuer:'other'},bind[1]]});
  assert.deepEqual(wrongSource.gates[0],decision('不可','source-mismatch'));
  assert.deepEqual(wrongSource.outcomes.map(o=>o.moved),[{},expected]);
  const multiBind=run({bindings:[...bind,bind[0]]});
  assert.deepEqual(multiBind.gates[0],decision('不明','ambiguous-binding'));
  assert.deepEqual(multiBind.outcomes.map(o=>o.moved),[{},expected]);
  noMove(run({bindings:bind.map(b=>({...b,to:'other'}))}));
  noMove(run({bindings:bind.map(b=>({...b,group:'other'}))}));
  const expired=structuredClone(h);for(const e of expired.events)if(e.kind==='request')e.request.expires=m-1;
  noMove(run({history:expired}));
  // Keep a different channel able to supply participation (50 units
  // each). The action's particular consent, not resource availability,
  // must stop the transfer. These are synthetic counterfactual rows.
  for(const [reason,verdict,mapped] of [['unresolved','不明','unanswered'],
    ['refused','不可','refused'],['conflicting-replies','不明','conflicting-evidence']] as const) {
    const history=structuredClone(h);
    history.rows[0].groups[0].central={allowed:false,reason};
    history.rows[0].groups[0].local={allowed:true,reason:'assented'};
    history.rows[0].groups[1].local={allowed:false,reason};
    history.rows[0].groups[1].central={allowed:true,reason:'assented'};
    const x=run({history});assert.equal(x.assigned,100);
    assert(x.gates.every(g=>g.verdict===verdict && g.reason===mapped));noMove(x);
  }
  // Two independently authorized actions ask to use ONE group's explicit
  // allocation. Prevent assigning its same 50 units to both.
  const groupHistory=structuredClone(h), sourceEvent=groupHistory.events.find(e=>e.kind==='request'&&e.request.id===bind[0].source)!;
  assert(sourceEvent.kind==='request');
  groupHistory.events.push({...sourceEvent,id:'synthetic-local-action-event',request:{...sourceEvent.request,
    id:'synthetic-local-action',channel:'local',issuer:s.a+'-local'}});
  groupHistory.rows[0].groups[0].local={allowed:true,reason:'assented'};
  const groupReq=[s.requests[0],{...s.requests[1],region:s.requests[0].region}];
  const groupBind=[bind[0],{...bind[1],source:'synthetic-local-action',group:s.a,channel:'local' as const,
     issuer:s.a+'-local',region:groupReq[1].region}];
  const groupWorld=structuredClone(s.world);groupWorld.regions[groupReq[0].region].resource_bases=[groupReq[0].person,groupReq[1].person];
  const groupLedger={...s.ledger,rights:s.ledger.rights.map(r=>r.region===s.requests[1].region?{...r,region:groupReq[0].region}:r)};
  const groupDouble=bridge(groupHistory,m,groupWorld,groupLedger,groupReq,groupBind,s.cohorts,s.plans[0]);
  assert.equal(groupDouble.assigned,100);
  assert(groupDouble.gates.every(g=>g.reason==='ambiguous-action-allocation'));noMove(groupDouble);
  for(let n=0;n<2;n++){
    const single=bridge(groupHistory,m,groupWorld,groupLedger,[groupReq[n]],[groupBind[n]],s.cohorts,s.plans[0]);
    assert.deepEqual(single.outcomes[0].moved,expected);
  }
  const withdrawn=run({month:h.rows[2].month,allocations:s.plans[2]});assert.equal(withdrawn.gates[0].reason,'old-request');
  const replaced=run({month:h.rows[6].month,allocations:s.plans[6]});assert.equal(replaced.gates[1].reason,'scope-changed');
  // Both distinct requests have their own source assent and non-overlapping
  // asset pools, but the same observed person/from/to/month. Do not decide
  // which proposal was accepted using the group or request ID.
  const doubleRequests=[s.requests[0],{...s.requests[1],person:s.requests[0].person,to:s.requests[0].to}];
  const doubleBindings=[bind[0],{...bind[1],person:doubleRequests[1].person,to:doubleRequests[1].to}];
  const doubleWorld=structuredClone(s.world);
  doubleWorld.regions[doubleRequests[1].region].resource_bases=[doubleRequests[1].person];
  const doubleLedger={...s.ledger,rights:s.ledger.rights.map(r=>r.region===doubleRequests[1].region?{...r,holder:doubleRequests[1].person}:r)};
  const ambiguous=bridge(h,m,doubleWorld,doubleLedger,doubleRequests,doubleBindings,s.cohorts,s.plans[0]);
  assert(ambiguous.gates.every(g=>g.reason==='ambiguous-move-event'));noMove(ambiguous);
  for(let n=0;n<2;n++){
    const explicit=bridge(h,m,doubleWorld,doubleLedger,doubleRequests,doubleBindings,s.cohorts,s.plans[0],[doubleRequests[n].id]);
    assert.deepEqual(explicit.outcomes.map(o=>o.moved),n===0?[expected,{}]:[{},expected]);
    assert.equal(explicit.outcomes[1-n].status,'not-adopted');
    assert.equal(explicit.events[0].request,doubleRequests[n].id);
  }
  assert.throws(()=>bridge(h,m,doubleWorld,doubleLedger,doubleRequests,doubleBindings,s.cohorts,s.plans[0],doubleRequests.map(r=>r.id)),/invalid accepted actions/);
  const once=run(), twice=settle(once.before,once.after,JSON.parse(JSON.stringify(once.ledger)),once.judged,once.events,m);
  assert(twice.outcomes.every(o=>o.status==='already-done'));assert.deepEqual(twice.ledger,once.ledger);
  const personal=run({requests:s.requests.map(r=>({...r,action:'move-with-base',rights:{}})),bindings:[],cohorts:null});
  assert(personal.after.persons[s.requests[0].person].faction===s.requests[0].to);
  assert(personal.gates.every(d=>d.verdict==='対象外'));noMove(personal);
  return {trajectories,variants,monthCases:variants*8,expectedUnits,expectedAssets,boundaryChecks:25, additionalPositiveControls:4};
}
export function main(){console.log(JSON.stringify(verifyBridge(),null,2));}
