/** Shared mediation engine; the peace-only entry omits optional alliance execution. */
import { IncidentEngine } from './engine.ts';
import type { EngineOptions } from './engine.ts';
import { collectiveIdentity, collectiveMandate } from './collectiveDiplomacy.ts';
import { addAffinity, allianceTerms, canAct, raiseAffinityFloor } from './repertoire.ts';
import { abortCampaignsBetween, campaignsBetween } from './forces.ts';
import { relationKind, samePair, setPairRelation } from './relations.ts';
import { factionTotalTroops, isDiplomaticallyCollapsed, validateInvariants } from './state.ts';
import { reconcileInfiltrations } from './reconcile.ts';
import { floorDiv } from './pycompat.ts';
import { advance, propose, termsKey } from './mediatedDiplomacy.ts';
import type { Actor, Benefit, Choice, Contact, Identity, Ledger, Signature, Snapshot as Observation, Terms } from './mediatedDiplomacy.ts';
import type { Snapshot, State } from './types.ts';
import { anonymizedWorld, timeShiftedWorld } from '../integration/transforms.ts';

export type FactionRegistry = { id: string; generation: string; kind: 'ordinary' | 'collective'; revision?: string; negotiation: Choice };
export type Institution = { identity: Identity; active: boolean; negotiation: Choice; benefit: Benefit };
export type ManagedPair = { parties: [string,string]; implementers: string[]; mediators: string[]; cooperation?: boolean };
/** Scope is proposal-specific. Consent and actual local performance are different observations. */
export type LocalEvidence = { actor: Identity; terms: string; assent: Choice; performed: Choice };
export type MediationSetup = { factions: FactionRegistry[]; institutions: Institution[]; pairs: ManagedPair[]; contacts: Contact[]; evidence: LocalEvidence[] };
export type MediationSnapshot = { format: 'mediated-v1'; core: Snapshot; setup: MediationSetup; ledgers: Ledger[]; retired: {id:string;generation:string}[]; versions: Record<string,string[]>; serial: number };
const identityKey=(x:Identity)=>JSON.stringify([x.id,x.generation,x.revision]);
const sameIdentity=(a:Identity,b:Identity)=>identityKey(a)===identityKey(b);
const positive=(b:Benefit)=>[b.avoidedLoss,b.otherOpportunity,b.concessionCost].every(v=>Number.isFinite(v)&&v>=0) && b.avoidedLoss+b.otherOpportunity>b.concessionCost;
const cmp=(a:string,b:string)=>a<b?-1:a>b?1:0;
const enemy=(r:string|null)=>r==='hostile'||r==='war';
const pairKey=(p:ManagedPair)=>JSON.stringify([...p.parties].sort(cmp));
function checkSetup(w:State,s:MediationSetup) {
  const fids=s.factions.map(f=>f.id), ids=[...fids,...s.institutions.map(i=>i.identity.id)];
  if(new Set(ids).size!==ids.length||s.factions.some(f=>!w.factions[f.id]||!f.generation)||s.institutions.some(i=>w.factions[i.identity.id]||!i.identity.generation||!i.identity.revision)) throw new Error('invalid mediation actor registry');
  if(new Set(s.pairs.map(pairKey)).size!==s.pairs.length||s.pairs.some(p=>p.parties.length!==2||p.parties[0]===p.parties[1]||!p.parties.every(id=>fids.includes(id))||!p.implementers.every(id=>ids.includes(id))||!p.mediators.every(id=>ids.includes(id)))) throw new Error('invalid managed pair');
  if(s.contacts.some(c=>c.length!==2||c[0]===c[1]||!c.every(id=>ids.includes(id)))) throw new Error('invalid mediation contact');
}
function currentActors(state:State,setup:MediationSetup,p:ManagedPair): Actor[] {
  const [a,b]=p.parties;
  const actors:Actor[]=[];
  for(const r of setup.factions){
    const f=state.factions[r.id];
    if(!f?.exists||f.stub||f.nominal_house)continue;
    const identity=collectiveIdentity(f);
    if(r.kind==='collective'&&(!identity||identity.generation!==r.generation))continue;
    if(r.kind==='ordinary'&&identity)continue;
    const id:Identity = identity?{id:r.id,...identity}:{id:r.id,generation:r.generation,revision:JSON.stringify([f.head,f.leadership_head_changed_month??null])};
    const conflict=(r.id===a||r.id===b)&&enemy(relationKind(state,a,b));
    const other=state.relations.some(rel=>rel.between.includes(r.id)&&enemy(rel.kind)&&!samePair(rel.between,a,b));
    actors.push({identity:id,canNegotiate:r.kind==='collective'?(r.revision===id.revision?r.negotiation:null):canAct(state,r.id),benefit:{avoidedLoss:f.exhaustion+(conflict?10:0),otherOpportunity:other?10:0,concessionCost:10}});
  }
  for(const i of setup.institutions)if(i.active)actors.push({identity:i.identity,canNegotiate:i.negotiation,benefit:i.benefit});
  return actors;
}
function factionAssent(state:State,setup:MediationSetup,p:ManagedPair,actor:Actor,actors:Actor[],month:number):Choice {
  const reg=setup.factions.find(f=>f.id===actor.identity.id);
  if(!reg||reg.generation!==actor.identity.generation)return null;
  if(actor.canNegotiate!==true)return actor.canNegotiate===false?false:null;
  if(reg.kind==='ordinary')return positive(actor.benefit);
  const other=p.parties.find(id=>id!==reg.id);
  if(!other||!p.parties.includes(reg.id))return null;
  const counterpart=actors.find(a=>a.identity.id===other);
  if(!counterpart)return null;
  const generation=collectiveIdentity(state.factions[other])?.generation??null;
  const verdict=collectiveMandate(state.factions[reg.id],other,'make_peace',month,generation).assent;
  if(verdict!==true)return verdict;
  return positive(actor.benefit);
}
function localEvidence(setup:MediationSetup,actor:Identity,key:string):LocalEvidence|undefined {
  const records=setup.evidence.filter(r=>r.terms===key&&sameIdentity(r.actor,actor));
  return records.length===1?records[0]:undefined;
}
function matchingBattle(core:IncidentEngine,p:ManagedPair,month:number):boolean {
  return core.chronicle.some(e=>e.month_index===month&&e.kind==='battle'&&typeof e.roles.attacker==='string'&&typeof e.roles.defender==='string'&&samePair(p.parties,e.roles.attacker,e.roles.defender));
}
/** State and chronicle are real IncidentEngine state. Explicit opt-in guards
 * prevent the existing automatic peace/alliance path from bypassing the modeled consent. */
