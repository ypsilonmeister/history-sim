/** #102: disjoint cohort ledger, uncertainty bounds, and participation replay.
 * node scripts/run-ts.mjs scripts/measure-collective-overlap.ts
 */
import assert from 'node:assert/strict';
import { simulate } from './measure-collective-ledger.ts';

type Triple = [number,number,number];
type Range = {lower:number;upper:number};
const count = (n:number)=>Number.isSafeInteger(n)&&n>=0&&n<=1e9;
const sum=(xs:number[])=>xs.reduce((a,b)=>a+b,0);
/** Marginals A,B,C only, or all three pair overlaps AB,AC,BC.
 * Integer-sharp union bounds with a single known universe N. No invented
 * intersections. Partial pair data is intentionally not accepted here.
 */
export function unionBounds(n:number,m:Triple,pairs?:Triple):Range|null{
  if(![n,...m,...(pairs??[])].every(count)||m.some(v=>v>n))return null;
  if(!pairs)return {lower:Math.max(...m),upper:Math.min(n,sum(m))};
  const [a,b,c]=m,[ab,ac,bc]=pairs;
  if(ab>Math.min(a,b)||ac>Math.min(a,c)||bc>Math.min(b,c))return null;
  const k=a+b+c-ab-ac-bc;
  const lo=Math.max(0,ab+ac-a,ab+bc-b,ac+bc-c);
  const hi=Math.min(ab,ac,bc,n-k);
  return lo<=hi?{lower:k+lo,upper:k+hi}:null;
}
type Cohort={id:string; groups:string[]; members:number; eligible:number};
type Grant={group:string; cap:number; authorized:boolean};
type Assignment={cohort:string; group:string; units:number};
type Projection={members:number;eligible:number;uniqueAvailable:number;naiveAvailable:number;assigned:number;unassignedAvailable:number};

/** Each row is a mutually exclusive atom (anonymized cohort), not a claim
 * by each group. Assignment is an explicit decision, not fabricated by a
 * group ordering/tie rule. Eligibility and authorization are separate.
 */
