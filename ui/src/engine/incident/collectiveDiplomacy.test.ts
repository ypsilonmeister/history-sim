import { describe, expect, it } from 'vitest';
import { IncidentConfig, IncidentEngine, validateInvariants } from './index.ts';
import { collectiveMandate } from './collectiveDiplomacy.ts';
import { canAct, evaluateIntents, resolveAlliances, resolveMutualPeaces } from './repertoire.ts';
import { relationKind } from './relations.ts';
import { invasionDecisionMaker } from './state.ts';
import type { AllianceProposalIntent, DiplomaticMandate, DiplomaticPurpose, State } from './types.ts';
import { toyWorld } from '../../../scripts/measure-kaga-asakura.ts';
import { START } from '../../test-fixtures/twoSides.ts';

function collective(common = true, assent: true | false | null = true, names = ['a', 'b', 'c'], shift = 0): State {
  const { w } = toyWorld(common, true, 'hostile', names, shift);
  const [a,b] = names;
  const f = w.factions[a];
  f.head = null;
  f.status = 'regency';
  w.persons['head-'+a].role = 'retainer';
  const purposes: DiplomaticPurpose[] = ['make_peace', 'renew_peace', 'propose_alliance', 'accept_alliance'];
  f.collective_diplomacy = { active: true, generation: 'g1', revision: 'r1', mandates: purposes.map(p => ({
    id:p, generation:'g1', revision:'r1', counterpart:b, purpose:p, from_month:START+shift, expires_month:START+shift+12, assent,
  })) };
  validateInvariants(w);
  return w;
}
function engine(w: State, config = new IncidentConfig()) {
  const e = new IncidentEngine(w, { config, amplitude: 0, worldSeed: 0 });
  e.ctx.month_index = START;
  return e;
}
function run(w: State, names = ['a','b','c'], shift = 0) {
  const [a,b] = names;
  const e = engine(w);
  const result = [];
  for (let i=0;i<6;i++) {
    e.stepMonth(START+shift+i);
    result.push([relationKind(e.state,a,b),e.state.factions[a].exists,e.state.factions[a].head]);
    validateInvariants(e.state);
  }
  return { result, actions:e.chronicle.filter(r=>r.roles.attacker===a && r.kind==='invasion_launched').length };
}
function mandate(w: State, purpose: DiplomaticPurpose): DiplomaticMandate {
  return w.factions.a.collective_diplomacy!.mandates.find(m => m.purpose===purpose)!;
}