export class MediatedPeaceSimulation {
  protected static readonly allowsCooperation: boolean = false;
  private readonly pairPolicy:string;
  protected constructor(readonly core:IncidentEngine,readonly setup:MediationSetup,private readonly ledgers:Ledger[],protected readonly retired:{id:string;generation:string}[],private readonly versions:Record<string,string[]>,protected serial:number){this.pairPolicy=JSON.stringify(setup.pairs);}
  static start(world:State,setup:MediationSetup,options:EngineOptions={}):MediatedPeaceSimulation {
    const s=structuredClone(setup);checkSetup(world,s);
    if(!this.allowsCooperation&&s.pairs.some(p=>p.cooperation))throw new Error("cooperation requires full mediation driver");s.pairs.sort((a,b)=>cmp(pairKey(a),pairKey(b)));
    const w=structuredClone(world);
    w.mediated_pairs=s.pairs.map(p=>[...p.parties]);
    return new this(new IncidentEngine(w,options),s,s.pairs.map(()=>[]),[],{},0);
  }
  static resume(snapshot:MediationSnapshot):MediatedPeaceSimulation {
    const s=structuredClone(snapshot);
    if(s.format!=='mediated-v1'||s.ledgers.length!==s.setup.pairs.length||!Number.isSafeInteger(s.serial)||s.serial<0)throw new Error('invalid mediated snapshot');
    // The research-only civil ledger has no monthly world projection yet.
    if(s.ledgers.some(l=>l.some(e=>e.terms.purpose!=='peace'&&e.terms.purpose!=='alliance')))throw new Error('unsupported monthly mediation purpose');
    checkSetup(s.core.state,s.setup);
    if(!this.allowsCooperation&&(s.setup.pairs.some(p=>p.cooperation)||s.ledgers.some(l=>l.some(e=>e.terms.purpose==="alliance"))))throw new Error("cooperation requires full mediation driver");
    if(JSON.stringify(s.core.state.mediated_pairs)!==JSON.stringify(s.setup.pairs.map(p=>p.parties)))throw new Error('managed pairs missing from snapshot');
    return new this(IncidentEngine.fromSnapshot(s.core),s.setup,s.ledgers,s.retired,s.versions,s.serial);
  }
  snapshot():MediationSnapshot {return structuredClone({format:'mediated-v1',core:this.core.toSnapshot(),setup:this.setup,ledgers:this.ledgers,retired:this.retired,versions:this.versions,serial:this.serial});}
  ledger(index=0):Ledger {return structuredClone(this.ledgers[index]);}
  private retirement(){
    for(const reg of this.setup.factions){
      const f=this.core.state.factions[reg.id], c=collectiveIdentity(f);
      if(!f?.exists||(reg.kind==='collective'&&(f.collective_diplomacy?.active===false||(c&&c.generation!==reg.generation))))this.retire(reg.id,reg.generation);
    }
    for(const i of this.setup.institutions)if(!i.active)this.retire(i.identity.id,i.identity.generation);
    const generations=new Map([...this.setup.factions.map(f=>[f.id,f.generation] as const),...this.setup.institutions.map(i=>[i.identity.id,i.identity.generation] as const)]);
    for(const ledger of this.ledgers)for(const episode of ledger)for(const identity of [...episode.terms.parties,...episode.terms.implementers]){
      const now=generations.get(identity.id);if(now!==undefined&&now!==identity.generation)this.retire(identity.id,identity.generation);
    }
  }
  private versionCurrent(identity:Identity):boolean {
    const key=JSON.stringify([identity.id,identity.generation]);
    const versions=this.versions[key]??(this.versions[key]=[]);
    if(versions.at(-1)===identity.revision)return true;
    if(versions.includes(identity.revision))return false;
    versions.push(identity.revision);return true;
  }
  private retire(id:string,generation:string){if(!this.retired.some(r=>r.id===id&&r.generation===generation))this.retired.push({id,generation});}
  stepMonth(month:number):void {
    // Reject structural roster/pair mutations before the core step. Evidence and current authority are mutable observations.
    checkSetup(this.core.state,this.setup);
    if(JSON.stringify(this.setup.pairs)!==this.pairPolicy||JSON.stringify(this.core.state.mediated_pairs)!==JSON.stringify(this.setup.pairs.map(p=>p.parties)))throw new Error('managed pair modification requires a new experiment');
    // Only a fulfilled ledger agreement may protect a landless collective.
    // Reconstruct on each month/reopen; a managed pair or a preexisting relation alone is not proof.
    const ctx=this.core.ctx, prior=ctx.fulfilledMediatedAlliances;
    const current=(identity:Identity)=>{
      const reg=this.setup.factions.find(f=>f.id===identity.id),f=this.core.state.factions[identity.id];
      return !!f?.exists&&reg?.generation===identity.generation
        &&(reg.kind==='ordinary'||collectiveIdentity(f)?.generation===identity.generation)
        &&!this.retired.some(r=>r.id===identity.id&&r.generation===identity.generation);
    };
    ctx.fulfilledMediatedAlliances=this.setup.pairs.filter((p,i)=>p.cooperation
      &&this.ledgers[i].some(e=>e.terms.purpose==='peace'&&e.stage==='fulfilled'&&e.terms.parties.every(current))
      &&this.ledgers[i].some(e=>e.terms.purpose==='alliance'&&e.stage==='fulfilled'&&e.terms.parties.every(current))).map(p=>p.parties);
    try{this.core.stepMonth(month);}finally{ctx.fulfilledMediatedAlliances=prior;}
    this.retirement();
    for(let i=0;i<this.setup.pairs.length;i++)this.stepPair(i,month);
    validateInvariants(this.core.state);
  }
  private stepPair(i:number,month:number){
    const p=this.setup.pairs[i], [a,b]=p.parties, state=this.core.state, ctx=this.core.ctx;
    const actors=currentActors(state,this.setup,p).filter(x=>!this.retired.some(r=>r.id===x.identity.id&&r.generation===x.identity.generation)&&this.versionCurrent(x.identity));
    const get=(id:string)=>actors.find(x=>x.identity.id===id);
    const signatures:Signature[]=[],performed:Observation['performed'][number][]=[],breaches:Observation['breaches'][number][]=[];
    const prior=this.ledgers[i];
    const before=prior.filter(e=>e.terms.purpose==='peace'); const relation=relationKind(state,a,b), conflict=matchingBattle(this.core,p,month);
    const cease=campaignsBetween(state,a,b).length===0&&!conflict&&(relation===null||enemy(relation)||relation==='truce');
    for(const episode of before){
      const t=episode.terms,key=termsKey(t);
      // Ongoing local performance must be positively observed as violated, not merely unknown.
      const localBreach=episode.stage==='fulfilled'&&t.implementers.some(person=>{
        if(p.parties.includes(person.id))return false;
        const actor=get(person.id);return actor!==undefined&&sameIdentity(actor.identity,person)&&localEvidence(this.setup,person,key)?.performed===false;
      });
      if(episode.stage==='fulfilled'&&(localBreach||conflict||!['truce','alliance'].includes(relation??'')))breaches.push({terms:key,month});
      if(episode.stage!=='proposed'&&episode.stage!=='agreed')continue;
      for(const person of (episode.stage==='proposed'?t.parties:t.implementers)){
        const actor=get(person.id);if(!actor||!sameIdentity(actor.identity,person))continue;
        const isParty=p.parties.includes(person.id), evidence=localEvidence(this.setup,person,key);
        const decision=isParty?factionAssent(state,this.setup,p,actor,actors,month):evidence?.assent??null;
        signatures.push({actor:person,terms:key,phase:episode.stage==='proposed'?'negotiate':'perform',decision,from:month,until:month+1});
        if(episode.stage==='agreed'&&cease&&(isParty||evidence?.performed===true))performed.push({actor:person,terms:key,month});
      }
    }
    const snapshot:Observation={month,actors,contacts:this.setup.contacts,signatures,performed,breaches,retired:this.retired};
    let next=advance(before,snapshot);
    for(let j=0;j<before.length;j++){
      const old=before[j], e=next[j];if(old.stage===e.stage&&old.reason===e.reason)continue;
      const record=ctx.emit('mediation_transition',{roles:{factions:[a,b]},outcome:{proposal:e.terms.id,stage:e.stage,reason:e.reason}});
      if(old.stage!=='fulfilled'&&e.stage==='fulfilled'){
        const previous=relationKind(state,a,b);
        const changed=ctx.emit('relation_changed',{roles:{factions:[a,b]},causalLinks:[record.incident_id],outcome:{relation:'truce',previous,reason:'mediated_peace_fulfilled'}});
        if(previous==='truce'){
          // Replace military temporary truce by the explicitly fulfilled indefinite agreement.
          const r=state.relations.find(r=>samePair(r.between,a,b))!;
          const prior=structuredClone(r); const replacement={between:r.between.slice(),kind:'truce'};
          state.relations=state.relations.map(x=>x===r?replacement:x);
          changed.state_diffs.push({path:'relations',before:prior,after:structuredClone(replacement)});
        }else setPairRelation(ctx,changed.state_diffs,a,b,'truce');
      }
      if(old.stage==='fulfilled'&&e.stage==='ended'&&['truce','alliance'].includes(relationKind(state,a,b)??'')){
        const kind=e.reason==='breach'?'hostile':null;
        const changed=ctx.emit('relation_changed',{roles:{factions:[a,b]},causalLinks:[record.incident_id],outcome:{relation:kind,previous:relationKind(state,a,b),reason:'mediated_peace_ended'}});
        setPairRelation(ctx,changed.state_diffs,a,b,kind);
      }
    }
    if(enemy(relationKind(state,a,b))&&!next.some(e=>e.stage!=='ended')&&!next.some((e,j)=>before[j]?.stage!=='ended'&&e.stage==='ended')){
      const x=get(a),y=get(b),implementers=[...new Set([...p.parties,...p.implementers])].map(get);
      if(x&&y&&implementers.every(Boolean)){
        const t:Terms={id:'med-'+(this.serial+1),purpose:'peace',parties:[x.identity,y.identity],implementers:implementers.map(a=>a!.identity),expires:month+12,obligations:['cessation']};
        for(const mediator of [null,...[...new Set(p.mediators)].sort(cmp)]){
          const out=propose(next,t,snapshot,mediator);
          if(out!==next){next=out;this.serial++;ctx.emit('mediation_transition',{roles:{factions:[a,b]},outcome:{proposal:t.id,stage:'proposed',reason:'delivered',mediator}});break;}
        }
      }
    }
    // Preserve chronological issue order even though the dependent agreement is evaluated separately.
    const cooperation=prior.filter(e=>e.terms.purpose==='alliance');
    const allied=p.cooperation?this.stepCooperation(p,month,actors,next,cooperation):cooperation;
    const byId=new Map([...next,...allied].map(e=>[e.terms.id,e]));
    this.ledgers[i]=[...prior.map(e=>byId.get(e.terms.id)!),...[...next,...allied].filter(e=>!prior.some(o=>o.terms.id===e.terms.id))];
  }
  protected stepCooperation(_p:ManagedPair,_month:number,_actors:Actor[],_peace:Ledger,_before:Ledger):Ledger {
    throw new Error("cooperation requires full mediation driver");
  }
}

