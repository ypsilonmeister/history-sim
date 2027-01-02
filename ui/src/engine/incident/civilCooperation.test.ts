import { describe, expect, it } from 'vitest';
import { advance, propose, termsKey } from './mediatedDiplomacy.ts';
import type { Actor, Choice, CivilPreference, Identity, Ledger, Signature, Snapshot, Terms } from './mediatedDiplomacy.ts';

const choices = [true, false, null] as const;
function fixture(prefix = '', offset = 0, score = 0) {
  const ident = (id: string): Identity => ({ id: prefix + id, generation: 'g1', revision: 'r1' });
  const [a, b, local] = ['A', 'B', 'R'].map(ident);
  const actors: Actor[] = [a,b,local].map(identity => ({
    identity, canNegotiate: true, benefit: { avoidedLoss: score, otherOpportunity: 0, concessionCost: 1 },
  }));
  const civil: Terms = { id: prefix+'civil', purpose: 'civil', parties: [a,b], implementers: [local,a],
    expires: offset+12, obligations: ['recognize-local-activity', 'honor-specified-right'] };
  const peace: Terms = { ...civil, id: prefix+'peace', purpose: 'peace', obligations: ['cessation'] };
  const snap = (month: number, fields: Partial<Snapshot> = {}): Snapshot => ({
    month: offset+month, actors, contacts: [[a.id,b.id]], signatures: [], performed: [], breaches: [], ...fields,
  });
  const pref = (who: Identity, decision: Choice = true, t: Terms = civil): CivilPreference =>
    ({ actor: who, decision, terms: termsKey(t), from: offset, until: offset+12 });
  const sign = (who: Identity, phase: Signature['phase'], decision: Choice = true, t: Terms = civil): Signature =>
    ({ ...pref(who,decision,t), phase });
  const prefs = [pref(a),pref(b)];
  const partySigns = [sign(a,'negotiate'),sign(b,'negotiate')];
  const localSigns = [sign(local,'perform'),sign(a,'perform')];
  const observations = (m: number, t: Terms = civil) =>
    t.implementers.map(actor => ({ actor, terms: termsKey(t), month: offset+m }));
  const start = (l: Ledger = []) => propose(l,civil,snap(0),null);
  const agree = () => advance(start(),snap(1,{ civilPreferences:prefs, signatures:partySigns }));
  const fulfill = () => advance(agree(),snap(2,{ signatures:localSigns,performed:observations(2) }));
  return { a,b,local,actors,civil,peace,snap,pref,sign,prefs,partySigns,localSigns,observations,start,agree,fulfill };
}
describe('non-military cooperation: independent scoped comparisons', () => {
  it('exhausts 729 preference/assent/performance combinations without military benefit', () => {
    const f=fixture(); let total=0, fulfilled=0;
    for(const pa of choices)for(const pb of choices)
    for(const sa of choices)for(const sb of choices)
    for(const region of choices)for(const evidence of choices) {
      const agreed=advance(f.start(),f.snap(1,{civilPreferences:[f.pref(f.a,pa),f.pref(f.b,pb)],
        signatures:[f.sign(f.a,'negotiate',sa),f.sign(f.b,'negotiate',sb)]}));
      const both=pa===true&&pb===true&&sa===true&&sb===true;
      expect(agreed[0].stage).toBe(both?'agreed':'proposed');
      const result=advance(agreed,f.snap(2,{signatures:[f.sign(f.local,'perform',region),f.sign(f.a,'perform')],
        performed:evidence===true?f.observations(2):[]}));
      const must=both&&region===true&&evidence===true;
      expect(result[0].stage==='fulfilled').toBe(must);
      total++;if(must)fulfilled++;
    }
    expect([total,fulfilled]).toEqual([729,1]);
  });
  it('refuses to substitute arbitrary military scores for civil preference', () => {
    for(const score of [0,63,80,1000]) {
      const f=fixture('',0,score);
      expect(advance(f.start(),f.snap(1,{signatures:f.partySigns}))[0].reason).toBe('civil-benefit-unknown');
      expect(advance(f.start(),f.snap(1,{signatures:f.partySigns,civilPreferences:[f.pref(f.a),f.pref(f.b,false)]}))[0].reason).toBe('civil-benefit-refused');
      expect(f.fulfill()[0].stage).toBe('fulfilled');
    }
  });
  it('fails closed on wrong terms, purpose, generation, revision, period, duplicates', () => {
    const f=fixture(), good=f.pref(f.b);
    const bad: CivilPreference[] = [
      f.pref(f.b,true,{...f.civil,obligations:['different']}),
      f.pref(f.b,true,f.peace),
      {...good,actor:{...f.b,generation:'old'}},
      {...good,actor:{...f.b,revision:'old'}},
      {...good,until:1},{...good,from:2},{...good,from:NaN},
    ];
    for(const x of bad) expect(advance(f.start(),f.snap(1,{civilPreferences:[f.pref(f.a),x],signatures:f.partySigns}))[0].reason).toBe('civil-benefit-unknown');
    for(const duplicate of [good,{...good,decision:false}]) expect(advance(f.start(),f.snap(1,{civilPreferences:[f.pref(f.a),good,duplicate],signatures:f.partySigns}))[0].reason).toBe('civil-benefit-unknown');
  });
  it('requires authority and assent even if independent benefit is positive', () => {
    const f=fixture();
    expect(advance(f.start(),f.snap(1,{civilPreferences:f.prefs,signatures:f.partySigns,actors:f.actors.map(a=>a.identity.id===f.b.id?{...a,canNegotiate:null}:a)}))[0].reason).toBe('authority-held');
    expect(advance(f.start(),f.snap(1,{civilPreferences:f.prefs,signatures:[]}))[0].reason).toBe('negotiation-unknown');
  });
  it('can hold preferences unknown then acknowledge new evidence; does not silently apply to other local groups', () => {
    const f=fixture(), held=advance(f.start(),f.snap(1,{signatures:f.partySigns}));
    const agreed=advance(held,f.snap(2,{civilPreferences:f.prefs,signatures:f.partySigns}));
    expect(agreed[0].stage).toBe('agreed');
    const wrong=f.observations(3).map(o=>({...o,terms:termsKey({...f.civil,obligations:['different']})}));
    expect(advance(agreed,f.snap(3,{signatures:f.localSigns,performed:wrong}))[0].reason).toBe('performance-unobserved');
    expect(advance(agreed,f.snap(3,{signatures:f.localSigns,performed:f.observations(3)}))[0].stage).toBe('fulfilled');
  });
  it('allows distinct civil and peace lifecycles but not duplicate civil scope or ordinary competing proposals', () => {
    const f=fixture('',0,3);
    const both=f.start(propose([],f.peace,f.snap(0),null));
    expect(both).toHaveLength(2);
    expect(propose(both,{...f.civil,id:'another'},f.snap(0),null)).toBe(both);
    expect(propose(both,{...f.peace,id:'alliance',purpose:'alliance',proposer:f.a.id},f.snap(0),null)).toBe(both);
    const civil= f.fulfill();
    const peace=propose([],f.peace,f.snap(0),null);
    const agreed=advance(peace,f.snap(1,{signatures:f.peace.parties.map(p=>f.sign(p,'negotiate',true,f.peace))}));
    const done=advance(agreed,f.snap(2,{signatures:f.peace.implementers.map(p=>f.sign(p,'perform',true,f.peace)),performed:f.observations(2,f.peace)}));
    expect(done[0].stage).toBe('fulfilled');
    const result=advance([...civil,...done],f.snap(3,{breaches:[{terms:termsKey(f.civil),month:3}]}));
    expect(result.map(e=>e.stage)).toEqual(['ended','fulfilled']);
    expect(advance(result,f.snap(4,{civilPreferences:f.prefs,signatures:f.partySigns}))[0].stage).toBe('ended');
    const reverse=advance([...civil,...done],f.snap(3,{breaches:[{terms:termsKey(f.peace),month:3}]}));
    expect(reverse.map(e=>e.stage)).toEqual(['fulfilled','ended']);
  });
  it('persists across missing preference observations, but ends on explicit generation retirement', () => {
    const f=fixture(), l=f.fulfill();
    expect(advance(l,f.snap(3))[0].stage).toBe('fulfilled');
    expect(advance(l,f.snap(3,{retired:[f.b]}))[0].stage).toBe('ended');
  });
  it('has identical relative history after anonymous renaming, 100-year shift and JSON round trip', () => {
    const run=(prefix:string,offset:number)=>{
      const f=fixture(prefix,offset);
      let l=advance(f.start(),f.snap(1,{civilPreferences:f.prefs,signatures:f.partySigns}));
      l=JSON.parse(JSON.stringify(l));
      l=advance(l,f.snap(2,{signatures:f.localSigns,performed:f.observations(2)}));
      l=advance(l,f.snap(5,{breaches:[{terms:termsKey(f.civil),month:5+offset}]}));
      return l[0].history.map(h=>({...h,month:h.month-offset}));
    };
    expect(run('anon-',1200)).toEqual(run('',0));
  });
});
