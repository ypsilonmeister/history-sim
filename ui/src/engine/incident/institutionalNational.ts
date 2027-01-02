/**
 * End-to-end #102 institution scenario, not a historical
 * event schedule. The normal engine owns combat/territory; the mediation
 * kernel owns exact agreements. Local civil rights are a separate state.
 */
import type { IncidentEngine, EngineOptions } from './engine.ts';
import { campaignsBetween } from './forces.ts';
import { validateInvariants } from './state.ts';
import type { State } from './types.ts';
import { collectiveIdentity } from './collectiveDiplomacy.ts';
import { canAct } from './repertoire.ts';
import { relationKind, setPairRelation } from './relations.ts';
import { MediatedPeaceSimulation, type MediationSetup, type MediationSnapshot } from './mediatedSimulation.ts';
import { advance, propose, termsKey, type Actor, type Choice, type CivilPreference, type Identity, type Signature, type Terms } from './mediatedDiplomacy.ts';
import type { Region } from './types.ts';

import type { InstitutionalInput, InstitutionalCaseState, InstitutionalMonth } from './institutionalTypes.ts';
export type { InstitutionalInput } from './institutionalTypes.ts';
const zero = { avoidedLoss: 0, otherOpportunity: 0, concessionCost: 0 };
const samePair = (a: string, b: string, x: unknown, y: unknown) => (a === x && b === y) || (a === y && b === x);
const generation = 'registered-group-1';
const revision = 'registered-representation-1';
const seatFields = ['population','kokudaka','garrison','mobilizable_troops','supply_stock'] as const;

/** Explicit conserved split of *model values*. No population or troops created.
 * Never project a whole country face into a single collective controller. */
export function institutionalProjection(world: State, input: InstitutionalInput): State {
  const w = structuredClone(world);
  if (w.institutional_case || w.factions[input.group] || w.factions[input.local] || !w.factions[input.grantor] || !w.regions[input.region]
    || !['restricted','unknown'].includes(input.restriction) || ![true,false,null].includes(input.negotiate)
    || ![true,false,null].includes(input.reciprocal) || ![true,false,null].includes(input.localConsent)
    || ![true,false,null].includes(input.localPerformance) || ![true,false,null].includes(input.grantPerformance)
    || typeof input.contact !== 'boolean') throw new Error('invalid institutional input');
  w.factions[input.group] = {
    exists: true, status: 'regency', head: null, heir_status: 'unknown', treasury_supply: 0,
    maintainable_troops: 0, exhaustion: 0, collective_diplomacy: { active:true,generation,revision,mandates:[] },
  };
  if (input.defense) {
    const { parent, seat, share, connection, initialHostility } = input.defense;
    const p = w.regions[parent];
    if (!p || p.controller !== null || w.regions[seat] || parent === input.region
      || !Number.isInteger(share) || share < 1 || share >= 100) throw new Error('invalid modeled local defense partition');
    const r: Region = structuredClone(p);
    r.controller = input.group; delete r.provisional;
    r.neighbors = connection ? [input.region] : []; delete r.crossings; delete r.snow_edges;
    for (const key of seatFields) { r[key] = Math.floor(p[key]*share/100); p[key] -= r[key]; }
    if (p.appraised_kokudaka !== undefined) {
      r.appraised_kokudaka = Math.floor(p.appraised_kokudaka*share/100);
      p.appraised_kokudaka -= r.appraised_kokudaka;
      if (!r.appraised_kokudaka || !p.appraised_kokudaka) throw new Error('invalid appraisal split');
    }
    w.regions[seat] = r;
    if (connection) {
      const route = { obstacle:'none', route:'highway' } as const; // explicit counterfactual
      w.regions[input.region].neighbors.push(seat);
      w.regions[input.region].crossings = { ...w.regions[input.region].crossings,[seat]:route };
      r.crossings = { [input.region]:route };
    }
    if (initialHostility) w.relations.push({ between:[input.grantor,input.group],kind:'hostile' });
  }
  w.institutional_case = { input:structuredClone(input), rights:input.restriction,activity:false,localUndertaking:false,
    civilLedger:[],peaceLedger:[],evidenceEpoch:null,peaceOfferEpoch:null,history:[],serial:0,breachEpoch:0,hasConflict:false };
  validateInvariants(w);
  return w;
}
function setup(input: InstitutionalInput): MediationSetup {
  return {
    factions:[{id:input.group,generation,revision,kind:'collective',negotiation:input.negotiate},
      {id:input.grantor,generation:'regional-authority-1',kind:'ordinary',negotiation:true}],
    institutions:[{identity:{id:input.local,generation:'local-community-1',revision:'local-representation-1'},
      active:true,negotiation:input.localConsent,benefit:zero}],
    pairs:[{parties:[input.group,input.grantor],implementers:[input.local],mediators:[],cooperation:false}],
    contacts:input.contact?[[input.group,input.grantor]]:[], evidence:[],
  };
}
const localIdentity = (i:InstitutionalInput): Identity => ({id:i.local,generation:'local-community-1',revision:'local-representation-1'});
function civilActors(state:State,i:InstitutionalInput):Actor[]{
  const out:Actor[]=[];
  const group=collectiveIdentity(state.factions[i.group]),f=state.factions[i.grantor];
  if(group)out.push({identity:{id:i.group,...group},canNegotiate:i.negotiate,benefit:zero});
  if(f?.exists && state.regions[i.region]?.controller===i.grantor)out.push({identity:{id:i.grantor,generation:'regional-authority-1',
    revision:JSON.stringify([f.head,f.leadership_head_changed_month??null])},canNegotiate:canAct(state,i.grantor),benefit:zero});
  out.push({identity:localIdentity(i),canNegotiate:i.localConsent,benefit:zero});
  return out;
}
const record=(c:InstitutionalCaseState,month:number,event:InstitutionalMonth['event'],reason:string)=>{
  const previous=c.history.at(-1);
  if(previous?.event!==event||previous.reason!==reason)c.history.push({month,event,reason});
};
const scoped=(actor:Identity,t:Terms,month:number,decision:Choice):CivilPreference =>
  ({actor,terms:termsKey(t),decision,from:month,until:month+1});