export function project(cohorts:Cohort[],grants:Grant[],assignments:Assignment[]):Projection{
  const ids=new Set<string>(),groupMap=new Map<string,Grant>(), atomMap=new Map<string,Cohort>();
  for(const g of grants){
    if(!count(g.cap)||groupMap.has(g.group))throw Error('invalid group grant');
    groupMap.set(g.group,g);
  }
  for(const a of cohorts){
    if(!count(a.members)||!count(a.eligible)||a.eligible>a.members||ids.has(a.id)||
       new Set(a.groups).size!==a.groups.length||a.groups.some(g=>!groupMap.has(g)))
      throw Error('invalid cohort');
    ids.add(a.id);atomMap.set(a.id,a);
  }
  const allowed=(a:Cohort)=>a.groups.filter(g=>groupMap.get(g)!.authorized&&groupMap.get(g)!.cap>0);
  const uniqueAvailable=sum(cohorts.map(a=>allowed(a).length?a.eligible:0));
  const naiveAvailable=sum(cohorts.map(a=>a.eligible*allowed(a).length));
  const usedByAtom=new Map<string,number>(),usedByGroup=new Map<string,number>(), seen=new Set<string>();
  for(const a of assignments){
    const c=atomMap.get(a.cohort),g=groupMap.get(a.group);
    const key=JSON.stringify([a.cohort,a.group]);
    if(!c||!g||!g.authorized||!c.groups.includes(g.group)||!count(a.units)||seen.has(key))
      throw Error('invalid assignment');
    seen.add(key);
    const atomUse=(usedByAtom.get(c.id)??0)+a.units,groupUse=(usedByGroup.get(g.group)??0)+a.units;
    if(atomUse>c.eligible||groupUse>g.cap)throw Error('capacity exceeded');
    usedByAtom.set(c.id,atomUse);usedByGroup.set(g.group,groupUse);
  }
  const assigned=sum([...usedByAtom.values()]);
  assert(assigned<=uniqueAvailable);
  return {members:sum(cohorts.map(c=>c.members)),eligible:sum(cohorts.map(c=>c.eligible)),
    uniqueAvailable,naiveAvailable,assigned,unassignedAvailable:uniqueAvailable-assigned};
}
function compositions(n:number,k:number,visit:(c:number[])=>void,prefix:number[]=[]):void{
  if(k===1){visit([...prefix,n]);return;}
  for(let i=0;i<=n;i++)compositions(n-i,k-1,visit,[...prefix,i]);
}
const key=(a:number[])=>JSON.stringify(a);
function extend(map:Map<string,Range>,k:string,v:number){
  const old=map.get(k);map.set(k,old?{lower:Math.min(old.lower,v),upper:Math.max(old.upper,v)}:{lower:v,upper:v});
}
function verifyBounds(){
  let populations=0,pairTuples=0,marginalTuples=0,inconsistentChecked=0,nonPoint=0;
  for(let n=0;n<=7;n++){
    const byPair=new Map<string,Range>(),byMarginal=new Map<string,Range>();
    compositions(n,8,atoms=>{
      const m=[1,2,4].map(mask=>sum(atoms.filter((_,i)=>(i&mask)===mask))) as Triple;
      const pairs=[3,5,6].map(mask=>sum(atoms.filter((_,i)=>(i&mask)===mask))) as Triple;
      const u=n-atoms[0];
      extend(byPair,key([...m,...pairs]),u);extend(byMarginal,key(m),u);populations++;
    });
    for(const [k,v] of byPair){
      const [a,b,c,ab,ac,bc]=JSON.parse(k) as number[];
      assert.deepEqual(unionBounds(n,[a,b,c],[ab,ac,bc]),v);
      assert.deepEqual(unionBounds(n,[c,a,b],[ac,bc,ab]),v,'permutation');
      pairTuples++;if(v.lower!==v.upper)nonPoint++;
    }
    for(const [k,v] of byMarginal){assert.deepEqual(unionBounds(n,JSON.parse(k) as Triple),v);marginalTuples++;}
    // Check impossible and possible combinations independently, not just feasible data.
    if(n<=5)for(let a=0;a<=n;a++)for(let b=0;b<=n;b++)for(let c=0;c<=n;c++)
      for(let ab=0;ab<=n;ab++)for(let ac=0;ac<=n;ac++)for(let bc=0;bc<=n;bc++){
        const truth=byPair.get(key([a,b,c,ab,ac,bc]))??null;
        assert.deepEqual(unionBounds(n,[a,b,c],[ab,ac,bc]),truth);
        if(!truth)inconsistentChecked++;
      }
  }
  return {populations,pairTuples,marginalTuples,inconsistentChecked,nonPoint};
}
function runReplay(){
  // A and B both appear to have 100 members, 80 eligible, but 60 persons
  // belong to both. Membership itself is not authorization.
  const cohorts:Cohort[]=[{id:'only-a',groups:['a'],members:40,eligible:20},
    {id:'shared',groups:['a','b'],members:60,eligible:60},
    {id:'only-b',groups:['b'],members:40,eligible:20}];
  const a=(cohort:string,group:string,units:number):Assignment=>({cohort,group,units});
  const both=[a('only-a','a',20),a('shared','a',30),a('shared','b',30),a('only-b','b',20)];
  const bOnly=[a('shared','b',40),a('only-b','b',20)];
  // Explicit choices supplied in these synthetic months; not derived by a
  // game engine or inferred from members' religious or political affiliation.
  const plans=[both,both,bOnly,bOnly,[],[],bOnly,bOnly];
  const results=[];
  for(const amplitude of [0,20])for(const seed of [0,7,19]){
    const b=simulate(seed,amplitude);
    const rows=b.ledger.rows.map((r,i)=>{
      const grants=r.groups.map(g=>({group:g.id,cap:g.support,authorized:g.central.allowed||g.local.allowed}));
      const result=project(cohorts,grants,plans[i]);
      assert.deepEqual(project([...cohorts].reverse(),[...grants].reverse(),[...plans[i]].reverse()),result);
      return result;
    });
    assert.deepEqual(rows.map(r=>[r.naiveAvailable,r.uniqueAvailable,r.assigned]),
      [[160,100,100],[160,100,100],[80,80,60],[80,80,60],[0,0,0],[0,0,0],[80,80,60],[80,80,60]]);
    assert(rows.every(r=>r.members===140&&r.eligible===100));
    results.push(rows);
  }
  const grants=[{group:'a',cap:60,authorized:true},{group:'b',cap:60,authorized:true}];
  const before=project(cohorts,grants,[]);
  assert.deepEqual([before.uniqueAvailable,before.assigned,before.unassignedAvailable],[100,0,100]);
  // Both groups may attempt to claim all shared units, but the ledger rejects
  // this even when each group's capacity individually permits the claim.
  assert.throws(()=>project(cohorts,grants,[a('shared','a',60),a('shared','b',60)]),/capacity/);
  assert.throws(()=>project(cohorts,grants,[a('only-a','b',1)]),/invalid assignment/);
  assert.throws(()=>project(cohorts,grants,[a('shared','a',61)]),/capacity/);
  assert.throws(()=>project(cohorts,grants,[a('shared','a',20),a('shared','a',20)]),/invalid assignment/);
  assert.throws(()=>project(cohorts,[grants[0],{...grants[1],authorized:false}],[a('shared','b',1)]),/invalid assignment/);
  assert.throws(()=>project([...cohorts,cohorts[0]],grants,[]),/invalid cohort/);
  assert.throws(()=>project(cohorts,grants,[a('shared','a',-1)]),/invalid assignment/);
  assert.deepEqual(project(cohorts,grants,[]),before);
  return {cases:results.length,months:results.length*8,first:results[0],rejected:7};
}
export function main(){
  const bounds=verifyBounds(),replay=runReplay();
  const unknownMembership=unionBounds(100,[40,40,40]),knownPairs=unionBounds(100,[40,40,40],[20,20,20]);
  assert.deepEqual(unknownMembership,{lower:40,upper:100});
  assert.deepEqual(knownPairs,{lower:60,upper:80});
  console.log(JSON.stringify({bounds,unknownMembership,knownPairs,replay},null,2));
}