/** Full research driver retains the same peace logic plus independent military cooperation. */
export class MediatedSimulation extends MediatedPeaceSimulation {
  protected static override readonly allowsCooperation = true;
  static override start(world:State,setup:MediationSetup,options:EngineOptions={}):MediatedSimulation {
    return super.start(world,setup,options) as MediatedSimulation;
  }
  static override resume(snapshot:MediationSnapshot):MediatedSimulation {
    return super.resume(snapshot) as MediatedSimulation;
  }
  protected override stepCooperation(p:ManagedPair,month:number,actors:Actor[],peace:Ledger,before:Ledger):Ledger {
    const [a,b]=p.parties, state=this.core.state,ctx=this.core.ctx,cfg=this.core.config;
    const parent=peace.find(e=>e.stage==='fulfilled');
    const safe=!!parent&&['truce','alliance'].includes(relationKind(state,a,b)??'')
      &&!matchingBattle(this.core,p,month)&&campaignsBetween(state,a,b).length===0;
    // Same current parties, but a new choice and a different incentive from cessation.
    // Preserve the direction of the offer: the proposer and acceptor have different
    // thresholds and mandates. Reevaluate the motives, not the signed scope.
    const termsByParty=new Map(p.parties.map(id=>{
      const other=id===a?b:a,f=state.factions[id],terms=allianceTerms(state,cfg,id,other);
      const eligible=f.exists&&!isDiplomaticallyCollapsed(state,id,other)&&(f.independent_since_month==null||month-f.independent_since_month>=cfg.DIPLOMACY_SETTLE_MONTHS);
      return [id,{score:terms.score,motive:eligible&&(terms.common_enemy||terms.adjacent_threat)}] as const;
    }));
    const qualified=(id:string,threshold:number)=>{const t=termsByParty.get(id)!;return t.motive&&t.score>=threshold;};
    const eligibleProposers=p.parties.filter(id=>qualified(id,cfg.ALLIANCE_PROPOSE_THRESHOLD)&&qualified(id===a?b:a,cfg.ALLIANCE_ACCEPT_THRESHOLD))
      .sort((x,y)=>termsByParty.get(y)!.score-termsByParty.get(x)!.score);
    const authorityFor=(id:string,proposer:string|undefined):Choice=>{
      const actor=actors.find(x=>x.identity.id===id);
      if(!actor||proposer===undefined)return null;
      const f=state.factions[id],other=id===a?b:a,authority=actor.canNegotiate;
      if(!collectiveIdentity(f))return authority;
      const generation=collectiveIdentity(state.factions[other])?.generation??null;
      const assent=collectiveMandate(f,other,id===proposer?'propose_alliance':'accept_alliance',month,generation).assent;
      return [authority,assent].includes(false)?false:authority===true&&assent===true?true:null;
    };
    const proposer=before.find(e=>e.stage!=='ended')?.terms.proposer
      ??eligibleProposers.find(id=>p.parties.every(party=>authorityFor(party,id)===true))??eligibleProposers[0];
    const choices=actors.map(actor=>{
      if(!p.parties.includes(actor.identity.id))return actor;
      const id=actor.identity.id;
      const motive=proposer!==undefined&&qualified(id,id===proposer?cfg.ALLIANCE_PROPOSE_THRESHOLD:cfg.ALLIANCE_ACCEPT_THRESHOLD);
      return {...actor,canNegotiate:authorityFor(id,proposer),benefit:{avoidedLoss:motive?1:0,otherOpportunity:0,concessionCost:0}};
    });
    const get=(id:string)=>choices.find(x=>x.identity.id===id);
    const signatures:Signature[]=[],performed:Observation['performed'][number][]=[],breaches:Observation['breaches'][number][]=[];
    // A destroyed parent closes even a pending dependent proposal. Core hostility is not undone.
    const closed=before.map(e=>!safe&&e.stage!=='ended'?{...e,stage:'ended' as const,reason:'peace-unavailable',lastMonth:month,history:[...e.history,{month,stage:'ended' as const,reason:'peace-unavailable'}]}:e);
    if(safe)for(const e of before){
      const t=e.terms,key=termsKey(t);
      if(e.stage==='fulfilled'){
        if(relationKind(state,a,b)!=='alliance'||t.implementers.some(who=>{
          if(p.parties.includes(who.id))return false;
          const current=get(who.id);
          return current!==undefined&&sameIdentity(current.identity,who)&&localEvidence(this.setup,who,key)?.performed===false;
        }))breaches.push({terms:key,month});
        continue;
      }
      if(e.stage==='ended')continue;
      for(const who of e.stage==='proposed'?t.parties:t.implementers){
        const actor=get(who.id);if(!actor||!sameIdentity(actor.identity,who))continue;
        const party=p.parties.includes(who.id),ev=localEvidence(this.setup,who,key);
        const decision=party?(actor.canNegotiate===true?positive(actor.benefit):actor.canNegotiate):ev?.assent??null;
        signatures.push({actor:who,terms:key,phase:e.stage==='proposed'?'negotiate':'perform',decision,from:month,until:month+1});
        if(e.stage==='agreed'&&((party&&decision===true)||(!party&&ev?.performed===true)))performed.push({actor:who,terms:key,month});
      }
    }
    const observation:Observation={month,actors:choices,contacts:this.setup.contacts,signatures,performed,breaches,retired:this.retired};
    let next=advance(closed,observation);
    for(let j=0;j<before.length;j++){
      const old=before[j],e=next[j];if(old.stage===e.stage&&old.reason===e.reason)continue;
      const event=ctx.emit('mediation_transition',{roles:{factions:[a,b]},outcome:{proposal:e.terms.id,purpose:'alliance',stage:e.stage,reason:e.reason}});
      if(old.stage!=='fulfilled'&&e.stage==='fulfilled'&&relationKind(state,a,b)==='truce'){
        const record=ctx.emit('alliance_formed',{roles:{factions:[a,b],proposers:[e.terms.proposer!]},causalLinks:[event.incident_id],outcome:{relation:'alliance',previous:'truce',reason:null,method:'mediated',accept_score:termsByParty.get(e.terms.proposer===a?b:a)!.score}});
        setPairRelation(ctx,record.state_diffs,a,b,'alliance');
        // Use the same downstream effects as the existing alliance resolution.
        const formed=state.relations.find(r=>r.kind==='alliance'&&samePair(r.between,a,b))!;
        const ta=factionTotalTroops(state,a),tb=factionTotalTroops(state,b),hi=Math.max(ta,tb);
        if(hi>0){
          formed.alliance_baseline_percent=floorDiv(Math.min(ta,tb)*100,hi);
          const diff=record.state_diffs.find(d=>d.path==='relations')!;
          diff.after=structuredClone(formed);
        }
        raiseAffinityFloor(ctx,record.state_diffs,a,b,cfg.AFFINITY_ALLIANCE_FLOOR);
        abortCampaignsBetween(ctx,a,b,record.incident_id);
        reconcileInfiltrations(ctx,record.incident_id);
      }
      if(old.stage==='fulfilled'&&e.stage==='ended'&&safe&&relationKind(state,a,b)==='alliance'){
        const record=ctx.emit('alliance_dissolved',{roles:{factions:[a,b]},causalLinks:[event.incident_id],outcome:{relation:'truce',previous:'alliance',reason:'mediated_alliance_ended'}});
        setPairRelation(ctx,record.state_diffs,a,b,'truce');
        addAffinity(ctx,record.state_diffs,a,b,-cfg.AFFINITY_DISSOLUTION_LOSS);
      }
    }
    const parties=[get(a),get(b)],implementers=[...new Set([...p.parties,...p.implementers])].map(get);
    // No same-month upgrade: first observe a fulfilled peace, then a new proposal.
    if(safe&&parent!.history.some(h=>h.stage==='fulfilled'&&h.month<month)&&relationKind(state,a,b)==='truce'
      &&!next.some(e=>e.stage!=='ended')&&!next.some((e,j)=>before[j]?.stage!=='ended'&&e.stage==='ended')
      &&proposer!==undefined&&parties.every(x=>x&&positive(x.benefit))&&implementers.every(Boolean)){
      const t:Terms={id:'med-'+(this.serial+1),purpose:'alliance',proposer,parties:[parties[0]!.identity,parties[1]!.identity],implementers:implementers.map(x=>x!.identity),expires:month+12,obligations:['cooperation',parent!.terms.id]};
      for(const mediator of [null,...[...new Set(p.mediators)].sort(cmp)]){
        const out=propose(next,t,observation,mediator);
        if(out!==next){
          next=out;this.serial++;
          const cause=ctx.chronicle.find(e=>e.kind==='mediation_transition'&&e.outcome.proposal===parent!.terms.id&&e.outcome.stage==='fulfilled');
          ctx.emit('mediation_transition',{roles:{factions:[a,b]},causalLinks:[cause?.incident_id],outcome:{proposal:t.id,purpose:'alliance',stage:'proposed',reason:'delivered',mediator}});break;
        }
      }
    }
    return next;
  }
}
/** Use actual world transforms, plus a separate bijection for non-faction actors.
 * Setup evidence is proposal-specific and must be generated only after proposals are issued. */
