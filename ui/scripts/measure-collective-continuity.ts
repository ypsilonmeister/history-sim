/** #102: identity-neutral collective continuity toy model, not an engine rule.
 * Run: node scripts/run-ts.mjs scripts/measure-collective-continuity.ts
 */
import assert from 'node:assert/strict';
import nationalData from '@data/national/world_1560.json';
import { IncidentConfig, IncidentEngine, canonicalStateHash, type State } from '../src/engine/incident/index.ts';
import { houseCohesion, regionHoldings } from '../src/engine/incident/authority.ts';

export type Group = { id: string; members: number; eligible: number; centralShare: number; capacity: number };
export type Availability = { central: boolean; local: boolean };
type Phase = 'active' | 'inactive';
export type Status = { phase: Phase; streak: number };
export type Output = { available: number; coordinated: number; status: Status };
export type Policy = { threshold: number; delay: number };
const integer = (n: number) => Number.isSafeInteger(n) && n >= 0;
export const initial = (): Status => ({phase: 'inactive', streak: 0});

// Eligible units are disjoint from ineligible membership. The central and local
// relationships partition eligible units in this toy model; no double counting.
// Neither the capacity nor the threshold is a historical troop estimate.
export function step(g: Group, a: Availability, s: Status, p: Policy): Output {
  if (![g.members, g.eligible, g.centralShare, g.capacity, p.threshold, p.delay, s.streak].every(integer)
      || g.eligible > g.members || g.centralShare > 100 || p.threshold < 1 || p.delay < 1
      || s.streak >= p.delay) throw Error('invalid input');
  const central = Math.floor(g.eligible * g.centralShare / 100);
  const local = g.eligible - central;
  const available = Number(a.central) * central + Number(a.local) * local;
  const coordinated = Math.min(available, g.capacity);
  const desired: Phase = coordinated >= p.threshold ? 'active' : 'inactive';
  const streak = desired === s.phase ? 0 : s.streak + 1;
  const status: Status = streak === p.delay ? {phase: desired, streak: 0} : {phase: s.phase, streak};
  return {available, coordinated, status};
}

function simulate(groups: Group[], timeline: Availability[][], p: Policy, startMonth = 0) {
  assert.equal(new Set(groups.map(g=>g.id)).size, groups.length, 'duplicate group');
  let statuses = groups.map(initial);
  return timeline.map((avail, i) => {
    assert.equal(avail.length, groups.length);
    const outputs = groups.map((g,j)=>step(g, avail[j], statuses[j], p));
    statuses = outputs.map(o=>o.status);
    return {month:startMonth+i, groups:outputs.map((o,j)=>({id:groups[j].id,...o})),
      membership:groups.reduce((n,g)=>n+g.members,0),
      support:outputs.reduce((n,o)=>n+o.coordinated,0),
      active:statuses.filter(s=>s.phase==='active').length};
  });
}
const yes = {central:true,local:true}, centralOff = {central:false,local:true}, bothOff = {central:false,local:false};
const group = (id:string, centralShare:number, eligible=80, capacity=60):Group=>({id,members:100,eligible,centralShare,capacity});
const scenario = (a:Availability,b:Availability,n:number)=>Array.from({length:n},()=>[a,b]);
const monthStates = (rows:ReturnType<typeof simulate>)=>rows.map(r=>[r.support,r.active,r.membership]);
function auditNational() {
  const cfg = new IncidentConfig({});
  const e = new IncidentEngine(nationalData as unknown as State, {config:cfg});
  const before = canonicalStateHash(e.state);
  const regions = Object.entries(e.state.regions);
  const factions = Object.entries(e.state.factions);
  const data = {regions:regions.length, factions:factions.length,
    withController:regions.filter(([,r])=>r.controller!==null).length,
    withHolder:regions.filter(([,r])=>r.resource_holder!=null).length,
    withBases:regions.filter(([,r])=>(r.resource_bases?.length??0)>0).length,
    withKnownShare:0, knownBounds:0, uncertainBounds:0, unknownBounds:0};
  for (const [rid,r] of regions) {
    const head=r.controller?e.state.factions[r.controller]?.head:null;
    if (head && regionHoldings(r,rid,head,cfg.ATTESTED_BASE_PERCENT).unknown < 100) data.withKnownShare++;
  }
  for (const [fid] of factions) {
    const c=houseCohesion(e.state,cfg,fid);
    if (!c) data.unknownBounds++;
    else if(c.lower===c.upper) data.knownBounds++;
    else data.uncertainBounds++;
  }
  assert.equal(canonicalStateHash(e.state),before,'read-only audit must not alter national state');
  return data;
}

