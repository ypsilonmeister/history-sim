import { describe, expect, it } from 'vitest';
import { MediatedSimulation, MediatedPeaceSimulation, transformMediationInput } from './mediatedSimulation.ts';
import type { MediationSetup } from './mediatedSimulation.ts';
import { termsKey } from './mediatedDiplomacy.ts';
import { IncidentConfig, IncidentEngine } from './engine.ts';
import { affinityOf, allianceTerms, canAct } from './repertoire.ts';
import { factionTotalTroops, invasionDecisionMaker, isCollapsed } from './state.ts';
import { relationKind } from './relations.ts';
import { START } from '../../test-fixtures/twoSides.ts';
import { toyWorld } from '../../../scripts/measure-kaga-asakura.ts';
import type { Choice } from './mediatedDiplomacy.ts';

function fixture(assent:Choice=true, common=false) {
  const {w}=toyWorld(common,true,'hostile');
  for(const r of Object.values(w.regions)){r.neighbors=[];r.mobilizable_troops=0;}
  const a=w.factions.a; a.head=null;a.status='regency';w.persons['head-a'].role='retainer';
  for(const f of Object.values(w.factions)){f.exhaustion=75;}
  a.collective_diplomacy={active:true,generation:'g-a',revision:'r1',mandates:[
    {id:'peace',generation:'g-a',revision:'r1',counterpart:'b',purpose:'make_peace',from_month:START,expires_month:START+120,assent},
  ]};
  const setup:MediationSetup={factions:[{id:'a',generation:'g-a',kind:'collective',revision:'r1',negotiation:true},{id:'b',generation:'g-b',kind:'ordinary',negotiation:true}],institutions:[
    {identity:{id:'broker',generation:'g-broker',revision:'r1'},active:true,negotiation:true,benefit:{avoidedLoss:30,otherOpportunity:0,concessionCost:10}},
    {identity:{id:'local',generation:'g-local',revision:'r1'},active:true,negotiation:null,benefit:{avoidedLoss:0,otherOpportunity:0,concessionCost:0}},
  ],pairs:[{parties:['a','b'],implementers:['local','local'],mediators:['broker']}],contacts:[['a','broker'],['b','broker']],evidence:[]};
  return {w,setup};
}
function run(assent:Choice=true, opts?:{localConsent?:Choice;performed?:Choice;noMediator?:boolean;oneSide?:boolean;lowBenefit?:boolean;initialLow?:boolean;breach?:boolean;anonymous?:boolean;shift?:number;direct?:boolean}){
  const {w,setup}=fixture(assent);
  if(opts?.noMediator)setup.pairs[0].mediators=[];
  if(opts?.oneSide)setup.contacts=[['a','broker']];
  if(opts?.direct)setup.contacts=[['a','b']];
  if(opts?.lowBenefit||opts?.initialLow){w.factions.a.exhaustion=0;w.factions.b.exhaustion=0;}
  const transformed=transformMediationInput(w,setup,opts?.shift??0,opts?.anonymous??false);
  const start=START+(opts?.shift??0)*12, a=transformed.maps.factions.a,b=transformed.maps.factions.b,local=transformed.maps.institutions.local;
  const sim=MediatedSimulation.start(transformed.world,transformed.setup,{amplitude:0,worldSeed:0,config:new IncidentConfig({HOSTILE_SOFTEN_MONTHS:0,...(opts?.lowBenefit?{OVER_CAPACITY_EXHAUSTION:0}:{})}),interventions:opts?.breach?[{month_index:start+5,kind:'set_relation',between:[a,b],relation:'hostile'}]:[]});
  const summary=[];
  for(let m=start;m<start+5;m++){
    sim.stepMonth(m);
    const ledger=sim.ledger();
    summary.push([ledger.at(-1)?.stage??null,ledger.at(-1)?.reason??null,relationKind(sim.core.state,a,b)]);
    if(m===start&&ledger.length){
      const identity=sim.setup.institutions.find(i=>i.identity.id===local)!.identity;
      sim.setup.evidence.push({actor:identity,terms:termsKey(ledger[0].terms),assent:opts?.localConsent===undefined?true:opts.localConsent,performed:opts?.performed===undefined?true:opts.performed});
    }
  }
  return {sim,summary,a,b,local,start};
}
function hasPeace(sim:MediatedSimulation){return sim.core.chronicle.some(e=>e.kind==='relation_changed'&&e.outcome.reason==='mediated_peace_fulfilled');}

