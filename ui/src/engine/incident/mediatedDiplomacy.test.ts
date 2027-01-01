import { describe, expect, it } from 'vitest';
import { advance, propose, termsKey } from './mediatedDiplomacy.ts';
import type { Actor, Identity, Ledger, Signature, Snapshot, Terms } from './mediatedDiplomacy.ts';

const ident = (id: string): Identity => ({ id, generation: 'g1', revision: 'r1' });
const actor = (id: string, benefit = 2): Actor => ({
  identity: ident(id), canNegotiate: true, benefit: {
    avoidedLoss: benefit, otherOpportunity: 0, concessionCost: 1,
  },
});
function fixture(prefix = '', offset = 0) {
  const n = (s: string) => prefix + s;
  const a = actor(n('A')), b = actor(n('B')), c = actor(n('C')), local = actor(n('L'));
  const t: Terms = {
    id: n('p1'), purpose: 'peace', parties: [a.identity, b.identity],
    implementers: [local.identity, b.identity, local.identity],
    expires: offset + 12, obligations: ['withdraw', 'safe-passage'],
  };
  const snap = (month: number, fields: Partial<Snapshot> = {}): Snapshot => ({
    month: offset + month, actors: [a, b, c, local],
    contacts: [[a.identity.id, c.identity.id], [b.identity.id, c.identity.id]],
    signatures: [], performed: [], breaches: [], ...fields,
  });
  const sign = (terms: Terms, who: Identity, phase: Signature['phase'],
    decision: Signature['decision'] = true): Signature => ({
    actor: who, terms: termsKey(terms), phase, decision, from: offset, until: terms.expires,
  });
  const partySigns = (terms: Terms) => terms.parties.map(p => sign(terms, p, 'negotiate'));
  const localSigns = (terms: Terms) => [local.identity, b.identity].map(p => sign(terms, p, 'perform'));
  const performed = (terms: Terms, month: number) => [local.identity, b.identity].map(p =>
    ({ actor: p, terms: termsKey(terms), month: offset + month }));
  const start = (terms: Terms = t, month = 0, old: Ledger = []) =>
    propose(old, terms, snap(month), c.identity.id);
  const agreed = (terms: Terms = t) => advance(start(terms), snap(1, { signatures: partySigns(terms) }));
  const fulfilled = () => advance(agreed(), snap(2, { signatures: localSigns(t), performed: performed(t, 2) }));
  return { a, b, c, local, t, snap, sign, partySigns, localSigns, performed, start, agreed, fulfilled };
}

