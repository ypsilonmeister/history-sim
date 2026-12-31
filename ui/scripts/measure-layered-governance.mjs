/**
 * #102: an isolated representation experiment, not an engine module.
 * No historical actor is assigned a capability or numeric budget here.
 * Reproduce: node scripts/measure-layered-governance.mjs
 */
import assert from 'node:assert/strict';

const ACTORS = ['A', 'B', 'C'];
const AXES = ['dues', 'civic', 'norm'];
const VILLAGES = ['v1', 'v2'];
const fiscalCycle = 1;

// One independently attested, exclusive grant per (axis, scope) in this experiment.
// Absent, uncertain, or conflicting grants are unknown, not a negative historical fact.
function authority(grants, axis, scope, actor) {
  const matching = grants.filter(g => g.axis === axis && g.scope === scope);
  if (matching.length !== 1 || matching[0].holder === null) return 'unknown';
  return matching[0].holder === actor ? 'allow' : 'deny';
}

function claimsOf(holders) {
  return AXES.map((axis,i)=>({axis,scope:'v1',holder:holders[i]}));
}

// Benchmark: a single-controller proxy grants all three actions to the controller.
// This is a projection for comparison, NOT the behavior of the existing engine.
function proxyPermission(controller, actor) {
  return controller === null ? 'unknown' : controller === actor ? 'allow' : 'deny';
}
let assignments = 0, exactSingle = 0, exactLayered = 0;
let bestFalsePositive = 0, bestFalseNegative = 0, nullUnresolved = 0;
const errorsByMultiplicity = {};
for (const d of ACTORS) for (const c of ACTORS) for (const n of ACTORS) {
  const holders = [d,c,n];
  const grants = claimsOf(holders);
  const truth = AXES.flatMap((axis,i)=>ACTORS.map(actor=>({axis,actor,yes:actor===holders[i]})));
  const layered = truth.filter(x=>(authority(grants,x.axis,'v1',x.actor)==='allow') !== x.yes);
  assert.equal(layered.length,0);
  exactLayered++;
  nullUnresolved+=truth.filter(x=>proxyPermission(null,x.actor)==='unknown').length;
  const counts = ACTORS.map(controller=>{
    const fp=truth.filter(x=>proxyPermission(controller,x.actor)==='allow'&&!x.yes).length;
    const fn=truth.filter(x=>proxyPermission(controller,x.actor)!=='allow'&&x.yes).length;
    return {fp,fn};
  }).sort((a,b)=>(a.fp+a.fn)-(b.fp+b.fn));
  const best=counts[0];
  if(best.fp+best.fn===0)exactSingle++;
  bestFalsePositive+=best.fp;bestFalseNegative+=best.fn;
  const multiplicity=new Set(holders).size;
  const row=errorsByMultiplicity[multiplicity]??={worlds:0,errors:0};
  row.worlds++;row.errors+=best.fp+best.fn;assignments++;
}
assert.equal(assignments,27);
assert.equal(exactSingle,3);
assert.equal(exactLayered,27);
assert.equal(nullUnresolved,243);