describe('opt-in real monthly mediated diplomacy',()=>{
  it('peace-only entry has identical peace results and rejects an alliance configuration',()=>{
    const {w,setup}=fixture();
    const full=MediatedSimulation.start(w,setup),peace=MediatedPeaceSimulation.start(w,setup);
    for(let m=START;m<START+4;m++){full.stepMonth(m);peace.stepMonth(m);expect(peace.snapshot()).toEqual(full.snapshot());}
    const saved=peace.snapshot();
    expect(MediatedPeaceSimulation.resume(saved).snapshot()).toEqual(saved);
    setup.pairs[0].cooperation=true;
    expect(()=>MediatedPeaceSimulation.start(w,setup)).toThrow('cooperation requires full mediation driver');
    expect(()=>MediatedSimulation.start(w,setup)).not.toThrow();
  });
  it('rejects isolated civil compacts at the real monthly snapshot boundary',()=>{
    const {sim}=run();
    const snapshot=sim.snapshot();
    snapshot.ledgers[0]=snapshot.ledgers[0].map(e=>({...e,terms:{...e.terms,purpose:'civil' as const}}));
    expect(()=>MediatedSimulation.resume(snapshot)).toThrow('unsupported monthly mediation purpose');
  });
  it('mediator delivery, separate agreement, actual region performance yields real relation with no common enemy or military edge',()=>{
    const {sim,summary,a,b}=run();
    expect(summary.slice(0,3)).toEqual([['proposed','delivered','hostile'],['agreed','parties-agreed','hostile'],['fulfilled','performance-confirmed','truce']]);
    expect(relationKind(sim.core.state,a,b)).toBe('truce');expect(hasPeace(sim)).toBe(true);
    expect(sim.core.state.factions[a].head).toBeNull();
    expect(Object.values(sim.core.state.regions).every(r=>r.neighbors.length===0)).toBe(true);
    expect(sim.core.chronicle.filter(e=>e.kind==='invasion_launched'&&e.roles.attacker===a)).toHaveLength(0);
    expect(sim.core.state.factions.local).toBeUndefined();expect(sim.core.state.factions.broker).toBeUndefined();
    const change=sim.core.chronicle.find(e=>e.outcome.reason==='mediated_peace_fulfilled')!;
    expect(change.state_diffs).toHaveLength(1);expect(change.causal_links).toHaveLength(1);
  });
  it.each([false,null] as const)('collective %s stays unfulfilled',assent=>{
    const {sim}=run(assent);expect(hasPeace(sim)).toBe(false);expect(sim.ledger()[0].stage).toBe('proposed');
  });
  it.each([{localConsent:false},{localConsent:null},{performed:false},{performed:null},{noMediator:true},{oneSide:true},{lowBenefit:true}])('negative control %j does not form treaty',opts=>{
    expect(hasPeace(run(true,opts).sim)).toBe(false);
  });
  it('initially low benefit can turn positive through actual engine exhaustion',()=>{
    const result=run(true,{initialLow:true});
    expect(result.sim.core.state.factions.a.exhaustion).toBeGreaterThan(0);
    expect(hasPeace(result.sim)).toBe(true);
  });
  it('direct contact works independently of intermediary, even without geographic neighbors',()=>{
    expect(hasPeace(run(true,{direct:true,noMediator:true}).sim)).toBe(true);
  });
  it('real anonymization and 100-year time transform yield identical relative transition sequence',()=>{
    const original=run();const transformed=run(true,{anonymous:true,shift:100});
    expect(transformed.summary).toEqual(original.summary);
    expect(transformed.sim.ledger()[0].terms.implementers).toHaveLength(3);
    expect(transformed.sim.ledger()[0].terms.parties[0].id).not.toBe('a');
  });
  it('core and mediation ledger survive JSON checkpoint and a breach opens a fresh proposal',()=>{
    const original=run(true,{breach:true});const {sim,a,b,start,local}=original;
    const restored=MediatedSimulation.resume(JSON.parse(JSON.stringify(sim.snapshot())));
    for(let m=start+5;m<=start+10;m++){
      for(const s of [sim,restored]){s.stepMonth(m);const l=s.ledger();if(l.length===2&&l[1].stage==='proposed'&&!s.setup.evidence.some(e=>e.terms===termsKey(l[1].terms))){
        const identity=s.setup.institutions.find(i=>i.identity.id===local)!.identity;
        s.setup.evidence.push({actor:identity,terms:termsKey(l[1].terms),assent:true,performed:true});
      }}
      expect(restored.snapshot()).toEqual(sim.snapshot());
    }
    expect(sim.ledger().map(e=>e.stage)).toEqual(['ended','fulfilled']);
    expect(sim.ledger()[0].reason).toBe('breach');expect(sim.ledger()[1].terms.id).not.toBe(sim.ledger()[0].terms.id);
    expect(relationKind(sim.core.state,a,b)).toBe('truce');
  });
  it('legacy model cannot bypass explicit managed-pair consent; ordinary default does not contain gate state',()=>{
    const {w,setup}=fixture(true,true);
    for(const [id,r] of Object.entries(w.regions))r.neighbors=Object.keys(w.regions).filter(other=>other!==id);
    const plain=new IncidentEngine(w,{amplitude:0,worldSeed:0});expect(plain.state.mediated_pairs).toBeUndefined();
    // With both common enemy and adjacency, the older engine can make peace; managed setup lacks contacts.
    setup.contacts=[];
    const mediated=MediatedSimulation.start(w,setup,{amplitude:0,worldSeed:0});
    plain.stepMonth(START);mediated.stepMonth(START);
    expect(relationKind(plain.state,'a','b')).toBe('truce');
    expect(relationKind(mediated.core.state,'a','b')).not.toBe('truce');
  });
  it('missing negotiation right and reused representative revision fail closed',()=>{
    const {w,setup}=fixture();
    const sim=MediatedSimulation.start(w,setup,{amplitude:0,worldSeed:0,config:new IncidentConfig({HOSTILE_SOFTEN_MONTHS:0})});
    sim.setup.factions[0].negotiation=null;
    sim.stepMonth(START);sim.stepMonth(START+1);
    expect(sim.ledger()[0].reason).toBe('authority-held');
    const collective=sim.core.state.factions.a.collective_diplomacy!;
    collective.revision='r2';sim.setup.factions[0].revision='r2';sim.setup.factions[0].negotiation=true;
    sim.stepMonth(START+2);expect(sim.ledger()[0].reason).toBe('scope-revised');
    collective.revision='r1';sim.setup.factions[0].revision='r1';
    sim.stepMonth(START+3);expect(sim.ledger()).toHaveLength(1);
    expect(hasPeace(sim)).toBe(false);
  });
  it('old regional performance evidence cannot execute the new agreement after a real relation intervention',()=>{
    const {sim,start}=run(true,{breach:true});
    for(let m=start+5;m<=start+9;m++)sim.stepMonth(m);
    expect(sim.ledger().map(e=>e.stage)).toEqual(['ended','agreed']);
    expect(sim.ledger()[1].reason).toBe('performance-unknown');
    expect(sim.core.chronicle.filter(e=>e.outcome.reason==='mediated_peace_fulfilled')).toHaveLength(1);
  });
  it('structural local implementers cannot be removed from an already scoped agreement',()=>{
    const {w,setup}=fixture();const sim=MediatedSimulation.start(w,setup);
    sim.stepMonth(START);const before=sim.core.toSnapshot();sim.setup.pairs[0].implementers=[];
    expect(()=>sim.stepMonth(START+1)).toThrow('managed pair modification');
    expect(sim.core.toSnapshot()).toEqual(before);
  });

  it('an existing landless collective can communicate and conclude a peace without creating territory or a head',()=>{
    const {w,setup}=fixture();w.regions['r-a'].controller='b';
    w.factions.a.landless={region:'r-a',incident_id:'inc-12-0001',since_month:0};
    const sim=MediatedSimulation.start(w,setup,{amplitude:0,worldSeed:0,config:new IncidentConfig({HOSTILE_SOFTEN_MONTHS:0})});
    sim.stepMonth(START);
    const term=sim.ledger()[0].terms;
    sim.setup.evidence.push({actor:sim.setup.institutions[1].identity,terms:termsKey(term),assent:true,performed:true});
    sim.stepMonth(START+1);sim.stepMonth(START+2);
    expect(hasPeace(sim)).toBe(true);expect(sim.core.state.factions.a.exists).toBe(true);expect(sim.core.state.factions.a.head).toBeNull();
    expect(Object.values(sim.core.state.regions).some(r=>r.controller==='a')).toBe(false);
  });

  it('observed local nonperformance, not missing evidence or revoked intention, generates real diplomatic breach and fresh peace',()=>{
    const {sim,a,b,start,local}=run();const old=sim.ledger()[0];
    const ev=sim.setup.evidence[0];ev.assent=false;ev.performed=null;
    sim.stepMonth(start+5);expect(relationKind(sim.core.state,a,b)).toBe('truce');
    ev.performed=false; // explicit current breach, not a preprogrammed relation intervention
    sim.stepMonth(start+6);expect(relationKind(sim.core.state,a,b)).toBe('hostile');
    expect(sim.ledger()[0].reason).toBe('breach');
    sim.stepMonth(start+7);const newTerms=sim.ledger()[1].terms;expect(newTerms.id).not.toBe(old.terms.id);
    sim.stepMonth(start+8);sim.stepMonth(start+9);
    expect(sim.ledger()[1].reason).toBe('performance-unknown');
    const identity=sim.setup.institutions.find(i=>i.identity.id===local)!.identity;
    sim.setup.evidence.push({actor:identity,terms:termsKey(newTerms),assent:true,performed:true});
    sim.stepMonth(start+10);expect(relationKind(sim.core.state,a,b)).toBe('truce');
    expect(sim.ledger().map(e=>e.stage)).toEqual(['ended','fulfilled']);
    expect(sim.core.chronicle.filter(e=>e.outcome.reason==='mediated_peace_ended')).toHaveLength(1);
    expect(sim.core.chronicle.filter(e=>e.outcome.reason==='mediated_peace_fulfilled')).toHaveLength(2);
  });

});