export function transformMediationInput(world:State,setup:MediationSetup,years=0,anonymous=true){
  if(setup.evidence.length)throw new Error('transform initial setup only; resume already issued terms via snapshot');
  const base=anonymous?anonymizedWorld(world):{world:structuredClone(world),maps:{factions:Object.fromEntries(Object.keys(world.factions).map(id=>[id,id]))}};
  const institutionIds=Object.fromEntries(setup.institutions.map(x=>x.identity.id).sort(cmp).map((id,i)=>[id,anonymous?'institution_'+String(i+1).padStart(4,'0'):id]));
  const sub=(id:string)=>base.maps.factions[id]??institutionIds[id]??id;
  const s=structuredClone(setup);s.factions.forEach(f=>{f.id=sub(f.id);});s.institutions.forEach(i=>{i.identity.id=sub(i.identity.id);});
  s.pairs=s.pairs.map(p=>({parties:[sub(p.parties[0]),sub(p.parties[1])],implementers:p.implementers.map(sub),mediators:p.mediators.map(sub),...(p.cooperation!==undefined?{cooperation:p.cooperation}:{})}));
  s.contacts=s.contacts.map(([a,b])=>[sub(a),sub(b)]);
  return {world:years?timeShiftedWorld(base.world,years).world:base.world,setup:s,maps:{factions:base.maps.factions,institutions:institutionIds}};
}
