/** Compare two national input JSON files under the same current engine without altering production data. Usage: node scripts/run-ts.mjs scripts/measure-background-expansion.ts OLD NEW C(0/1) OUTPUT. */
import {readFileSync,writeFileSync} from 'node:fs';
import {worlds} from '../src/data/worlds.ts';
import {IncidentConfig,type State} from '../src/engine/incident/index.ts';
import {runWithNaming} from '../src/engine/integration/runner.ts';
import {observe} from '../src/spine/observe.ts';
import {score} from '../src/spine/score.ts';
import {assignTargets} from '../src/engine/integration/trace.ts';
import {checkReferenceFacts} from '../src/engine/integration/referenceFacts.ts';
import {controlReversalDiagnostics} from '../src/spine/controlReversals.ts';
export async function main([oldPath,newPath,flag,out]:string[]) {
 const def=worlds().national_1560;
 const old=JSON.parse(readFileSync(oldPath,'utf8')) as State, cur=JSON.parse(readFileSync(newPath,'utf8')) as State;
 const run=(w:State)=>runWithNaming(w,{amplitude:0,worldSeed:0,captureEveryMonth:true,registry:def.registry,config:new IncidentConfig({PROVISIONAL_VACANCY_CLOSED:+flag,ROUTE_PASSAGE_ENABLED:0})});
 const a=run(old),b=run(cur);const diffs:Record<string,number>={};
 for(let m=a.first;m<=a.last;m++)for(const id of Object.keys(old.regions))if(a.seriesStates[m].regions[id].controller!==b.seriesStates[m].regions[id].controller)diffs[id]=(diffs[id]??0)+1;
 const headDiff: Record<string,number> = {}, aliveDiff: Record<string,number> = {};
 for(let m=a.first;m<=a.last;m++){
  for(const id of Object.keys(old.factions))if(a.seriesStates[m].factions[id].head!==b.seriesStates[m].factions[id].head)headDiff[id]=(headDiff[id]??0)+1;
  for(const id of Object.keys(old.persons))if(a.seriesStates[m].persons[id].alive!==b.seriesStates[m].persons[id].alive)aliveDiff[id]=(aliveDiff[id]??0)+1;
 }
 const rs=[];
 for(const [name,r,w] of [['old',a,old],['new',b,cur]] as const){
  const facts=checkReferenceFacts(r.chronicle,def.reference,m=>r.timeline.getStateAtMonth(m));
  const o=observe(r,assignTargets(r,def.traceTargets),facts,def.traceTargets),s=score(o), rev=controlReversalDiagnostics(o,Object.keys(w.regions),s.rows.flatMap(r=>r.signals));
  rs.push({name,score:s.summary,passed:s.rows.filter(x=>x.status==='合格（発生）').map(x=>x.id),reversals:rev.returns,short:rev.shortReturns,chronicle:r.chronicle.length});
 }
 writeFileSync(out,JSON.stringify({flag:+flag,oldPath,newPath,rs,diffs,headDiff,aliveDiff},null,2)+'\n');
}