describe('mediated diplomacy research kernel', () => {
  it('requires two communication contacts and a willing third party, or direct contact', () => {
    const { a, b, c, local, t, snap, start } = fixture();
    const none: Ledger = [];
    expect(start()).toHaveLength(1);
    expect(propose(none, t, snap(0), null)).toBe(none);
    expect(propose(none, t, snap(0, { contacts: [[a.identity.id, c.identity.id]] }), c.identity.id)).toBe(none);
    expect(propose(none, t, snap(0, { actors: [a, b, local, { ...c, benefit: { avoidedLoss: 0, otherOpportunity: 0, concessionCost: 1 } }] }), c.identity.id)).toBe(none);
    expect(propose(none, t, snap(0, { contacts: [[a.identity.id, b.identity.id]] }), null)).toHaveLength(1);
    expect(propose(none, t, snap(0), a.identity.id)).toBe(none);
  });
  it('does not confuse broker assent with parties, or negotiation authority with assent', () => {
    const { a, b, c, local, t, snap, start, partySigns, sign } = fixture();
    const l = start();
    expect(advance(l, snap(1, { signatures: [sign(t, c.identity, 'negotiate')] }))[0].reason).toBe('negotiation-unknown');
    for (const canNegotiate of [false, null] as const) {
      const actors = [a, { ...b, canNegotiate }, c, local];
      expect(advance(l, snap(1, { actors, signatures: partySigns(t) }))[0].reason).toBe('authority-held');
    }
    expect(advance(l, snap(1, { signatures: [sign(t, a.identity, 'negotiate'), sign(t, b.identity, 'negotiate', false)] }))[0].reason).toBe('negotiation-refused');
  });
  it('can defer and then agree after a change in independent incentives, without common enemy input', () => {
    const { a, b, c, local, t, snap, start, partySigns } = fixture();
    const low = { ...b, benefit: { avoidedLoss: 0, otherOpportunity: 0, concessionCost: 3 } };
    const high = { ...low, benefit: { ...low.benefit, otherOpportunity: 4 } };
    const held = advance(start(), snap(1, { actors: [a, low, c, local], signatures: partySigns(t) }));
    expect(held[0].reason).toBe('benefit-held');
    expect(advance(held, snap(2, { actors: [a, high, c, local], signatures: partySigns(t) }))[0].stage).toBe('agreed');
  });
  it('separates local consent and observed implementation; duplicates do not multiply requirements', () => {
    const { b, local, t, snap, agreed, localSigns, performed, sign } = fixture();
    const l = agreed();
    expect(l[0].stage).toBe('agreed');
    expect(l[0].terms.implementers).toHaveLength(2);
    expect(advance(l, snap(2, { signatures: [sign(t, local.identity, 'perform', false), sign(t, b.identity, 'perform')] }))[0].reason).toBe('performance-refused');
    expect(advance(l, snap(2, { signatures: [sign(t, b.identity, 'perform')] }))[0].reason).toBe('performance-unknown');
    expect(advance(l, snap(2, { signatures: localSigns(t) }))[0].reason).toBe('performance-unobserved');
    expect(advance(l, snap(2, { signatures: localSigns(t), performed: performed(t, 1) }))[0].reason).toBe('performance-unobserved');
    expect(advance(l, snap(2, { signatures: localSigns(t), performed: performed(t, 2) }))[0].stage).toBe('fulfilled');
  });
  it('rejects other scope, phase, expired and conflicting signatures', () => {
    const { a, b, t, snap, start, sign } = fixture();
    const valid = sign(t, a.identity, 'negotiate');
    const l = start();
    const invalid: Signature[] = [
      sign({ ...t, id: 'old' }, b.identity, 'negotiate'),
      sign({ ...t, obligations: ['different'] }, b.identity, 'negotiate'),
      sign(t, b.identity, 'perform'),
      { ...sign(t, b.identity, 'negotiate'), until: 1 },
      { ...sign(t, b.identity, 'negotiate'), from: 2 },
      sign(t, { ...b.identity, generation: 'g0' }, 'negotiate'),
      sign(t, { ...b.identity, revision: 'r0' }, 'negotiate'),
    ];
    for (const bad of invalid) expect(advance(l, snap(1, { signatures: [valid, bad] }))[0].reason).toBe('negotiation-unknown');
    const good = sign(t, b.identity, 'negotiate');
    expect(advance(l, snap(1, { signatures: [valid, good, good] }))[0].reason).toBe('negotiation-unknown');
    expect(advance(l, snap(1, { signatures: [valid, good, { ...good, decision: false }] }))[0].reason).toBe('negotiation-unknown');
  });
  it('expires proposed agreements and prevents stale revivals; preserves implemented treaties across expiry and revision', () => {
    const { a, b, c, local, t, snap, start, agreed, fulfilled } = fixture();
    expect(advance(start(), snap(12))[0].reason).toBe('proposal-expired');
    const revised = [a, { ...b, identity: { ...b.identity, revision: 'r2' } }, c, local];
    expect(advance(agreed(), snap(2, { actors: revised }))[0].reason).toBe('scope-revised');
    expect(advance(fulfilled(), snap(12, { actors: revised }))[0].stage).toBe('fulfilled');
    expect(advance(fulfilled(), snap(12, { actors: [a, c, local] }))[0].stage).toBe('fulfilled');
    expect(advance(fulfilled(), snap(12, { retired: [b.identity] }))[0].reason).toBe('party-generation-replaced');
    expect(advance(fulfilled(), snap(12, { actors: [a, { ...b, identity: { ...b.identity, generation: 'g2' } }, c, local] }))[0].stage).toBe('ended');
    expect(start(t, 13)).toHaveLength(0);
  });
  it('permits fresh talks only after breach, forbids duplicate IDs and ignores prior terms', () => {
    const { t, snap, start, fulfilled, partySigns, localSigns, performed } = fixture();
    const active = fulfilled();
    const t2 = { ...t, id: 'p2', expires: 24 };
    expect(start(t2, 3, active)).toBe(active);
    const breached = advance(active, snap(3, { breaches: [{ terms: termsKey(t), month: 3 }] }));
    expect(breached[0].reason).toBe('breach');
    expect(start(t, 4, breached)).toBe(breached);
    const reopened = start(t2, 4, breached);
    expect(reopened).toHaveLength(2);
    expect(advance(reopened, snap(5, { signatures: partySigns(t) }))[1].reason).toBe('negotiation-unknown');
    const agreed = advance(reopened, snap(5, { signatures: partySigns(t2) }));
    expect(advance(agreed, snap(6, { signatures: localSigns(t2), performed: performed(t2, 6) })).map(e => e.stage)).toEqual(['ended', 'fulfilled']);
  });
  it('is deterministic across replay, serialized checkpoints, renamed identities and 100 years', () => {
    const run = (prefix: string, offset: number) => {
      const { t, snap, start, partySigns, localSigns, performed } = fixture(prefix, offset);
      const l = start();
      const l1 = advance(l, snap(1, { signatures: partySigns(t) }));
      const after: Ledger = JSON.parse(JSON.stringify(l1));
      const l2 = advance(after, snap(2, { signatures: localSigns(t), performed: performed(t, 2) }));
      const l3 = advance(l2, snap(3, { breaches: [{ terms: termsKey(t), month: offset + 3 }] }));
      return [l, l1, l2, l3].map(x => x.map(e => [e.stage, e.reason, e.lastMonth - offset]));
    };
    expect(run('', 0)).toEqual(run('anonymous-', 1200));
    expect(run('', 0)).toEqual(run('', 0));
  });
  it('does not advance twice in one month or mutate a previously signed proposal', () => {
    const { t, snap, start, partySigns } = fixture();
    const l = start();
    const key = termsKey(l[0].terms);
    const changed = { ...t, obligations: ['new'] };
    expect(termsKey(changed)).not.toBe(key);
    expect(termsKey(l[0].terms)).toBe(key);
    const after = advance(l, snap(1, { signatures: partySigns(t) }));
    expect(advance(after, snap(1))).toEqual(after);
    expect(advance(after, snap(0))).toEqual(after);
  });
  it('retains transition history after breach, rejects time travel and retired identities', () => {
    const { b, local, t, snap, start, fulfilled } = fixture();
    const l = fulfilled();
    const breached = advance(l, snap(4, { breaches: [{ terms: termsKey(t), month: 4 }] }));
    expect(breached[0].history.map(e => [e.month, e.stage])).toEqual([
      [0, 'proposed'], [1, 'agreed'], [2, 'fulfilled'], [4, 'ended'],
    ]);
    expect(start({ ...t, id: 'backdated' }, 3, breached)).toBe(breached);
    expect(propose([], t, snap(0, { retired: [local.identity] }), 'C')).toHaveLength(0);
    expect(advance(start(), snap(1, { retired: [b.identity] }))[0].stage).toBe('ended');
  });
  it('binds alliance proposer to terms independently of peace, rejecting wrong-side signatures',()=>{
    const {a,b,t,start,snap,partySigns}=fixture();
    const ally:Terms={...t,id:'alliance',purpose:'alliance',proposer:a.identity.id};
    const reverse:Terms={...ally,proposer:b.identity.id};
    expect(termsKey(ally)).not.toBe(termsKey(reverse));
    expect(start({...ally,proposer:'outsider'})).toHaveLength(0);
    expect(start({...ally,proposer:undefined})).toHaveLength(0);
    expect(start({...t,proposer:a.identity.id})).toHaveLength(0);
    expect(advance(start(ally),snap(1,{signatures:partySigns(reverse)}))[0].reason).toBe('negotiation-unknown');
    expect(advance(start(ally),snap(1,{signatures:partySigns(ally)}))[0].stage).toBe('agreed');
  });
  it('rejects malformed runtime choices rather than treating them as assent', () => {
    const { a, b, t, snap, start, sign } = fixture();
    const invalid = { ...sign(t, b.identity, 'negotiate'), decision: undefined } as unknown as Signature;
    expect(advance(start(), snap(1, { signatures: [sign(t, a.identity, 'negotiate'), invalid] }))[0].reason).toBe('negotiation-unknown');
  });

});
