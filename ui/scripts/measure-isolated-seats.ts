/** #421. Counterfactual input copies only; projected links are sensitivity bounds, not geographic routes.
 * cd ui && node scripts/run-ts.mjs scripts/measure-isolated-seats.ts [amplitude seed]
 */
import assert from 'node:assert/strict';
import { worlds } from '../src/data/worlds.ts';
import { IncidentConfig, validateInvariants } from '../src/engine/incident/index.ts';
import { isClosedVacancy } from '../src/engine/incident/terrain.ts';
import { runWithNaming } from '../src/engine/integration/runner.ts';
import { monthLabel } from '../src/engine/integration/text.ts';
import { assignTargets } from '../src/engine/integration/trace.ts';
import { checkReferenceFacts } from '../src/engine/integration/referenceFacts.ts';
import { observe } from '../src/spine/observe.ts';
import { score } from '../src/spine/score.ts';
import { controlReversalDiagnostics } from '../src/spine/controlReversals.ts';

import classification from '../../scripts/map/national/province_counties.json';
const localToParent: Readonly<Record<string, string>>=classification.local_sites;
const def = worlds().national_1560;
const W = def.world;
const holder='amago', seat='hoki_kawaoka', parent='hoki';
const cfg = new IncidentConfig();
const regs=W.regions;
const closed=(id:string)=>isClosedVacancy(cfg,regs[id]);
const ids=Object.keys(regs);
const isLeaf=(id:string)=>regs[id].controller!==null && regs[id].neighbors.length===1 && closed(regs[id].neighbors[0]);
const leafIds=ids.filter(isLeaf);
function graphSummary(){
 const excluded=ids.filter(closed);
 const isolated=ids.filter(id=>!closed(id) && regs[id].controller!==null && regs[id].neighbors.every(closed));
 const components:string[][]=[];const seen=new Set<string>();
 for(const start of ids.filter(id=>!closed(id))){
  if(seen.has(start))continue;const queue=[start];seen.add(start);
  for(let i=0;i<queue.length;i++) for(const n of regs[queue[i]].neighbors)if(!closed(n)&&!seen.has(n)){seen.add(n);queue.push(n);}
  components.push(queue);
 }
 return {regions:ids.length,initialClosed:excluded.length,initialControllerNotNull:ids.filter(k=>regs[k].controller!==null).length,heldIsolated:isolated.length,heldIsolatedNoEdge:isolated.filter(k=>regs[k].neighbors.length===0).length,heldIsolatedLeafOnClosedParent:isolated.filter(isLeaf).length,heldIsolatedOther:isolated.filter(k=>regs[k].neighbors.length>0 && !isLeaf(k)),openComponentSizes:components.map(c=>c.length).sort((a,b)=>b-a)};
}
const modes=['baseline','suppress-local-holding','open-parent-only','shadow-single','shadow-all','shadow-face-only','open-all'] as const;
type Mode=typeof modes[number];
function scenario(mode:Mode){
 const w=structuredClone(W);const links:string[]=[];
 if(mode==='suppress-local-holding'){w.regions[seat].controller=null;w.regions[seat].provisional=true;}
 if(mode==='open-parent-only')delete w.regions[parent].provisional;
 if(mode==='shadow-all'||mode==='shadow-single'||mode==='shadow-face-only'){
  const pairs=new Map<string,string[]>();
  for(const a of mode==='shadow-single'?[seat]:leafIds)for(const b of regs[regs[a].neighbors[0]].neighbors){
   if(b===a||closed(b)||regs[a].neighbors.includes(b))continue;
   if(mode==='shadow-face-only' && (localToParent[a]!==regs[a].neighbors[0] || localToParent[b]!==undefined || !Object.hasOwn(classification.regions,b)))continue;
   const pair=[a,b].sort();pairs.set(pair.join('|'),pair);
  }
  for(const [key,[a,b]] of [...pairs].sort(([a],[b])=>a.localeCompare(b))){
   w.regions[a].neighbors.push(b);w.regions[b].neighbors.push(a);links.push(key);
  }
  // Preserve the source order of existing adjacency; only append new undirected pairs.
 }
 validateInvariants(w);return {w,links,config:new IncidentConfig({PROVISIONAL_VACANCY_CLOSED:mode==='open-all'?0:1})};
}
const listHeld=(s:{regions:Record<string,{controller:string|null}>},f:string)=>ids.filter(k=>s.regions[k].controller===f).sort();
function run(mode:Mode,amplitude:number,worldSeed:number){
 const {w,links,config}=scenario(mode);
 const r=runWithNaming(w,{amplitude,worldSeed,config,registry:def.registry,captureEveryMonth:true});
 assert.equal(r.invariantViolations.length,0);assert.equal(r.abortedOnInvariantViolation,false);
 const o=observe(r,assignTargets(r,def.traceTargets),checkReferenceFacts(r.chronicle,def.reference,m=>r.timeline.getStateAtMonth(m)),def.traceTargets),s=score(o);
 const rv=controlReversalDiagnostics(o,ids,s.rows.flatMap(v=>v.signals));
 let previous=listHeld(w,holder).join(',');const changes=[['initial',previous]];
 for(let m=r.first;m<=r.last;m++){
  const held=listHeld(r.seriesStates[m],holder).join(',');
  if(held!==previous){changes.push([monthLabel(m),held]);previous=held;}
 }
 const end=r.state.factions[holder];
 return {r,out:{mode,addEdges:links.length,projectedEdges:links,seatEdges:w.regions[seat].neighbors,months:r.last-r.first+1,amagoHoldingsChanges:changes,amagoExists:end.exists,amagoStatus:end.status,amagoHead:end.head,amagoLandless:end.landless??null,
   dispersals:r.chronicle.filter(e=>e.kind==='faction_dispersed'&&e.roles.faction===holder).map(e=>[monthLabel(e.month_index),e.outcome.last_region]),
   passed:s.rows.filter(x=>x.status==='合格（発生）').map(x=>x.id),summary:s.summary,reversals:rv.returns,shortReversals:rv.shortReturns,chronicle:r.chronicle.length}};
}
export async function main(args:string[]){
 const amplitude=Number(args[0]??0),seed=Number(args[1]??0);const baseline=run('baseline',amplitude,seed);const rows:unknown[]=[];
 for(const mode of modes.filter(m=>!args[2] || args[2].split(',').includes(m))){
  const t=mode==='baseline'?baseline:run(mode,amplitude,seed);
  const diff:Record<string, number>={};
  for(let m=baseline.r.first;m<=baseline.r.last;m++)for(const k of ids)if(baseline.r.seriesStates[m].regions[k].controller!==t.r.seriesStates[m].regions[k].controller)diff[k]=(diff[k]??0)+1;
  rows.push({...t.out,controllerMonthDiff:Object.values(diff).reduce((a,b)=>a+b,0),diff});
 }
 console.log(JSON.stringify({amplitude,seed,graph:graphSummary(),rows},null,2));
}