const signature=(actor:Identity,t:Terms,month:number,phase:Signature['phase'],decision:Choice):Signature =>
  ({...scoped(actor,t,month,decision),phase});

export class InstitutionalNationalDriver {
  private constructor(readonly mediated:MediatedPeaceSimulation){}
  get core(): IncidentEngine { return this.mediated.core; }
  static start(projected:State,options:EngineOptions={}):InstitutionalNationalDriver {
    const c=projected.institutional_case;
    if(!c||c.history.length||c.civilLedger.length||c.peaceLedger.length)throw new Error('use initial institutional projection');
    return new InstitutionalNationalDriver(MediatedPeaceSimulation.start(projected,setup(c.input),options));
  }
  static resume(snapshot:MediationSnapshot):InstitutionalNationalDriver {
    if(!snapshot.core.state.institutional_case)throw new Error('missing institutional state');
    return new InstitutionalNationalDriver(MediatedPeaceSimulation.resume(snapshot));
  }
  snapshot():MediationSnapshot {return this.mediated.snapshot();}
  stepMonth(month:number) {
    const state=this.core.state,c=state.institutional_case!,i=c.input;
    const group=collectiveIdentity(state.factions[i.group]);
    // Fresh, scoped MODEL choice to seek cessation following observed loss or
    // expenditure, never a delegated army or a historical consent record.
    const f=state.factions[i.group];
    const desire:Choice=i.contact&&i.negotiate===true && c.hasConflict && f.exhaustion>0?true:i.negotiate===false?false:null;
    const pending=this.mediated.ledger().some(e=>e.stage!=='ended');
    const epoch=()=>JSON.stringify([collectiveIdentity(f),state.factions[i.grantor]?.head,relationKind(state,i.group,i.grantor),
      f.exhaustion>0,state.factions[i.grantor]?.exhaustion>0,state.regions[i.region]?.controller,
      i.defense?state.regions[i.defense.seat]?.controller:null,i.contact,i.negotiate,i.localConsent,i.localPerformance]);
    // Do not turn repeated expiry at an unchanged disputed boundary into a
    // sequence of fictitious new negotiations. A new offer needs a live motive
    // and a material change in observed circumstances.
    this.mediated.setup.contacts=i.contact&&(pending||(desire===true&&epoch()!==c.peaceOfferEpoch))?[[i.group,i.grantor]]:[];
    const priorIds=new Set(this.mediated.ledger().map(e=>e.terms.id));
    if(group)f.collective_diplomacy!.mandates=desire===null?[]:[{
      id:'month-'+month,generation:group.generation,revision:group.revision,counterpart:i.grantor,
      purpose:'make_peace',from_month:month,expires_month:month+1,assent:desire,
    }];
    const local=localIdentity(i);
    // Local assent is a separate model input, and actual continued campaigning
    // is observed by the existing mediation wrapper before it can fulfill.
    this.mediated.setup.evidence=this.mediated.ledger().filter(e=>e.stage!=='ended').map(e=>({
      actor:local,terms:termsKey(e.terms),assent:i.localConsent,performed:i.localPerformance,
    }));
    this.mediated.stepMonth(month);
    const observations=this.core.chronicle.filter(e=>e.month_index===month&&e.kind==='battle'&&
      samePair(i.group,i.grantor,e.roles.attacker,e.roles.defender));
    if(observations.length) {
      c.hasConflict=true;
      // In this expressly hypothetical conflict scenario a witnessed
      // confrontation supplies a political grievance. No date/initial enemy
      // or military edge is derived from civil rights, and no war is declared.
      if(relationKind(state,i.group,i.grantor)===null && state.factions[i.grantor]?.exists && collectiveIdentity(state.factions[i.group])){
        const ev=this.core.ctx.emit('relation_changed', {roles:{factions:[i.group,i.grantor]},causalLinks:[observations[0].incident_id],
          outcome:{previous:null,relation:'hostile',reason:'observed_local_conflict'}});
        setPairRelation(this.core.ctx,ev.state_diffs,i.group,i.grantor,'hostile');
      }
    }
    c.peaceLedger=this.mediated.ledger();
    if(c.peaceLedger.some(e=>!priorIds.has(e.terms.id)))c.peaceOfferEpoch=epoch();
    this.stepCivil(c,month,observations.length>0);
    validateInvariants(state);
  }

