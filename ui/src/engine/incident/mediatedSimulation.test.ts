import { describe, expect, it } from 'vitest';
import { MediatedSimulation, transformMediationInput } from './mediatedSimulation.ts';
import type { MediationSetup } from './mediatedSimulation.ts';
import { termsKey } from './mediatedDiplomacy.ts';
import { IncidentConfig, IncidentEngine } from './engine.ts';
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