// A norm may elicit a decision; it does not transfer goods.
// Collective contributions depend on an independent, scoped assent, not merely membership.
function contribution(grants, scope, actor, assent, request, available) {
  if (!Number.isSafeInteger(request) || request<0 || !Number.isSafeInteger(available) || available<0)
    return {status:'invalid',amount:0};
  const verdict=authority(grants,'civic',scope,actor);
  if(verdict!=='allow')return {status:verdict,amount:0};
  if(assent===null)return {status:'unknown',amount:0};
  if(assent===false)return {status:'deny',amount:0};
  if(request>available)return {status:'insufficient',amount:0};
  return {status:'allow',amount:request};
}
const villageGrants = [
  {axis:'dues',scope:'r1',holder:'A'},
  {axis:'dues',scope:'r2',holder:'A'},
  {axis:'dues',scope:'r3',holder:'B'},
  {axis:'civic',scope:'v1',holder:'B'},
  {axis:'civic',scope:'v2',holder:'C'},
  {axis:'norm',scope:'v1',holder:'C'},
  {axis:'norm',scope:'v2',holder:'C'},
];
const assentRows=[];
for(const a of [false,null,true])for(const b of [false,null,true]){
  const left=contribution(villageGrants,'v1','B',a,2,5);
  const right=contribution(villageGrants,'v2','C',b,2,5);
  const amount=left.amount+right.amount;
  assert.equal(amount,(a===true?2:0)+(b===true?2:0));
  // Scope matters even for a leader that holds the same kind of grant elsewhere.
  assert.equal(contribution(villageGrants,'v1','C',true,2,5).amount,0);
  assentRows.push({v1:a,v2:b,amount,unresolved:[left.status,right.status].filter(v=>v==='unknown').length});
}
assert.equal(authority(villageGrants,'dues','r1','C'),'deny');
assert.equal(authority(villageGrants,'norm','v1','C'),'allow');
assert.equal(authority(villageGrants,'dues','r4','A'),'unknown');
assert.equal(authority([...villageGrants,{axis:'dues',scope:'r1',holder:'B'}],'dues','r1','A'),'unknown');
assert.equal(contribution(villageGrants,'v1','B',true,6,5).status,'insufficient');

// Exact claim/cycle identity prevents paying twice, even if a different institution
// asks for the same claim. Claims and available goods are distinct; no new goods
// are created and no disputed or underfunded batch is silently prioritized.
function settle(state, grants, requests) {
  const next=structuredClone(state);
  const seen=new Set();
  const totals={};
  for(const r of requests){
    const key=JSON.stringify([r.claim,r.cycle]);
    if(seen.has(key)||next.paid.includes(key))return {status:'duplicate',state};
    seen.add(key);
    if(r.cycle!==fiscalCycle||!Number.isSafeInteger(r.amount)||r.amount<0||
       !Object.hasOwn(next.available,r.scope)||!Object.hasOwn(next.received,r.actor))
      return {status:'invalid',state};
    const claim=next.claims[r.claim];
    if(!claim||claim.scope!==r.scope||claim.amount!==r.amount)return {status:'unknown-claim',state};
    const verdict=authority(grants,'dues',r.claim,r.actor);
    if(verdict!=='allow')return {status:verdict,state};
    totals[r.scope]=(totals[r.scope]??0)+r.amount;
    if(!Number.isSafeInteger(totals[r.scope]))return {status:'invalid',state};
  }
  if(Object.entries(totals).some(([scope,amount])=>amount>next.available[scope]))
    return {status:'insufficient',state};
  for(const r of [...requests].sort((x,y)=>x.claim.localeCompare(y.claim))){
    next.available[r.scope]-=r.amount;
    next.received[r.actor]+=r.amount;
    next.paid.push(JSON.stringify([r.claim,r.cycle]));
  }
  return {status:'settled',state:next};
}
const total=s=>Object.values(s.available).reduce((a,b)=>a+b,0)+Object.values(s.received).reduce((a,b)=>a+b,0);
const initial={
  available:{v1:5,v2:5},received:{A:0,B:0,C:0},paid:[],
  claims:{r1:{scope:'v1',amount:3},r2:{scope:'v2',amount:4},r3:{scope:'v1',amount:3}},
};
const r1={claim:'r1',scope:'v1',actor:'A',amount:3,cycle:1};
const r2={claim:'r2',scope:'v2',actor:'A',amount:4,cycle:1};
const r3={claim:'r3',scope:'v1',actor:'B',amount:3,cycle:1};
const settled=settle(initial,villageGrants,[r1,r2]);
assert.equal(settled.status,'settled');
assert.deepEqual(settled.state.available,{v1:2,v2:1});
assert.deepEqual(settled.state.received,{A:7,B:0,C:0});
assert.equal(total(settled.state),total(initial));
assert.deepEqual(settle(initial,villageGrants,[r2,r1]),settled);
assert.deepEqual(settle(settled.state,villageGrants,[r1]),{status:'duplicate',state:settled.state});
assert.deepEqual(settle(initial,villageGrants,[r1,r1]),{status:'duplicate',state:initial});
assert.deepEqual(settle(initial,villageGrants,[r1,r3]),{status:'insufficient',state:initial});
const mixedRights={...initial,available:{v1:6,v2:5}};
const mixed=settle(mixedRights,villageGrants,[r1,r3]);
assert.equal(mixed.status,'settled');
assert.deepEqual(mixed.state.received,{A:3,B:3,C:0});
assert.equal(mixed.state.available.v1,0);
assert.equal(total(mixed.state),total(mixedRights));
assert.deepEqual(settle(mixedRights,villageGrants,[r1,{...r3,actor:'A'}]),{status:'deny',state:mixedRights});
assert.deepEqual(settle(initial,villageGrants,[{...r1,actor:'C'}]),{status:'deny',state:initial});
assert.deepEqual(settle(initial,villageGrants,[{...r1,amount:-1}]),{status:'invalid',state:initial});
assert.deepEqual(settle(initial,villageGrants,[{...r1,amount:4}]),{status:'unknown-claim',state:initial});

