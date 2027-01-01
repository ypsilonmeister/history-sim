/** #102: synthetic, external institutional lineage ledger; never changes engine state. */
import assert from 'node:assert/strict';
import { fromLedgerReason } from './action-permission.ts';
type Group={id:string;name:string;delegate:string;revision:number;active:boolean};
type Right={id:string;holder:string|null;units:number};
type Consent={id:string;group:string;revision:number;purpose:string;to:string;expires:number;answer:boolean|null};
type State={month:number;revision:number;groups:Group[];rights:Right[];consents:Consent[];events:string[]};
type Move={right:string;from:string|null;to:string};
type Body=
  | {kind:'replace';retire:string[];create:Group[];moves:Move[]}
  | {kind:'delegate';group:string;delegate:string}
  | {kind:'release';move:Move}
  | {kind:'consent';consent:Consent};
type Event=Body & {id:string;month:number;revision:number};
const distinct=(ids:string[])=>new Set(ids).size===ids.length;
const active=(s:State,id:string)=>s.groups.find(g=>g.id===id&&g.active);
const clone=<T>(v:T):T=>structuredClone(v);
function assertInvariant(s:State){
  assert(distinct(s.groups.map(g=>g.id))&&distinct(s.rights.map(r=>r.id))&&distinct(s.consents.map(c=>c.id)));
  assert(distinct(s.events));
  assert(s.rights.every(r=>r.holder===null||active(s,r.holder)));
  assert.equal(s.rights.reduce((a,r)=>a+r.units,0),100);
}
function apply(old:State,e:Event):State{
  if(!Number.isSafeInteger(e.month)||e.month<old.month||e.revision!==old.revision+1||old.events.includes(e.id))
    throw Error('event-order');
  const s=clone(old);
  switch(e.kind){
    case 'replace': {
      if(!e.retire.length||!e.create.length||!distinct(e.retire)||!e.retire.every(id=>active(s,id))
        ||!distinct(e.create.map(g=>g.id))||e.create.some(g=>s.groups.some(old=>old.id===g.id)||!g.active||g.revision!==1))
        throw Error('lineage');
      if(!distinct(e.moves.map(m=>m.right)))throw Error('duplicate-right');
      for(const m of e.moves){
        const r=s.rights.find(r=>r.id===m.right);
        if(!r||r.holder!==m.from||m.from===null||!e.retire.includes(m.from)||!e.create.some(g=>g.id===m.to))
          throw Error('invalid-transfer');
        r.holder=m.to;
      }
      for(const r of s.rights)if(r.holder!==null&&e.retire.includes(r.holder))r.holder=null;
      for(const g of s.groups)if(e.retire.includes(g.id))g.active=false;
      s.groups.push(...clone(e.create));break;
    }
    case 'delegate': {
      const g=active(s,e.group);
      if(!g||g.delegate===e.delegate)throw Error('invalid-delegate');
      g.delegate=e.delegate;g.revision++;break;
    }
    case 'release':{
      const m=e.move,r=s.rights.find(r=>r.id===m.right);
      if(!r||m.from!==null||r.holder!==null||!active(s,m.to))throw Error('invalid-release');
      r.holder=m.to;break;
    }
    case 'consent': {
      const c=e.consent,g=active(s,c.group);
      if(!g||c.revision!==g.revision||!Number.isSafeInteger(c.expires)||c.expires<e.month||s.consents.some(v=>v.id===c.id))
        throw Error('invalid-consent');
      s.consents.push(clone(c));break;
    }
  }
  s.month=e.month;s.revision=e.revision;s.events.push(e.id);
  assertInvariant(s);return s;
}
function decision(s:State,group:string,id:string,purpose:string,to:string,month=s.month){
  const c=s.consents.find(c=>c.id===id),g=active(s,group);
  if(!g)return {verdict:'不可',reason:'ended-generation'};
  if(!c)return fromLedgerReason('unresolved',true,false);
  if(c.group!==group||c.revision!==g.revision)return {verdict:'不可',reason:'stale-mandate'};
  if(c.purpose!==purpose||c.to!==to)return {verdict:'不可',reason:'request-mismatch'};
  if(month>c.expires)return fromLedgerReason('no-current-request',true,true);
  return fromLedgerReason(c.answer===true?'assented':c.answer===false?'refused':'unresolved',true,false);
}
const group=(id:string,name:string,delegate:string):Group=>({id,name,delegate,active:true,revision:1});
const event=(s:State,b:Body,month=s.month):Event=>({...b,id:'event-'+(s.revision+1),month,revision:s.revision+1});
const next=(s:State,b:Body,month=s.month)=>apply(s,event(s,b,month));
function setup(shift=0,rename=false,terms?:{purpose:string;to:string;at?:number}){
  const id=(v:string)=>rename?'anon-'+v:v;
  const [a,b,c,d]=['A','B','C','D'].map(id),name=id('House'),rep=id('person'),purpose=terms?.purpose??id('purpose'),to=terms?.to??id('recipient');
  const rights=['r1','r2'].map(id);
  const s:State={month:terms?.at??18724+shift,revision:0,groups:[group(a,name,rep)],rights:[{id:rights[0],holder:a,units:40},{id:rights[1],holder:a,units:60}],consents:[],events:[]};
  const old=id('original'),fresh=id('fresh');
  return {s:next(s,{kind:'consent',consent:{id:old,group:a,revision:1,purpose,to,expires:s.month+1,answer:true}}),
    a,b,c,d,name,rep,purpose,to,rights,old,fresh};
}
type Result={split:number[];joined:number[];verdict:string;old:string;proxyVerdict:string;proxyUnits:number};
export function runCase(assign:readonly number[],evidence:readonly boolean[],answer:boolean|null,shift=0,rename=false,resume=false,terms?:{purpose:string;to:string;at?:number}):Result{
  const k=setup(shift,rename,terms);
  const {a,b,c,d,name,rep,purpose,to,rights,old,fresh}=k;
  const who=[b,c,null];
  // The independent expectations derive from the input declarations, not from state output.
  const splitExpected=[0,1,2].map(i=>assign.reduce((sum,x,j)=>sum+(x===i?[40,60][j]:0),0));
  const joinedExpected=evidence.reduce((sum,yes,j)=>sum+(yes&&assign[j]!==2?[40,60][j]:0),0);
  assert.equal(decision(k.s,a,old,purpose,to).verdict,'可');
  const moves=rights.flatMap((right,j)=>who[assign[j]]===null?[]:[{right,from:a,to:who[assign[j]]!}]);
  let s=next(k.s,{kind:'replace',retire:[a],create:[group(b,name,rep),group(c,name+'-other',rep)],moves});
  const quantities=(holders:(string|null)[])=>holders.map(h=>s.rights.filter(r=>r.holder===h).reduce((sum,r)=>sum+r.units,0));
  const split=quantities(who);
  // Explicitly compute the intentionally naive copy projection on the same input.
  const copied=who.filter(h=>h!==null).flatMap(h=>k.s.rights.map(r=>({...r,holder:h})));
  const proxyUnits=copied.reduce((sum,r)=>sum+r.units,0);
  assert.equal(proxyUnits,200);
  assert.deepEqual(split,splitExpected);
  assert.equal(decision(s,a,old,purpose,to).reason,'ended-generation');
  assert.equal(decision(s,b,old,purpose,to).reason,'stale-mandate');
  if(resume)s=JSON.parse(JSON.stringify(s)) as State;
  const merges=rights.flatMap((right,j)=>evidence[j]&&who[assign[j]]!==null?[{right,from:who[assign[j]],to:d}]:[]);
  s=next(s,{kind:'replace',retire:[b,c],create:[group(d,name,rep)],moves:merges});
  const joined=quantities([d,null]);
  assert.deepEqual(joined,[joinedExpected,100-joinedExpected]);
  const stale=decision(s,d,old,purpose,to);
  const original=k.s.groups.find(g=>g.id===a)!;
  const newGroup=active(s,d)!;
  const proxyVerdict=original.name===newGroup.name&&original.delegate===newGroup.delegate
    ?decision(k.s,a,old,purpose,to).verdict:'不明';
  assert.equal(stale.reason,'stale-mandate');
  assert.equal(decision(s,d,fresh,purpose,to).verdict,'不明');
  if(answer!==null)s=next(s,{kind:'consent',consent:{id:fresh,group:d,revision:1,purpose,to,expires:s.month+1,answer}});
  const verdict=decision(s,d,fresh,purpose,to).verdict;
  assert.equal(verdict,answer===true?'可':answer===false?'不可':'不明');
  assert.equal(decision(s,d,old,purpose,to).verdict,'不可');
  return {split,joined,verdict,old:stale.verdict,proxyVerdict,proxyUnits};
}
export function verifyLineage(){
  const counts:Record<string,number>={'可':0,'不可':0,'不明':0};
  let cases=0,proxyFalseAllows=0,proxyCopies=0,recovered=0,oldConsentsRevived=0;
  for(const left of [0,1,2])for(const right of [0,1,2])for(const x of [false,true])for(const y of [false,true])for(const answer of [true,false,null]){
    const args=[[left,right],[x,y],answer] as const;
    const r=runCase(...args);
    assert.deepEqual(runCase(...args,1200,true,true),r);
    assert.deepEqual(runCase(...args,0,false,true),r);
    counts[r.verdict]++;cases++;
    // Deliberately naive comparison: same display name and delegate retains old yes.
    if(r.proxyVerdict==='可'&&r.verdict!=='可')proxyFalseAllows++;
    // Duplicate both intact parent rights to each daughter: 2*(40+60).
    proxyCopies+=r.proxyUnits-100;
    if(r.old==='可')oldConsentsRevived++;
    recovered+=r.joined[0];
  }
  assert.deepEqual(counts,{'可':36,'不可':36,'不明':36});
  assert.equal(oldConsentsRevived,0);assert.equal(cases,108);assert.equal(proxyFalseAllows,72);assert.equal(proxyCopies,10800);
  const k=setup(),{a,b,c,d,name,rep,purpose,to,old,fresh,rights}=k;
  let s=next(k.s,{kind:'delegate',group:a,delegate:'other'});
  s=next(s,{kind:'delegate',group:a,delegate:rep});
  assert.equal(s.groups[0].delegate,k.s.groups[0].delegate);
  assert.equal(decision(s,a,old,purpose,to).reason,'stale-mandate');
  assert.deepEqual(s.rights,k.s.rights);
  s=next(s,{kind:'consent',consent:{id:fresh,group:a,revision:3,purpose,to,expires:s.month,answer:true}});
  assert.equal(decision(s,a,fresh,purpose,to).verdict,'可');
  assert.equal(decision(s,a,fresh,purpose+'-other',to).reason,'request-mismatch');
  assert.equal(decision(s,a,fresh,purpose,to+'-other').reason,'request-mismatch');
  assert.equal(decision(s,a,fresh,purpose,to,s.month+1).reason,'old-request');
  const split:Body={kind:'replace',retire:[a],create:[group(b,name,rep),group(c,'other',rep)],moves:[]};
  const before=JSON.stringify(s);
  assert.throws(()=>next(s,{...split,create:[group(a,name,rep),group(c,'other',rep)]}),/lineage/);
  assert.throws(()=>next(s,{...split,moves:[{right:rights[0],from:a,to:b},{right:rights[0],from:a,to:c}]}),/duplicate-right/);
  assert.throws(()=>next(s,{...split,moves:[{right:rights[0],from:c,to:b}]}),/invalid-transfer/);
  assert.throws(()=>apply(s,{...event(s,split),revision:s.revision}),/event-order/);
  assert.throws(()=>apply(s,{...event(s,split),id:s.events[0]}),/event-order/);
  assert.throws(()=>apply(s,{...event(s,split),month:s.month-1}),/event-order/);
  assert.equal(JSON.stringify(s),before);
  const splitState=next(s,split);
  assert.deepEqual(splitState.rights.map(r=>r.holder),[null,null]);
  assert.throws(()=>next(splitState,{kind:'consent',consent:{id:old,group:b,revision:1,purpose,to,expires:s.month,answer:true}}),/invalid-consent/);
  assert.throws(()=>next(splitState,{kind:'replace',retire:[b,c],create:[group(d,name,rep)],moves:[{right:rights[0],from:null,to:d}]}),/invalid-transfer/);
  const joined=next(splitState,{kind:'replace',retire:[b,c],create:[group(d,name,rep)],moves:[]});
  const released=next(joined,{kind:'release',move:{right:rights[0],from:null,to:d}},joined.month+1);
  assert.deepEqual(released.rights.map(r=>r.holder),[d,null]);
  assert.throws(()=>next(released,{kind:'release',move:{right:rights[0],from:null,to:d}}),/invalid-release/);
  assert.equal(decision(released,d,old,purpose,to).verdict,'不可');
  assert.equal(decision(released,d,'unrecorded',purpose,to).verdict,'不明');
  return {cases,variants:cases*3,counts,oldConsentsRevived,proxyFalseAllows,proxyDuplicateUnitsPerCase:proxyCopies/cases,recovered,perCaseMeanRecovered:recovered/cases};
}
export function main(){console.log(JSON.stringify(verifyLineage(),null,2));}