describe('collective diplomacy (#102), no head projection', () => {
  it('actual monthly engine: consent and common enemy produce peace then alliance, no fake head or invasion',()=>{
    const out=run(collective());
    expect(relationKind(collective(),'a','b')).toBe('hostile');
    expect(out.result.slice(0,3)).toEqual([['truce',true,null],['alliance',true,null],['alliance',true,null]]);
    expect(out.actions).toBe(0);
    expect(run(collective())).toEqual(out);
    expect(run(collective(true,true,['p','q','r'],1200),['p','q','r'],1200)).toEqual(out);
  });
  it.each([false,null] as const)('explicit %s does not create an agreement or destroy the group',assent=>{
    const w=collective(true,assent);
    const out=run(w);
    expect(out.result.every(([r,exists,head])=>r!=='alliance' && r!=='truce' && exists && head===null)).toBe(true);
    expect(out.actions).toBe(0);
    expect(collectiveMandate(w.factions.a,'b','make_peace',START).assent).toBe(assent);
  });
  it('no common enemy: consent does not order an agreement',()=>{
    expect(run(collective(false)).result.every(([r])=>r!=='truce' && r!=='alliance')).toBe(true);
  });
  it('peace permission cannot serve as alliance permission, and a war needs its separate flag',()=>{
    const w=collective();
    for(const m of w.factions.a.collective_diplomacy!.mandates) if(m.purpose.includes('alliance'))m.assent=null;
    const series=run(w).result;
    expect(series[0][0]).toBe('truce');
    expect(series.every(([r])=>r!=='alliance')).toBe(true);
    for(const allow of [0,1]){
      const w2=collective(); w2.relations[0].kind='war';
      const e=engine(w2,new IncidentConfig({WAR_MUTUAL_PEACE:allow})); resolveMutualPeaces(e.ctx);
      expect(relationKind(e.state,'a','b')).toBe(allow?'truce':'war');
    }
  });
  it('ordinary regency without an explicit collective record is not made permanent',()=>{
    const w=collective(); delete w.factions.a.collective_diplomacy;
    expect(run(w).result[1][1]).toBe(false);
  });
  it('no land is independent of existence and cannot confer diplomacy or military action',()=>{
    const w=collective(); w.regions['r-a'].controller='b';
    w.factions.a.landless={region:'r-a',incident_id:'inc-12-0001',since_month:0};
    const e=engine(w,new IncidentConfig({LANDLESS_DISPERSAL_MONTHS:1}));
    for(let i=0;i<6;i++) e.stepMonth(START+i);
    expect(e.state.factions.a.exists).toBe(true);
    expect(e.state.factions.a.head).toBeNull();
    expect(e.state.persons['head-a'].faction).toBe('a');
    expect(invasionDecisionMaker(e.state,'a')).toBeNull();
    expect(canAct(e.state,'a')).toBe(false);
    expect(relationKind(e.state,'a','b')).not.toBe('alliance');
  });
  it('mandates are scoped, half-open, and fail closed on overlapping records irrespective of ordering',()=>{
    const w=collective();
    const f=w.factions.a;
    const m=mandate(w,'make_peace');
    expect(collectiveMandate(f,'b','make_peace',START-1).assent).toBeNull();
    expect(collectiveMandate(f,'b','make_peace',START+12).assent).toBeNull();
    expect(collectiveMandate(f,'c','make_peace',START).assent).toBeNull();
    f.collective_diplomacy!.mandates.push({...m,id:'duplicate-scope',assent:false});
    for(let i=0;i<2;i++){
      expect(collectiveMandate(f,'b','make_peace',START).assent).toBeNull();
      f.collective_diplomacy!.mandates.reverse();
    }
    const e=engine(w); resolveMutualPeaces(e.ctx);
    expect(relationKind(e.state,'a','b')).toBe('hostile');
  });
  it('proposal revalidation checks generation, revision, exact grant, recipient and month',()=>{
    const w=collective();
    const config=new IncidentConfig({ALLIANCE_PROPOSE_THRESHOLD:1,ALLIANCE_ACCEPT_THRESHOLD:1});
    w.relations=w.relations.filter(r=>!r.between.includes('a') || !r.between.includes('b'));
    const fresh=engine(w,config);
    const p=evaluateIntents(fresh.state,config,fresh.ctx.rng,0,START)
      .find((i):i is AllianceProposalIntent=>i.kind==='alliance' && i.proposer_id==='a')!;
    expect(p).toMatchObject({deciding_head_id:null,target_id:'b'});
    expect(p.collective_proof).toBeTruthy();
    resolveAlliances(fresh.ctx,[p],new Set());
    expect(relationKind(fresh.state,'a','b')).toBe('alliance');
    for(const change of [
      (s:State)=>{s.factions.a.collective_diplomacy!.generation='g2';},
      (s:State)=>{s.factions.a.collective_diplomacy!.revision='r2';},
      (s:State)=>{mandate(s,'propose_alliance').id='new-grant';},
      (s:State)=>{mandate(s,'propose_alliance').assent=null;},
      (s:State)=>{mandate(s,'propose_alliance').counterpart='c';},
      (s:State)=>{mandate(s,'propose_alliance').from_month=START-1; mandate(s,'propose_alliance').expires_month=START;},
    ]){
      const e=engine(w,config); change(e.state);
      resolveAlliances(e.ctx,[p],new Set());
      expect(relationKind(e.state,'a','b')).toBeNull();
    }
    const invalid=engine(w,config);
    mandate(invalid.state,'propose_alliance').assent=null;
    resolveAlliances(invalid.ctx,[{...p,collective_proof:null as unknown as string}], new Set());
    expect(relationKind(invalid.state,'a','b')).toBeNull();
    const later=engine(w,config); later.ctx.month_index++;
    resolveAlliances(later.ctx,[p],new Set()); expect(relationKind(later.state,'a','b')).toBeNull();
  });
  it('target consent is required at resolution even with an ordinary proposer',()=>{
    const w=collective();
    w.relations=w.relations.filter(r=>!r.between.includes('a') || !r.between.includes('b'));
    for(const assent of [true,false,null] as const){
      const e=engine(w,new IncidentConfig({ALLIANCE_ACCEPT_THRESHOLD:1}));
      mandate(e.state,'accept_alliance').assent=assent;
      resolveAlliances(e.ctx,[{kind:'alliance',proposer_id:'b',deciding_head_id:'head-b',target_id:'a',priority_score:100}],new Set());
      expect(relationKind(e.state,'a','b')).toBe(assent===true?'alliance':null);
      expect(e.state.factions.a.exists).toBe(true);
    }
  });
  it('bilateral collective mandates bind the other generation, not only its label',()=>{
    const w=collective();
    w.factions.b.head=null; w.factions.b.status='regency'; w.persons['head-b'].role='retainer';
    const a=w.factions.a.collective_diplomacy!;
    for(const m of a.mandates)m.counterpart_generation='gB1';
    w.factions.b.collective_diplomacy={active:true,generation:'gB1',revision:'rB1',
      mandates:a.mandates.map(m=>({...m,generation:'gB1',revision:'rB1',counterpart:'a',counterpart_generation:'g1'}))};
    validateInvariants(w);
    const e=engine(w);resolveMutualPeaces(e.ctx);expect(relationKind(e.state,'a','b')).toBe('truce');
    const replaced=engine(w);
    const b=replaced.state.factions.b.collective_diplomacy!;
    b.generation='gB2';
    b.mandates=b.mandates.map(m=>({...m,id:'new-'+m.id,generation:'gB2'}));
    resolveMutualPeaces(replaced.ctx);
    expect(relationKind(replaced.state,'a','b')).toBe('hostile');
  });
  it('signed peace outlasts the authorizing term; fresh renewal on representative change, not generation change',()=>{
    const w=collective();
    for(const m of w.factions.a.collective_diplomacy!.mandates) m.expires_month=START+1;
    const e=engine(w);
    resolveMutualPeaces(e.ctx); expect(relationKind(e.state,'a','b')).toBe('truce');
    e.ctx.month_index+=1; resolveMutualPeaces(e.ctx); expect(relationKind(e.state,'a','b')).toBe('truce');
    const c=e.state.factions.a.collective_diplomacy!;
    c.revision='r2';
    c.mandates.push({...mandate(e.state,'renew_peace'),id:'new-renewal',revision:'r2',from_month:START+1,expires_month:START+3});
    resolveMutualPeaces(e.ctx);expect(relationKind(e.state,'a','b')).toBe('truce');
    expect(e.state.relations.find(r=>r.between.includes('a')&&r.between.includes('b'))?.mutual_peace?.collective_authorities?.[0]?.revision).toBe('r2');
    c.generation='g2';resolveMutualPeaces(e.ctx);expect(relationKind(e.state,'a','b')).not.toBe('truce');
    expect(e.state.factions.a.exists).toBe(true);
  });
  it('missing or refused renewal does not transfer the authority or dissolve the collective',()=>{
    for(const assent of [false,null] as const){
      const e=engine(collective());
      resolveMutualPeaces(e.ctx);
      const c=e.state.factions.a.collective_diplomacy!;
      c.revision='r2';
      c.mandates.push({...mandate(e.state,'renew_peace'),id:'new-renewal',revision:'r2',assent});
      e.ctx.month_index++;
      resolveMutualPeaces(e.ctx);
      expect(relationKind(e.state,'a','b')).not.toBe('truce');
      expect(e.state.factions.a.exists).toBe(true);
    }
  });
  it('invalid active/head and duplicate mandate IDs fail before simulation',()=>{
    const w=collective();w.factions.a.head='head-a';expect(()=>validateInvariants(w)).toThrow(/must be headless/);
    const x=collective();x.factions.a.collective_diplomacy!.mandates.push({...mandate(x,'make_peace')});
    expect(()=>validateInvariants(x)).toThrow(/invalid mandate/);
  });
});