describe('independent cooperation after fulfilled peace',()=>{
  function create(opts:{common?:boolean;mandates?:Choice;accept?:Choice;propose?:Choice;adjacent?:boolean;affinity?:boolean;landless?:boolean;enabled?:boolean;defaultThreshold?:boolean;anonymous?:boolean;shift?:number}={}){
    const {w,setup}=fixture(true,opts.common??true);
    setup.pairs[0].cooperation=opts.enabled??true;
    if(opts.landless){
      w.regions['r-a'].controller='b';
      w.factions.a.landless={region:'r-a',incident_id:'inc-12-0001',since_month:START};
      w.factions.a.maintainable_troops=0;w.factions.a.treasury_supply=0;
      // Keep a common stronger third faction even after the synthetic loss of a's land.
      w.regions['r-c'].garrison=4000;w.factions.c.maintainable_troops=5000;
    }
    if(opts.adjacent){w.regions['r-a'].neighbors=['r-c'];w.regions['r-b'].neighbors=['r-c'];w.regions['r-c'].neighbors=['r-a','r-b'];}
    const c=w.factions.a.collective_diplomacy!;
    for(const purpose of ['propose_alliance','accept_alliance'] as const)c.mandates.push({
      ...c.mandates[0],id:purpose,purpose,assent:purpose==='accept_alliance'&&opts.accept!==undefined?opts.accept:purpose==='propose_alliance'&&opts.propose!==undefined?opts.propose:opts.mandates===undefined?true:opts.mandates
    });
    const input=transformMediationInput(w,setup,opts.shift??0,opts.anonymous??false);
    const sim=MediatedSimulation.start(input.world,input.setup,{amplitude:0,worldSeed:0,
      config:new IncidentConfig({HOSTILE_SOFTEN_MONTHS:0,...(opts.affinity?{AFFINITY_ENABLED:1}:{}),...(opts.defaultThreshold?{}:{ALLIANCE_PROPOSE_THRESHOLD:50,ALLIANCE_ACCEPT_THRESHOLD:50})})});
    const a=input.maps.factions.a,b=input.maps.factions.b,cid=input.maps.factions.c,local=input.maps.institutions.local,start=START+(opts.shift??0)*12;
    return {sim,a,b,cid,local,start};
  }
  type Case=ReturnType<typeof create>;
  function evidence(c:Case,purpose:'peace'|'alliance',assent:Choice=true,performed:Choice=true){
    const e=c.sim.ledger().filter(x=>x.terms.purpose===purpose&&x.stage!=='ended').at(-1)!;
    if(!e)throw Error('missing current '+purpose+' proposal');
    c.sim.setup.evidence.push({actor:c.sim.setup.institutions.find(x=>x.identity.id===c.local)!.identity,terms:termsKey(e.terms),assent,performed});
  }
  function step(c:Case,m:number){c.sim.stepMonth(c.start+m);return relationKind(c.sim.core.state,c.a,c.b);}
  function peace(c:Case){expect(step(c,0)).toBe('hostile');evidence(c,'peace');expect(step(c,1)).toBe('hostile');expect(step(c,2)).toBe('truce');}
  function ally(c:Case){
    peace(c);expect(step(c,3)).toBe('truce');expect(c.sim.ledger().at(-1)?.terms.purpose).toBe('alliance');
    evidence(c,'alliance');expect(step(c,4)).toBe('truce');expect(step(c,5)).toBe('alliance');
  }
  function noMilitary(c:Case){
    const state=c.sim.core.state;
    expect(isCollapsed(state,c.a)).toBe(true);
    expect(factionTotalTroops(state,c.a)).toBe(0);
    expect(state.factions[c.a].exists).toBe(true);
    expect(state.factions[c.a].head).toBeNull();
    expect(canAct(state,c.a)).toBe(false);
    expect(invasionDecisionMaker(state,c.a)).toBeNull();
    expect(c.sim.core.chronicle.filter(e=>e.kind==='invasion_launched'&&e.roles.attacker===c.a)).toHaveLength(0);
    expect(Object.values(state.regions).some(r=>r.controller===c.a)).toBe(false);
  }
  it('landless society survives and retains actually fulfilled alliance past ordinary dispersal period',()=>{
    const c=create({landless:true});ally(c);
    for(let m=6;m<=18;m++)expect(step(c,m)).toBe('alliance');
    noMilitary(c);
    expect(c.sim.ledger().map(e=>e.stage)).toEqual(['fulfilled','fulfilled']);
    expect(c.sim.core.state.relations.find(r=>r.between.includes(c.a)&&r.between.includes(c.b))?.alliance_baseline_percent).toBe(0);
  });
  it('unchanged default score of 63 permits peace but not alliance in the landless fixture',()=>{
    const c=create({landless:true,defaultThreshold:true});peace(c);
    expect(allianceTerms(c.sim.core.state,c.sim.core.config,c.a,c.b).score).toBe(63);
    for(let m=3;m<=18;m++)expect(step(c,m)).toBe('truce');
    noMilitary(c);expect(c.sim.ledger()).toHaveLength(1);
  });
  it('territorial loss after signing does not itself terminate managed alliance',()=>{
    const c=create();ally(c);
    // Synthetic month-boundary territorial observation, not a scripted historical event.
    c.sim.core.state.regions['r-a'].controller=c.b;
    c.sim.core.state.factions[c.a].landless={region:'r-a',incident_id:'inc-12-0001',since_month:c.start+6};
    for(let m=6;m<=18;m++)expect(step(c,m)).toBe('alliance');
    noMilitary(c);
  });
  it('actual loss by ordinary party still ends the real relation',()=>{
    const c=create();ally(c);
    c.sim.core.state.regions['r-b'].controller=c.cid;
    c.sim.core.state.factions[c.b].landless={region:'r-b',incident_id:'inc-12-0001',since_month:c.start+6};
    expect(step(c,6)).not.toBe('alliance');
    expect(c.sim.ledger().map(e=>e.stage)).toEqual(['ended','ended']);
  });
  it('explicit end of an active generation terminates old scope even if it still has territory',()=>{
    const c=create();ally(c);
    const oldFaction=structuredClone(c.sim.core.state.factions[c.a]);
    c.sim.core.state.factions[c.a].collective_diplomacy!.active=false;
    expect(step(c,6)).toBeNull();
    expect(c.sim.ledger().map(e=>e.stage)).toEqual(['ended','ended']);
    expect(c.sim.snapshot().retired).toContainEqual({id:c.a,generation:'g-a'});
    // Replay the former structurally valid authority observation, not just a flag on a successor.
    c.sim.core.state.factions[c.a]=oldFaction;
    for(const p of Object.values(c.sim.core.state.persons))if(p.faction===c.a&&p.role==='head')p.role='retainer';
    c.sim.core.state.relations.push({between:[c.a,c.b],kind:'hostile'});
    for(let m=7;m<=10;m++)expect(step(c,m)).not.toBe('alliance');
    expect(c.sim.ledger()).toHaveLength(2);
  });
  it('replacement generation cannot inherit old fulfilled peace or alliance',()=>{
    const c=create({landless:true});ally(c);
    const collective=c.sim.core.state.factions[c.a].collective_diplomacy!;
    collective.generation='g-a2';
    collective.mandates=collective.mandates.map(m=>({...m,generation:'g-a2',id:m.id+'-new'}));
    c.sim.setup.factions.find(r=>r.id===c.a)!.generation='g-a2';
    expect(step(c,6)).toBeNull();
    expect(c.sim.ledger().map(e=>e.stage)).toEqual(['ended','ended']);
    expect(c.sim.snapshot().retired).toContainEqual({id:c.a,generation:'g-a'});
    c.sim.core.state.relations.push({between:[c.a,c.b],kind:'hostile'});
    expect(step(c,7)).toBe('hostile');expect(step(c,8)).toBe('hostile');expect(step(c,9)).toBe('hostile');
    expect(c.sim.ledger().at(-1)?.reason).toBe('performance-unknown');
    evidence(c,'peace');expect(step(c,10)).toBe('truce');step(c,11);step(c,12);expect(step(c,13)).toBe('truce');
    evidence(c,'alliance');expect(step(c,14)).toBe('alliance');noMilitary(c);
  });
  it('landless society without current consent does not form alliance or disappear',()=>{
    const c=create({landless:true,mandates:null});peace(c);step(c,3);evidence(c,'alliance');
    for(let m=4;m<=18;m++)expect(step(c,m)).toBe('truce');
    noMilitary(c);
  });
  it('landless society without local observations stays at peace without acquiring resources',()=>{
    const c=create({landless:true});peace(c);step(c,3);step(c,4);
    for(let m=5;m<=18;m++)expect(step(c,m)).toBe('truce');
    noMilitary(c);expect(c.sim.ledger().some(e=>e.terms.purpose==='alliance'&&e.history.some(h=>h.reason==='performance-unknown'))).toBe(true);
  });
  it('landless society without shared motive stays at peace',()=>{
    const c=create({landless:true,common:false});peace(c);
    for(let m=3;m<=18;m++)expect(step(c,m)).toBe('truce');
    noMilitary(c);expect(c.sim.ledger()).toHaveLength(1);
  });
  it('non-managed alliance remains subject to physical collapse',()=>{
    const {w}=fixture();w.regions['r-a'].controller='b';
    w.factions.a.landless={region:'r-a',incident_id:'inc-12-0001',since_month:START};
    w.relations[0].kind='alliance';
    for(const pair of [undefined,[['a','c']] as [string,string][]]){
      w.mediated_pairs=pair;
      const plain=new IncidentEngine(w,{amplitude:0,worldSeed:0});
      plain.stepMonth(START);
      expect(relationKind(plain.state,'a','b')).toBeNull();
      expect(plain.state.factions.a.exists).toBe(true);
    }
  });
  it('managed pair alone cannot preserve a preexisting alliance without a fulfilled ledger',()=>{
    const {w,setup}=fixture();w.regions['r-a'].controller='b';
    w.factions.a.landless={region:'r-a',incident_id:'inc-12-0001',since_month:START};
    w.relations[0].kind='alliance';setup.pairs[0].cooperation=true;
    const sim=MediatedSimulation.start(w,setup,{amplitude:0});
    sim.stepMonth(START);expect(relationKind(sim.core.state,'a','b')).toBeNull();
    expect(sim.ledger()).toHaveLength(0);
    expect(sim.core.state.factions.a.exists).toBe(true);
    expect(sim.core.ctx.fulfilledMediatedAlliances).toBeUndefined();
  });
  it('anonymous and shifted landless case and JSON reopen agree at every later month',()=>{
    const c=create({landless:true}),d=create({landless:true,anonymous:true,shift:100});
    const old=d.sim.core.state.factions[d.a].landless!;
    expect(d.sim.core.state.regions[old.region]).toBeDefined();
    expect(old.since_month).toBe(d.start);expect(old.incident_id).toBe('inc-1212-0001');
    ally(c);ally(d);
    const restored={...c,sim:MediatedSimulation.resume(JSON.parse(JSON.stringify(c.sim.snapshot())))};
    for(let m=6;m<=18;m++){expect(step(c,m)).toBe(step(d,m));expect(step(restored,m)).toBe(relationKind(c.sim.core.state,c.a,c.b));expect(restored.sim.snapshot()).toEqual(c.sim.snapshot());}
    noMilitary(c);noMilitary(d);noMilitary(restored);
  });
  it('real monthly sequence needs new terms and does not give the collective a head',()=>{
    const c=create();ally(c);
    const l=c.sim.ledger();expect(l.map(e=>[e.terms.purpose,e.stage])).toEqual([['peace','fulfilled'],['alliance','fulfilled']]);
    expect(l[1].terms.id).not.toBe(l[0].terms.id);
    expect(l[1].terms.obligations).toContain(l[0].terms.id);expect(l[1].terms.proposer).toBe(c.b);
    expect(c.sim.core.state.factions[c.a].head).toBeNull();
    const event=c.sim.core.chronicle.find(e=>e.kind==='alliance_formed'&&e.outcome.method==='mediated')!;
    expect(event.state_diffs).toHaveLength(1);expect(event.causal_links).toHaveLength(1);
    expect(event.roles.proposers).toEqual([c.b]);
    const relation=c.sim.core.state.relations.find(r=>r.between.includes(c.a)&&r.between.includes(c.b))!;
    expect(relation.alliance_baseline_percent).toBeGreaterThan(0);
    expect(event.state_diffs[0].after).toEqual(relation);
  });
  it.each([{common:false},{enabled:false},{defaultThreshold:true}])('no novel alliance under %j',opts=>{
    const c=create(opts);peace(c);for(let m=3;m<=8;m++)expect(step(c,m)).toBe('truce');
    expect(c.sim.ledger().filter(e=>e.terms.purpose==='alliance')).toHaveLength(0);
  });
  it.each([{mandates:false},{mandates:null},{accept:false,propose:false},{accept:null,propose:null}])('peace mandate cannot supply fresh authority %j',opts=>{
    const c=create(opts);peace(c);step(c,3);evidence(c,'alliance');for(let m=4;m<=8;m++)expect(step(c,m)).toBe('truce');
    expect(c.sim.ledger().at(-1)?.stage).toBe('proposed');
  });
  it('ordinary proposer and collective acceptor use distinct current mandates',()=>{
    const c=create({propose:false});ally(c);expect(c.sim.ledger()[1].terms.proposer).toBe(c.b);
  });
  it('chooses the authorized direction, even when it has a lower proposal score',()=>{
    const c=create({accept:false,propose:true});peace(c);step(c,3);evidence(c,'alliance');step(c,4);
    expect(step(c,5)).toBe('alliance');expect(c.sim.ledger()[1].terms.proposer).toBe(c.a);
  });
  it('default thresholds do not turn an unavailable acceptor mandate into proposer authority',()=>{
    const c=create({defaultThreshold:true,adjacent:true,accept:false});peace(c);step(c,3);evidence(c,'alliance');step(c,4);
    expect(step(c,5)).toBe('truce');expect(c.sim.ledger()[1].terms.proposer).toBe(c.b);
  });
  it('existing default thresholds permit alliance when each has the needed strategic motive',()=>{
    const c=create({defaultThreshold:true,adjacent:true});peace(c);
    expect(allianceTerms(c.sim.core.state,c.sim.core.config,c.a,c.b).score).toBe(83);
    step(c,3);evidence(c,'alliance');step(c,4);expect(step(c,5)).toBe('alliance');
    expect(c.sim.ledger()[1].terms.proposer).toBe(c.b);
  });
  it('uses actual alliance affinity and baseline effects rather than a display-only label',()=>{
    const c=create({affinity:true});ally(c);
    expect(affinityOf(c.sim.core.state,c.a,c.b)).toBeGreaterThanOrEqual(c.sim.core.config.AFFINITY_ALLIANCE_FLOOR);
    const event=c.sim.core.chronicle.find(e=>e.kind==='alliance_formed'&&e.outcome.method==='mediated')!;
    expect(event.state_diffs.some(d=>d.path.startsWith('affinities.'))).toBe(true);
    c.sim.setup.evidence[1].performed=false;expect(step(c,6)).toBe('truce');
    const gone=c.sim.core.chronicle.find(e=>e.kind==='alliance_dissolved'&&e.outcome.reason==='mediated_alliance_ended')!;
    expect(gone.state_diffs.some(d=>d.path.startsWith('affinities.'))).toBe(true);
  });
  it('authority withdrawn before performance prevents alliance even after agreement',()=>{
    const c=create();peace(c);step(c,3);evidence(c,'alliance');step(c,4);
    c.sim.core.state.factions[c.a].collective_diplomacy!.mandates.find(m=>m.purpose==='accept_alliance')!.assent=false;
    expect(step(c,5)).toBe('truce');expect(c.sim.ledger()[1].reason).toBe('performance-refused');
  });
  it('a previous local peace assent is not a new cooperation observation',()=>{
    const c=create();peace(c);step(c,3);step(c,4);expect(step(c,5)).toBe('truce');
    expect(c.sim.ledger().at(-1)?.reason).toBe('performance-unknown');
    evidence(c,'alliance',true,false);expect(step(c,6)).toBe('truce');
    expect(c.sim.ledger().at(-1)?.reason).toBe('performance-unobserved');
  });
  it('observed breach of cooperation downgrades only to peace; new scope cannot reuse consent',()=>{
    const c=create();ally(c);c.sim.setup.evidence[1].performed=false;
    expect(step(c,6)).toBe('truce');expect(c.sim.ledger().map(e=>e.stage)).toEqual(['fulfilled','ended']);
    step(c,7);step(c,8);expect(step(c,9)).toBe('truce');
    expect(c.sim.ledger().at(-1)?.reason).toBe('performance-unknown');
    evidence(c,'alliance');expect(step(c,10)).toBe('alliance');
  });
  it('peace breach ends dependent alliance, not just the peace record',()=>{
    const c=create();ally(c);c.sim.setup.evidence[0].performed=false;
    expect(step(c,6)).toBe('hostile');expect(c.sim.ledger().map(e=>e.stage)).toEqual(['ended','ended']);
    expect(c.sim.ledger()[1].reason).toBe('peace-unavailable');
  });
  it('peace breach while cooperation is pending cancels the old scoped proposal',()=>{
    const c=create();peace(c);step(c,3);evidence(c,'alliance');step(c,4);
    c.sim.setup.evidence[0].performed=false;expect(step(c,5)).toBe('hostile');
    expect(c.sim.ledger().map(e=>e.stage)).toEqual(['ended','ended']);
    step(c,6);evidence(c,'peace');step(c,7);expect(step(c,8)).toBe('truce');
    step(c,9);step(c,10);expect(step(c,11)).toBe('truce');
    expect(c.sim.ledger().at(-1)?.reason).toBe('performance-unknown');
  });
  it('loss of motive before performance prevents completion, not just formation',()=>{
    const c=create();peace(c);step(c,3);evidence(c,'alliance');step(c,4);
    c.sim.core.state.relations=c.sim.core.state.relations.filter(r=>!r.between.includes(c.cid));
    expect(step(c,5)).toBe('truce');expect(c.sim.ledger()[1].reason).toBe('performance-refused');
  });
  it('absence of motive or local observation does not annul fulfilled agreement',()=>{
    const c=create();ally(c);
    c.sim.core.state.relations=c.sim.core.state.relations.filter(r=>!r.between.includes(c.cid));
    c.sim.setup.evidence[1].performed=null;c.sim.setup.evidence[1].assent=false;
    for(let m=6;m<=8;m++)expect(step(c,m)).toBe('alliance');
    expect(c.sim.ledger().map(e=>e.stage)).toEqual(['fulfilled','fulfilled']);
  });
  it('actual anonymization, changed calendar and snapshot resume produce the same sequence',()=>{
    const c=create(),d=create({anonymous:true,shift:100});ally(c);ally(d);
    const restored={...c,sim:MediatedSimulation.resume(JSON.parse(JSON.stringify(c.sim.snapshot())))};
    for(const x of [c,d,restored])x.sim.setup.evidence[1].performed=false;
    for(let m=6;m<=8;m++){expect(step(c,m)).toBe(step(d,m));expect(step(restored,m)).toBe(relationKind(c.sim.core.state,c.a,c.b));expect(restored.sim.snapshot()).toEqual(c.sim.snapshot());}
    expect(d.sim.ledger().map(e=>[e.terms.purpose,e.stage,e.reason])).toEqual(c.sim.ledger().map(e=>[e.terms.purpose,e.stage,e.reason]));
  });
});
