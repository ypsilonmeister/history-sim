/** Autonomous local communities: no ruler invention, no implicit army/sovereignty from faith.
 * All resource allocations are explicit model partitions, not historical estimates. */
import type { State, Region } from './types.ts';
import { IncidentConfig, type EngineOptions } from './engine.ts';
import {prepareCollectiveMilitary,observeCollectiveMilitary,checkCollectiveMilitary} from './collectiveMilitary.ts';
import { InstitutionalNationalDriver, institutionalProjection, transformedInstitutionalInput, type InstitutionalInput } from './institutionalNational.ts';
import type { MediationSnapshot } from './mediatedSimulation.ts';
import { collectiveIdentity } from './collectiveDiplomacy.ts';
import { canAct } from './repertoire.ts';
import { relationKind } from './relations.ts';
import { edgeClosed } from './terrain.ts';
import { besiegedRegions, validateInvariants } from './state.ts';
import { advance, propose, termsKey, type Actor, type Identity, type Terms, type Snapshot, type Choice, type Signature, type CivilPreference, type Contact } from './mediatedDiplomacy.ts';
import type { LocalAutonomyInput, LocalUnit, LocalUnitState, LocalAid } from './localAutonomyTypes.ts';

const fields=['population','kokudaka','garrison','mobilizable_troops','supply_stock','appraised_kokudaka'] as const;
const choice=(x:Choice)=>[true,false,null].includes(x);
const identity=(s:State,id:string):Identity|null=>{
  const c=collectiveIdentity(s.factions[id]);return c?{id,...c}:null;
};
const ident=(a:Identity|null,b:Identity)=>a&&JSON.stringify(a)===JSON.stringify(b);
const zero={avoidedLoss:0,otherOpportunity:0,concessionCost:0};
const terminal=(a:LocalAid)=>!['proposed','agreed'].includes(a.stage);
const transition=(a:LocalAid,month:number,stage:LocalAid['stage'],reason:string)=>{
  a.month=month;a.stage=stage;a.reason=reason;a.history.push({month,stage,reason});
};

/** Separate mutually exclusive stocks: never assign the same parent resource twice. */
export function projectAutonomy(base:State,inst:InstitutionalInput,input:LocalAutonomyInput):State{
  if(!inst.defense||!input.units.length||!choice(input.receiveAid)||!choice(input.civilGrant)||!choice(input.civilPerformance))throw Error('invalid local autonomy input');
  const s=institutionalProjection(base,inst),parent=s.regions[inst.defense.parent],original=base.regions[inst.defense.parent];
  const seen=new Set<string>([inst.group,inst.local,inst.grantor,inst.defense.seat]);
  let total=inst.defense.share;
  for(const u of input.units){
    if(!u.id||!u.seat||u.id===u.seat||seen.has(u.id)||seen.has(u.seat)||s.factions[u.id]||s.regions[u.seat]
      ||!Number.isInteger(u.share)||u.share<1||typeof u.route!=='boolean'||typeof u.contact!=='boolean'||![u.aid,u.petition,u.localPerformance].every(choice))throw Error('invalid local unit');
    seen.add(u.id);seen.add(u.seat);total+=u.share;
  }
  if(total>=100)throw Error('parent partition exceeded');
  // Sorting is not a resource entitlement: each split uses ORIGINAL pool amounts.
  for(const u of [...input.units].sort((a,b)=>a.id.localeCompare(b.id))){
    const r:Region=structuredClone(original);r.controller=u.id;delete r.provisional;delete r.crossings;delete r.snow_edges;
    delete r.resource_holder;delete r.resource_bases;
    r.neighbors=u.route?[inst.defense.seat]:[];
    for(const k of fields){const n=original[k];if(n!==undefined){r[k]=Math.floor(n*u.share/100);parent[k]=parent[k]!-r[k]!;}}
    s.regions[u.seat]=r;s.factions[u.id]={exists:true,status:'regency',head:null,heir_status:'unknown',treasury_supply:0,
      maintainable_troops:0,exhaustion:0,collective_diplomacy:{active:true,generation:'local-1',revision:'representation-1',mandates:[]}};
    if(u.route){
      const dest=s.regions[inst.defense.seat];dest.neighbors.push(u.seat);
      const route={obstacle:'none',route:'highway'} as const;
      dest.crossings={...dest.crossings,[u.seat]:route};r.crossings={[inst.defense.seat]:route};
    }
  }
  s.local_autonomy={input:structuredClone(input),units:input.units.map(u=>({id:u.id,rights:'restricted',activity:false,civil:[],civilEpoch:null,aid:[],aidEpoch:null,threat:false,threatSince:null,serial:0}))};
  validateInvariants(s);return s;
}

