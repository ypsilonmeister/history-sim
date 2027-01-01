/** 月末観測のみ。実際の成立時点の同盟点は既存 probe で別取。 */
import { RULE_VERSION, IncidentConfig, type State, type Relation } from '../src/engine/incident/index.ts';
import { allianceTerms, hasHouseBridge } from '../src/engine/incident/repertoire.ts';
import type { AllianceProbeEvent } from '../src/engine/incident/probes.ts';
import { monthLabel } from '../src/engine/integration/text.ts';
import { scoreNationalPoint } from './sweep-params.ts';

type Pair = [string,string];
type Kind = 'alliance'|'mutual_peace';
type Observation = { month: number; pair: Pair; kind: Kind; enemies: [string[],string[]]; conflicts: string[]; heads: (string|null)[]; terms: ReturnType<typeof allianceTerms>[] };
type Episode = { first: Observation; prior: Observation|null; initial: boolean; samples: Observation[]; end: number|null };
const key = (o: Observation) => JSON.stringify([o.pair,o.kind]);
const enemy = (k: string) => k === 'war' || k === 'hostile';
const friend = (k: string) => k === 'alliance' || k === 'subordinate';
const other = (r: Relation, a: string): string|undefined => r.between.includes(a) ? r.between.find(x=>x!==a) : undefined;
export function observePair(s: State, month: number, pair: Pair, kind: Kind, cfg: IncidentConfig): Observation {
  const enemies = pair.map(a=>s.relations.flatMap(r=>{
    const b=other(r,a); return b && !pair.includes(b) && s.factions[b]?.exists && enemy(r.kind) ? [b] : [];
  }).sort()) as [string[],string[]];
  const friends = pair.map(a=>new Set(s.relations.flatMap(r=>{
    const b=other(r,a); return b && !pair.includes(b) && s.factions[b]?.exists && friend(r.kind) ? [b] : [];
  })));
  const conflicts = pair.flatMap((a,i)=>enemies[i].filter(b=>friends[1-i].has(b)).map(b=>a+':'+b)).sort();
  return {month,pair,kind,enemies,conflicts,heads:pair.map(a=>s.factions[a]?.head??null),
    terms:pair.map((a,i)=>allianceTerms(s,cfg,a,pair[1-i]))};
}
export function episodes(frames: Observation[][], initialKeys: Set<string>, prior: (o: Observation)=>Observation|null, months: number[]): Episode[] {
  const all: Episode[] = [], active=new Map<string,Episode>();
  frames.forEach((frame,i)=>{
    const present=new Set(frame.map(key));
    for(const [k,e] of active) if(!present.has(k)){e.end=months[i];active.delete(k);}
    for(const o of frame){
      const k=key(o);
      let e=active.get(k);
      if(!e){e={first:o,prior:prior(o),initial:i===0&&initialKeys.has(k),samples:[],end:null};active.set(k,e);all.push(e);}
      e.samples.push(o);
    }
  });
  return all;
}
export function summarize(e: Episode) {
  const initial=e.first.enemies;
  const common=initial[0].filter(x=>initial[1].includes(x));
  const lostCommon=(o: Observation)=>common.length>0 && common.every(x=>!o.enemies[0].includes(x)||!o.enemies[1].includes(x));
  const lostSide=(o: Observation,i: number)=>initial[i].length>0 && initial[i].every(x=>!o.enemies[i].includes(x));
  const firstWhen=(fn:(o:Observation)=>boolean)=>e.samples.find(fn)?.month??null;
  return {pair:e.first.pair,kind:e.first.kind,initial:e.initial,start:e.first.month,end:e.end,months:e.samples.length,
    prior:e.prior,first:e.first,last:e.samples.at(-1),
    lostCommon:firstWhen(lostCommon),lostSide: [0,1].map(i=>firstWhen(o=>lostSide(o,i))),
    returningSide:[0,1].map(i=>{const loss=firstWhen(o=>lostSide(o,i));return firstWhen(o=>loss!==null&&o.month>loss&&!lostSide(o,i));}),
    newConflict:firstWhen(o=>o.conflicts.some(c=>!e.first.conflicts.includes(c))),
    headChanged:firstWhen(o=>o.heads.some((h,i)=>h!==e.first.heads[i])),
    lostMotive:[0,1].map(i=>firstWhen(o=>(e.first.terms[i].common_enemy||e.first.terms[i].adjacent_threat)&&!o.terms[i].common_enemy&&!o.terms[i].adjacent_threat))};
}
export function main(){
  const probes: AllianceProbeEvent[]=[];
  const {def,run,config,summary,rows,facts,assignments}=scoreNationalPoint({},engine=>engine.ctx.allianceProbe=p=>{if(p.formed)probes.push(p);});
  const cfg=new IncidentConfig(config);
  const months=Object.keys(run.seriesStates).map(Number).sort((a,b)=>a-b);
  const snap=(m:number)=>run.timeline.getStateAtMonth(m);
  function frame(s:State,m:number):Observation[]{
    return s.relations.flatMap(r=>{
      const kind=r.kind==='alliance'?'alliance':r.kind==='truce'&&r.mutual_peace?'mutual_peace':null;
      if(!kind||r.between.length!==2)return [];
      const pair=[...r.between].sort() as Pair;
      return [observePair(s,m,pair,kind,cfg)];
    }).sort((a,b)=>key(a).localeCompare(key(b)));
  }
  const frames=months.map(m=>frame(snap(m),m));
  const initialKeys=new Set(frame(def.world,months[0]-1).map(key));
  const all=episodes(frames,initialKeys,o=>observePair(o.month===months[0]?def.world:snap(o.month-1),o.month-1,o.pair,o.kind,cfg),months);
  const result=all.map(e=>{
    const s=summarize(e);
    return {...s,formationProbes:probes.filter(p=>p.month===s.start&&s.pair.includes(p.proposer)&&s.pair.includes(p.target)),
      relatedEvents:run.chronicle.filter(c=>Array.isArray(c.roles.factions)&&c.roles.factions.length===2&&s.pair.every(f=>(c.roles.factions as string[]).includes(f))
        &&(c.month_index===s.start||c.month_index===s.end)&&['alliance_formed','alliance_dissolved','alliance_broken','relation_changed'].includes(c.kind))
        .map(c=>({month:c.month_index,kind:c.kind,outcome:c.outcome,roles:c.roles}))};
  });
  const count=(subset:typeof result)=>({n:subset.length,ended:subset.filter(e=>e.end!==null).length,
    lostCommon:subset.filter(e=>e.lostCommon!==null).length,lostSide:subset.filter(e=>e.lostSide.some(x=>x!==null)).length,
    lossReturned:subset.filter(e=>e.returningSide.some(x=>x!==null)).length,newConflict:subset.filter(e=>e.newConflict!==null).length,
    lostMotive:subset.filter(e=>e.lostMotive.some(x=>x!==null)).length,headChanged:subset.filter(e=>e.headChanged!==null).length});
  const groups=Object.fromEntries((['alliance','mutual_peace'] as const).flatMap(k=>[true,false].flatMap(i=>[true,false].map(ended=>[`${k}:${i?'initial':'dynamic'}:${ended?'ended':'censored'}`,count(result.filter(e=>e.kind===k&&e.initial===i&&(e.end!==null)===ended))]))));
  const focus=result.filter(e=>['azai/oda','matsudaira/takeda'].includes(e.pair.join('/')));
  // State transitions only; these pairs are report selectors, not engine rules.
  const triads=[['azai','oda','asakura'],['matsudaira','takeda','imagawa'],['matsudaira','oda','imagawa']];
  const triadChanges=triads.map(([a,b,c])=>{
    let prev='';
    return {triad:[a,b,c],changes:months.flatMap(m=>{
      const s=snap(m);
      const relations=[[a,b],[a,c],[b,c]].map(([x,y])=>s.relations.find(r=>r.between.includes(x)&&r.between.includes(y))?.kind??null);
      const value={relations,exists:[a,b,c].map(f=>s.factions[f]?.exists??false),heads:[a,b,c].map(f=>s.factions[f]?.head??null),
        bridges:[[a,c],[b,c]].map(([x,y])=>hasHouseBridge(s,x,y,m))};
      const k=JSON.stringify(value); if(k===prev)return []; prev=k; return [{month:monthLabel(m),...value}];
    })};
  });
  console.log(JSON.stringify({rule:RULE_VERSION,period:months.map(monthLabel).filter((_,i)=>i===0||i===months.length-1),summary,
    spine:rows.filter(r=>r.status==='合格（発生）').map(r=>r.id),facts:Object.keys(facts).filter(k=>facts[k]),trace:Object.keys(assignments).filter(k=>assignments[k].passed),groups,focus,triadChanges,episodes:result},null,2));
}