  private stepCivil(c:InstitutionalCaseState,month:number,battle:boolean) {
    const s=this.core.state,i=c.input,actors=civilActors(s,i),group=actors.find(x=>x.identity.id===i.group),owner=actors.find(x=>x.identity.id===i.grantor);
    const local=localIdentity(i);
    const jurisdiction=!!owner && !!group;
    const busy=battle||campaignsBetween(s,i.group,i.grantor).length>0;
    const live=c.civilLedger.find(e=>e.stage!=='ended');
    const signed:Signature[]=[],preferences:CivilPreference[]=[],performed:{actor:Identity;terms:string;month:number}[]=[],breaches:{terms:string;month:number}[]=[];
    let enacted:{right:boolean;undertaking:boolean}|null=null;
    if(c.rights==='restricted' && !c.history.length)record(c,month,'disputed','initial-defined-restriction');
    if(live){
      const t=live.terms,key=termsKey(t);
      if(live.stage==='fulfilled'&&(!jurisdiction||busy||i.localPerformance===false||i.grantPerformance===false)){
        breaches.push({terms:key,month});
      } else if(live.stage==='proposed'&&jurisdiction&&i.contact&&!busy){
        // Comparative judgments are separate. The organization values access;
        // the authority values the explicit reciprocal undertaking, not military points.
        preferences.push(scoped(group!.identity,t,month,c.rights==='restricted'?true:null),
          scoped(owner!.identity,t,month,i.reciprocal===true&&i.localConsent===true?true:i.reciprocal===false||i.localConsent===false?false:null));
        signed.push(signature(group!.identity,t,month,'negotiate',i.negotiate),
          signature(owner!.identity,t,month,'negotiate',owner!.canNegotiate===true?i.reciprocal:null));
      } else if(live.stage==='agreed'&&jurisdiction&&i.contact&&!busy){
        // Prepare concrete state changes for the two obligations independently
        // from signatures, only for current actors. Commit atomically if the
        // kernel accepts all observations; unknown performance grants nothing.
        enacted = {right:false,undertaking:false};
        for(const a of t.implementers){
          const actor=actors.find(x=>x.identity.id===a.id);
          const choice=a.id===i.local?i.localConsent:a.id===i.grantor?(owner!.canNegotiate===true?i.reciprocal:null):i.negotiate;
          if(!actor)continue;
          signed.push(signature(actor.identity,t,month,'perform',choice));
          if(choice!==true)continue;
          if(a.id===i.local && i.localPerformance===true)enacted.undertaking=true;
          if(a.id===i.grantor && i.grantPerformance===true)enacted.right=true;
          if(a.id===i.local?enacted.undertaking:a.id===i.grantor?enacted.right:false)performed.push({actor:actor.identity,terms:key,month});
        }
      }
    }
    const snapshot={month,actors,contacts:i.contact?[[i.group,i.grantor] as const]:[],signatures:signed,civilPreferences:preferences,performed,breaches,
      retired:group?[]:[{id:i.group,generation}]};
    const next=advance(c.civilLedger,snapshot);
    const changed=live&&next.find(e=>e.terms.id===live.terms.id);
    if(changed&&changed.stage!==live!.stage){
      record(c,month,changed.stage,changed.reason);
      if(changed.stage==='fulfilled'){
        // Atomic observed enforcement: only this civil scope becomes usable,
        // not land, cash, recruitment, military passage, or another right.
        if(!enacted?.right||!enacted.undertaking)throw new Error('civil obligations not enacted');
        c.rights='permitted';c.localUndertaking=enacted.undertaking;
      }else if(changed.stage==='ended'&&live!.stage==='fulfilled'){
        c.rights=i.restriction;c.localUndertaking=false;c.activity=false;c.breachEpoch++;
        record(c,month,'activity-suspended','agreement-ended');
      }
    }else if(changed&&changed.reason!==live!.reason&&changed.stage!=='fulfilled')record(c,month,'held',changed.reason);
    const newlyFulfilled=changed?.stage==='fulfilled'&&live?.stage!=='fulfilled';
    c.civilLedger=next;
    // Observable subsequent use of the maintained scoped right.
    if(!newlyFulfilled&&c.rights==='permitted'&&jurisdiction&&c.localUndertaking&&!busy&&!c.activity){
      c.activity=true;record(c,month,'activity-open','licensed-local-activity');
    }
    // One proposal per materially different state. An expiry without a new
    // situation is not a new historical negotiation.
    const epoch=JSON.stringify([group?.identity,owner?.identity,c.rights,i.contact,i.negotiate,i.reciprocal,i.localConsent,i.localPerformance,i.grantPerformance,busy,c.breachEpoch]);
    if(!c.civilLedger.some(e=>e.stage!=='ended')&&c.evidenceEpoch!==epoch&&jurisdiction&&i.contact&&!busy&&c.rights==='restricted'){
      const t:Terms={id:'civil-'+(c.serial+1),purpose:'civil',parties:[group!.identity,owner!.identity],
        implementers:[local,owner!.identity],expires:month+12,obligations:['recognize-local-religious-activity','local-nonmilitary-undertaking',i.region]};
      const out=propose(c.civilLedger,t,snapshot,null);
      if(out!==c.civilLedger){c.serial++;c.evidenceEpoch=epoch;c.civilLedger=out;record(c,month,'proposed','scoped-request');}
    }
  }
}

/** Initial scenario only. Already-issued keys/evidence must be resumed, not
 * arbitrarily rewritten. Use the real engine ID/time transforms for the
 * world and the same bijection for the generic case input. */
export function transformedInstitutionalInput(
  projected: State, transform: (world:State)=>{world:State;maps:{factions:Record<string,string>;regions:Record<string,string>}},
):State {
  const c=projected.institutional_case;
  if(!c||c.history.length||c.serial||c.hasConflict)throw new Error('only initial scenario can be transformed');
  const {world,maps}=transform(projected), t=world.institutional_case!,i=t.input;
  i.group=maps.factions[i.group];i.grantor=maps.factions[i.grantor];i.region=maps.regions[i.region];
  i.local='institution_0001';
  if(i.defense){i.defense.parent=maps.regions[i.defense.parent];i.defense.seat=maps.regions[i.defense.seat];}
  validateInvariants(world);
  return world;
}