export function main() {
  const p={threshold:30, delay:2};
  const trajectory=[...scenario(yes,yes,2),...scenario(centralOff,centralOff,3),
    ...scenario(bothOff,bothOff,2),...scenario(yes,yes,2)];
  const centralized=simulate([group('a',100),group('b',100)],trajectory,p);
  const mixed=simulate([group('a',100),group('b',0)],trajectory,p);
  assert.deepEqual(monthStates(centralized),[[120,0,200],[120,2,200],[0,2,200],[0,0,200],[0,0,200],[0,0,200],[0,0,200],[120,0,200],[120,2,200]]);
  assert.deepEqual(monthStates(mixed),[[120,0,200],[120,2,200],[60,2,200],[60,1,200],[60,1,200],[0,1,200],[0,0,200],[120,0,200],[120,2,200]]);
  // Equal aggregate support, unequal organizational continuity.
  const spread=simulate([group('a',50,80,100),group('b',50,80,100)],trajectory,{threshold:50,delay:2});
  const concentrated=simulate([group('a',100,80,100),group('b',0,80,100)],trajectory,{threshold:50,delay:2});
  assert.equal(spread[3].support,concentrated[3].support);
  assert.deepEqual([spread[3].active,concentrated[3].active],[0,1]);
  // No new historical conditions, names, random numbers or region IDs.
  let cases=0, viableStart=0, lostAll=0, partial=0, retainedAll=0, recovered=0;
  let equalAggregateCounterexamples=0;
  for(const shareA of [0,25,50,75,100])for(const shareB of [0,25,50,75,100])
    for(const eligible of [20,50,80])for(const capacity of [20,50,100])
      for(const threshold of [10,30,50])for(const delay of [1,2,3]){
        const policy={threshold,delay};
        const groups=[group('a',shareA,eligible,capacity),group('b',shareB,eligible,capacity)];
        const t=[...scenario(yes,yes,delay),...scenario(centralOff,centralOff,delay),
          ...scenario(bothOff,bothOff,delay),...scenario(yes,yes,delay)];
        const r=simulate(groups,t,policy);
        assert.deepEqual(r,simulate(groups,t,policy),'deterministic replay');
        const renamed=simulate(groups.map((g,i)=>({...g,id:'anon'+i})),t,policy,1200);
        assert.deepEqual(monthStates(r),monthStates(renamed),'identity/calendar independence');
        const swapped=simulate([...groups].reverse(),t.map(x=>[...x].reverse()),policy);
        assert.deepEqual(monthStates(r),monthStates(swapped),'order independence');
        for(const row of r) for(const [i,o] of row.groups.entries()){
          assert(o.coordinated>=0&&o.coordinated<=o.available&&o.available<=groups[i].eligible);
          assert(o.coordinated<=groups[i].capacity);
        }
        assert(r.every(x=>x.membership===200),'withdrawal must not erase members');
        assert.equal(r[3*delay-1].active,0,'both connections unavailable for delay');
        assert.equal(r.at(-1)!.active,r[delay-1].active,'restoration of the same conditions');
        cases++;
        if(r[delay-1].active===2){
          viableStart++;
          const after=r[2*delay-1].active;
          if(after===0)lostAll++;else if(after===1)partial++;else retainedAll++;
          if(r.at(-1)!.active===2)recovered++;
        }
        // Check equal support contrast against its symmetric, equal total local share
        // counterpart only when the divided integer share matches exactly.
        if((shareA+shareB)%2===0){
          const equalShare=(shareA+shareB)/2;
          const q=simulate([group('a',equalShare,eligible,capacity),group('b',equalShare,eligible,capacity)],t,policy);
          const after=r[2*delay-1],other=q[2*delay-1];
          if(after.support===other.support&&after.active!==other.active)equalAggregateCounterexamples++;
        }
      }
  assert.equal(viableStart,lostAll+partial+retainedAll);
  // A transient interruption does not erase an active group, and restoration
  // resets the consecutive-month counter. Local withdrawal is independent.
  const pulse=simulate([group('a',100),group('b',0)],
    [...scenario(yes,yes,2),...scenario(centralOff,yes,1),...scenario(yes,yes,1),
     ...scenario(yes,{central:true,local:false},2)],p);
  assert.deepEqual(pulse.map(r=>r.active),[0,2,2,2,2,1]);
  const initialOutput=step(group('a',100),yes,initial(),p);
  const restoredStatus=JSON.parse(JSON.stringify(initialOutput.status)) as Status;
  assert.deepEqual(step(group('a',100),yes,restoredStatus,p),
    step(group('a',100),yes,initialOutput.status,p),'serialized state resumes exactly');
  // No support and membership alone do not activate; invalid inputs fail closed.
  assert.equal(step(group('a',0,0),yes,initial(),{threshold:1,delay:1}).status.phase,'inactive');
  assert.throws(()=>step(group('a',101),yes,initial(),p),/invalid/);
  console.log(JSON.stringify({trajectories:{centralized:monthStates(centralized),mixed:monthStates(mixed),
    equalAggregate:{support:spread[3].support,spreadActive:spread[3].active,concentratedActive:concentrated[3].active}},
    sweep:{cases,viableStart,lostAll,partial,retainedAll,recovered,equalAggregateCounterexamples},
    nationalReadOnly:auditNational()},null,2));
}