function checkAutonomy(s:State){
  const c=s.local_autonomy;
  if(!c||!s.institutional_case?.input.defense||c.units.length!==c.input.units.length
     ||new Set(c.units.map(u=>u.id)).size!==c.units.length
     ||new Set(c.input.units.map(u=>u.id)).size!==c.input.units.length
     ||new Set(c.input.units.map(u=>u.seat)).size!==c.input.units.length
     ||c.input.units.some(u=>!c.units.some(a=>a.id===u.id)||!s.regions[u.seat]||!s.factions[u.id]||u.id===s.institutional_case!.input.group)
     ||c.units.some(u=>u.aid.some(a=>a.source.id!==u.id||!Number.isSafeInteger(a.offered)||a.offered<0
       ||!Number.isSafeInteger(a.amount)||a.amount<0||a.amount>a.offered||(!terminal(a)&&a.amount!==0))))
    throw Error('invalid autonomous ledger');
}
export class AutonomousCollectiveDriver{
  private constructor(readonly base:InstitutionalNationalDriver){}
  get core(){return this.base.core;}
  static start(s:State,o:EngineOptions={}){
    checkAutonomy(s);
    checkCollectiveMilitary(s);
    if(s.collective_military?.orders.length)throw Error('use initial military projection');
    if(!s.local_autonomy||s.local_autonomy.units.some(u=>u.civil.length||u.aid.length))throw Error('use initial autonomous projection');
    return new AutonomousCollectiveDriver(InstitutionalNationalDriver.start(s,s.collective_military?{...o,config:new IncidentConfig({...o.config,REGION_SCALE_INCOME:s.collective_military.regionScale})}:o));
  }
  static resume(s:MediationSnapshot){
    checkAutonomy(s.core.state);
    checkCollectiveMilitary(s.core.state,s.core.chronicle);
    return new AutonomousCollectiveDriver(InstitutionalNationalDriver.resume(s));
  }
  snapshot(){return this.base.snapshot();}
  stepMonth(month:number){
    checkAutonomy(this.core.state);
    prepareCollectiveMilitary(this.core.ctx,month);
    this.base.stepMonth(month);
    const s=this.core.state,c=s.local_autonomy!;
    for(const u of c.units){
      const spec=c.input.units.find(x=>x.id===u.id)!;
      this.civil(u,spec,month);
      this.aid(u,spec,month);
    }
    observeCollectiveMilitary(this.core.ctx);
    validateInvariants(s);
  }
  private civil(u:LocalUnitState,spec:LocalUnit,month:number){
    const s=this.core.state,c=s.local_autonomy!,i=s.institutional_case!.input;
    const person=s.factions[i.grantor],local=identity(s,u.id);
    let lastControl:string|null=null;
    for(let k=this.core.chronicle.length-1;k>=0;k--){const e=this.core.chronicle[k];if(e.state_diffs.some(d=>d.path==='regions.'+i.region+'.controller'&&d.before!==d.after)){lastControl=e.incident_id;break;}}
    const owner:Identity|null=person?.exists&&s.regions[i.region]?.controller===i.grantor?
      {id:i.grantor,generation:'regional-authority-1',revision:JSON.stringify([person.head,person.leadership_head_changed_month??null,lastControl])}:null;
    const actors:Actor[]=[];
    if(local)actors.push({identity:local,canNegotiate:spec.petition,benefit:zero});
    if(owner)actors.push({identity:owner,canNegotiate:canAct(s,i.grantor),benefit:zero});
    const obs={month,actors,contacts:(spec.contact&&local&&owner?[[local.id,owner.id]]:[]) as Contact[],signatures:[] as Signature[],civilPreferences:[] as CivilPreference[],performed:[] as Snapshot["performed"][number][],breaches:[] as Snapshot["breaches"][number][],retired:[]};
    const old=u.civil.find(e=>e.stage!=='ended');
    if(old){
      const t=old.terms,key=termsKey(t);
      const both=local&&owner&&[local,owner].every(x=>t.parties.some(y=>ident(x,y)));
      if(old.stage==='fulfilled'&&(!both||spec.localPerformance===false||c.input.civilPerformance===false))obs.breaches.push({terms:key,month});
      if(both&&spec.contact&&(old.stage==='proposed'||old.stage==='agreed')){
        for(const a of actors){
          const decision=a.identity.id===u.id?spec.petition:c.input.civilGrant;
          const perform=a.identity.id===u.id?spec.localPerformance:c.input.civilPerformance;
          const pref={actor:a.identity,terms:key,decision,from:month,until:month+1};
          obs.civilPreferences!.push(pref);obs.signatures.push({...pref,phase:old.stage==='proposed'?'negotiate':'perform',decision:old.stage==='proposed'?decision:perform});
          if(old.stage==='agreed'&&decision===true&&perform===true&&a.canNegotiate===true)obs.performed.push({actor:a.identity,terms:key,month});
        }
      }
    }
    const next=advance(u.civil,obs);const entered=old&&next.find(e=>e.terms.id===old.terms.id);
    if(entered?.stage==='fulfilled'&&old?.stage!=='fulfilled')u.rights='permitted';
    else if(entered?.stage==='ended'&&old?.stage==='fulfilled'){u.rights='restricted';u.activity=false;}
    else if(u.rights==='permitted'&&local&&owner&&spec.contact&&spec.localPerformance===true&&c.input.civilPerformance===true)u.activity=true;
    u.civil=next;
    const epoch=JSON.stringify([local,owner,spec.contact,spec.petition,spec.localPerformance,c.input.civilGrant,c.input.civilPerformance]);
    if(!u.civil.some(e=>e.stage!=='ended')&&u.civilEpoch!==epoch&&local&&owner&&spec.contact&&spec.petition===true&&u.rights==='restricted'){
      const t:Terms={id:'local-civil-'+(++u.serial),purpose:'civil',parties:[local,owner],implementers:[local,owner],
        obligations:['local-activity',i.region],expires:month+12};
      u.civil=propose(u.civil,t,obs,null);u.civilEpoch=epoch;
    }
  }
  private aid(u:LocalUnitState,spec:LocalUnit,month:number){
    const {state:s,ctx,config}=this.core,c=s.local_autonomy!,institution=s.institutional_case!,i=institution.input,to=i.defense!.seat;
    const source=identity(s,u.id),recipient=identity(s,i.group),fromRegion=s.regions[spec.seat],target=s.regions[to];
    const threat=!!recipient&&target.controller===i.group&&institution.hasConflict&&['war','hostile'].includes(relationKind(s,i.group,i.grantor)??'');
    if(threat&&!u.threat)u.threatSince=month;
    if(!threat)u.threatSince=null;
    const blocked=besiegedRegions(s);
    const valid=!!source&&!!recipient&&fromRegion.controller===u.id&&target.controller===i.group&&fromRegion.occupier===null&&target.occupier===null
      &&!blocked.has(spec.seat)&&spec.contact&&spec.route&&fromRegion.neighbors.includes(to)&&target.neighbors.includes(spec.seat)
      &&!edgeClosed(config,s.regions,spec.seat,to,month);
    const reserve=Math.ceil(fromRegion.garrison*config.SUPPLY_PER_100_TROOPS/100);
    const available=Math.max(0,Math.min(fromRegion.supply_stock-reserve,Math.floor(fromRegion.supply_stock*config.COMMIT_RATIO_PERCENT/100)));
    const old=u.aid.find(a=>!terminal(a));
    if(old){
      const changed=this.core.chronicle.some(e=>e.month_index>old.proposed&&e.state_diffs.some(d=>['regions.'+old.from+'.controller','regions.'+old.to+'.controller'].includes(d.path)&&d.before!==d.after));
      if(changed||old.from!==spec.seat||old.to!==to||!valid||!threat||!ident(source,old.source)||!ident(recipient,old.recipient)||spec.aid!==true)transition(old,month,'ended','scope-or-consent-ended');
      else if(c.input.receiveAid!==true){if(c.input.receiveAid===false)transition(old,month,'refused','recipient-refused');else if(month-old.proposed>=3)transition(old,month,'held','recipient-unknown');}
      else if(old.stage==='proposed')transition(old,month,'agreed','both-scoped-assent');
      else {
        const amount=Math.min(available,old.offered);
        if(amount>0){
          const ev=ctx.emit('collective_local_aid',{regionId:to,roles:{factions:[u.id,i.group]},outcome:{from:spec.seat,to,amount,offered:old.offered,purpose:'voluntary-supply',proposed:old.proposed}});
          ctx.set(ev.state_diffs,'regions',spec.seat,'supply_stock',fromRegion.supply_stock-amount);
          ctx.set(ev.state_diffs,'regions',to,'supply_stock',target.supply_stock+amount);
          old.amount=amount;transition(old,month,'fulfilled','actual-stock-transfer');
        }else transition(old,month,'held','no-local-surplus');
      }
    }
    const epoch=JSON.stringify([source,recipient,spec.seat,to,spec.aid,spec.contact,spec.route,c.input.receiveAid,threat,valid,available>0,fromRegion.controller,target.controller]);
    if(threat&&u.aidEpoch!==epoch&&!u.aid.some(a=>!terminal(a))&&source&&recipient
      &&!u.aid.some(a=>a.stage==='fulfilled'&&u.threatSince!==null&&a.month>=u.threatSince)){
      const stage=spec.aid===false?'refused':spec.aid===null||!valid||available===0?'held':'proposed';
      const reason=spec.aid===false?'local-refused':spec.aid===null?'local-unknown':!valid?'route-or-control-unknown':available===0?'no-local-surplus':'local-initiative';
      u.aid.push({source,recipient,from:spec.seat,to,proposed:month,month,stage,offered:available,amount:0,reason,history:[{month,stage,reason}]});
      u.aidEpoch=epoch;
    }
    if(!threat&&u.threat)u.aidEpoch=null;
    u.threat=threat;
  }
}

export function transformAutonomy(s:State,transform:Parameters<typeof transformedInstitutionalInput>[1]):State{
  let mapping:ReturnType<typeof transform>['maps'];
  const next=transformedInstitutionalInput(s,w=>{const x=transform(w);mapping=x.maps;return x;});
  const c=next.local_autonomy!;if(c.units.some(u=>u.aid.length||u.civil.length))throw Error('initial autonomy only');
  for(const u of c.input.units){u.id=mapping!.factions[u.id];u.seat=mapping!.regions[u.seat];}
  for(const u of c.units)u.id=mapping!.factions[u.id];
  const m=next.collective_military;
  if(m){if(m.orders.length||m.defense)throw Error('initial military projection only');
    const p=m.policy;const maps=mapping! as typeof mapping & {persons:Record<string,string>};
    p.faction=maps.factions[p.faction];p.opponent=maps.factions[p.opponent];p.origin=maps.regions[p.origin];p.target=maps.regions[p.target];p.commander=maps.persons[p.commander];
  }
  return next;
}