// Replace the civic decision-maker or norm holder without transferring rights.
const transferred=villageGrants.map(g=>g.axis==='civic'&&g.scope==='v1'?{...g,holder:'C'}:g);
assert.deepEqual(settle(initial,transferred,[r1,r2]),settled);
assert.equal(contribution(transferred,'v1','B',true,2,5).status,'deny');
assert.equal(contribution(transferred,'v1','C',true,2,5).amount,2);

// Explicit change of an economic right is different from a change of norm/civic role.
// A receipt is still attached to the claim+cycle, not to a holder.
const changedRight=transferred.map(g=>g.axis==='dues'&&g.scope==='r1'?{...g,holder:'B'}:g);
assert.deepEqual(settle(settled.state,changedRight,[{...r1,actor:'B'}]),{status:'duplicate',state:settled.state});
assert.deepEqual(settle(initial,changedRight,[r1]),{status:'deny',state:initial});
assert.equal(settle(initial,changedRight,[{...r1,actor:'B'}]).state.received.B,3);

// Independent oracle for resource and receipt invariants, including zero, shortage,
// equality, alternative actor, conflicting evidence, and order of the two requests.
let settlementCases=0;
for(let available=0;available<=6;available++)for(let a=0;a<=3;a++)for(let b=0;b<=3;b++){
  for(const holder of ['A','B',null]) for(const order of [false,true]){
    const s={available:{v1:available},received:{A:0,B:0,C:0},paid:[],claims:{x:{scope:'v1',amount:a},y:{scope:'v1',amount:b}}};
    const grants=[{axis:'dues',scope:'x',holder},{axis:'dues',scope:'y',holder}];
    const req=[{claim:'x',scope:'v1',actor:'A',amount:a,cycle:1},{claim:'y',scope:'v1',actor:'A',amount:b,cycle:1}];
    const result=settle(s,grants,order?req.toReversed():req);
    const expected=holder===null?'unknown':holder!=='A'?'deny':a+b>available?'insufficient':'settled';
    assert.equal(result.status,expected);
    assert.equal(total(result.state),total(s));
    if(expected!=='settled')assert.deepEqual(result.state,s);
    else {
      assert.equal(result.state.available.v1,available-a-b);
      assert.equal(result.state.received.A,a+b);
      assert.equal(result.state.paid.length,2);
    }
    settlementCases++;
  }
}
console.log(JSON.stringify({assignments,exactSingle,exactLayered,bestFalsePositive,bestFalseNegative,nullUnresolved,errorsByMultiplicity,assentRows,settlementCases,
  example:{before:initial.available,after:settled.state.available,received:settled.state.received,
    civicTransferIncomeUnchanged:true,scopeConflict:'unknown',mixedRightsSameVillage:mixed.state.received}},null,2));
