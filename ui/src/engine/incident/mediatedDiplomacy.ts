/**
 * Opt-in research kernel for #102/#470. No world effects are written here.
 * The monthly wrapper projects peace/alliance; civil compacts remain isolated
 * research until a separate, explicit projection contract is established.
 */
export type Identity = { id: string; generation: string; revision: string };
export type Benefit = { avoidedLoss: number; otherOpportunity: number; concessionCost: number };
export type Choice = true | false | null;
export type Phase = 'negotiate' | 'perform';
export type Terms = {
  id: string; purpose: 'peace' | 'alliance' | 'civil'; proposer?: string; parties: readonly [Identity, Identity];
  implementers: readonly Identity[]; expires: number; obligations: readonly string[];
};
export type Signature = {
  actor: Identity; terms: string; phase: Phase; decision: Choice;
  from: number; until: number;
};
/** Comparison with the status quo for this exact civil proposal, not a score
 * or consent to sign. True means preferable; false means not preferable;
 * null/missing means unknown. Quantities and military motives cannot supply it. */
export type CivilPreference = {
  actor: Identity; terms: string; decision: Choice; from: number; until: number;
};
export type Contact = readonly [string, string];
export type Actor = {
  identity: Identity; canNegotiate: Choice; benefit: Benefit;
};
export type Snapshot = {
  month: number; actors: readonly Actor[]; contacts: readonly Contact[];
  signatures: readonly Signature[];
  civilPreferences?: readonly CivilPreference[];
  /** Positive observations, not inferred from signatures or elapsed time. */
  performed: readonly { actor: Identity; terms: string; month: number }[];
  breaches: readonly { terms: string; month: number }[];
  retired?: readonly { id: string; generation: string }[];
};
export type Stage = 'proposed' | 'agreed' | 'fulfilled' | 'ended';
export type Transition = { month: number; stage: Stage; reason: string };
export type Episode = {
  terms: Terms; mediator: string | null; stage: Stage;
  reason: string; lastMonth: number; history: readonly Transition[];
};
export type Ledger = readonly Episode[];

const identityKey = (a: Identity): string => JSON.stringify([a.id, a.generation, a.revision]);
const same = (a: Identity, b: Identity): boolean => identityKey(a) === identityKey(b);
const validIdentity = (a: Identity): boolean =>
  [a.id, a.generation, a.revision].every(v => typeof v === 'string' && v.length > 0);
const isMonth = (x: number): boolean => Number.isSafeInteger(x);
const ordered = (a: Identity[]): Identity[] =>
  [...a].sort((x, y) => identityKey(x) < identityKey(y) ? -1 : identityKey(x) > identityKey(y) ? 1 : 0);
function uniqueIdentities(items: readonly Identity[]): Identity[] | null {
  const ids = new Map<string, Identity>();
  for (const item of items) {
    if (!validIdentity(item)) return null;
    const old = ids.get(item.id);
    if (old && !same(old, item)) return null;
    ids.set(item.id, item);
  }
  return ordered([...ids.values()]);
}
function validTerms(t: Terms): boolean {
  return typeof t.id === 'string' && t.id.length > 0 && ['peace','alliance','civil'].includes(t.purpose) && t.parties.length === 2
    && t.parties[0].id !== t.parties[1].id && isMonth(t.expires)
    && (t.purpose === 'alliance' ? t.parties.some(p=>p.id===t.proposer) : t.proposer === undefined)
    && t.implementers.length > 0 && t.obligations.length > 0
    && t.obligations.every(x => typeof x === 'string' && x.length > 0)
    && uniqueIdentities([...t.parties, ...t.implementers]) !== null;
}
/** Exact signed scope: party, revision, local implementers, text IDs, expiry.
 * Sorting makes order immaterial; duplicate groups cannot multiply requirements.
 */
export function termsKey(t: Terms): string {
  return JSON.stringify([t.id, t.purpose, ordered([...t.parties]).map(identityKey),
    uniqueIdentities(t.implementers)?.map(identityKey) ?? null,
    [...new Set(t.obligations)].sort(), t.expires, ...(t.purpose==='alliance'?[t.proposer]:[])]);
}
function actor(s: Snapshot, id: string): Actor | undefined {
  const matches = s.actors.filter(a => a.identity.id === id);
  if (matches.length !== 1 || !validIdentity(matches[0].identity)) return undefined;
  const a = matches[0];
  return (s.retired ?? []).some(r => r.id === id && r.generation === a.identity.generation) ? undefined : a;
}
function net(a: Actor | undefined): number {
  if (!a) return -Infinity;
  const { avoidedLoss, otherOpportunity, concessionCost } = a.benefit;
  if (![avoidedLoss, otherOpportunity, concessionCost].every(v => Number.isFinite(v) && v >= 0)) return -Infinity;
  const value = avoidedLoss + otherOpportunity - concessionCost;
  return Number.isFinite(value) ? value : -Infinity;
}
function contact(s: Snapshot, a: string, b: string): boolean {
  return a !== b && s.contacts.some(([x, y]) => (x === a && y === b) || (x === b && y === a));
}
function negotiate(s: Snapshot, party: Identity): Choice {
  const a = actor(s, party.id);
  if (!a || !same(a.identity, party)) return null;
  return a.canNegotiate;
}
function signature(s: Snapshot, t: Terms, who: Identity, phase: Phase): Choice {
  const current = actor(s, who.id);
  if (!current || !same(current.identity, who)) return null;
  const key = termsKey(t);
  const matches = s.signatures.filter(r => same(r.actor, who) && r.terms === key
    && r.phase === phase && isMonth(r.from) && isMonth(r.until)
    && r.from <= s.month && s.month < r.until);
  // Missing, duplicated or contradictory attestations fail closed.
  const decision = matches.length === 1 ? matches[0].decision : null;
  return decision === true || decision === false ? decision : null;
}
function civilPreference(s: Snapshot, t: Terms, who: Identity): Choice {
  const current = actor(s, who.id);
  if (!current || !same(current.identity, who)) return null;
  const key = termsKey(t);
  const matches = (s.civilPreferences ?? []).filter(r => same(r.actor, who) && r.terms === key
    && isMonth(r.from) && isMonth(r.until) && r.from <= s.month && s.month < r.until);
  const decision = matches.length === 1 ? matches[0].decision : null;
  return decision === true || decision === false ? decision : null;
}
function executionActors(t: Terms): Identity[] {
  return uniqueIdentities(t.implementers) ?? [];
}
function transition(e: Episode, month: number, stage: Stage, reason: string): Episode {
  const history = e.stage === stage && e.reason === reason ? e.history : [...e.history, { month, stage, reason }];
  return { ...e, stage, lastMonth: month, reason, history };
}
const ended = (e: Episode, month: number, reason: string): Episode => transition(e, month, 'ended', reason);
function samePair(a: Terms, b: Terms): boolean {
  // Peace/alliance maintain their original exclusivity; a civil compact has
  // a separate lifecycle. Concurrent civil compacts for a pair remain excluded.
  if ((a.purpose === 'civil') !== (b.purpose === 'civil')) return false;
  const key = (t: Terms) => JSON.stringify(t.parties.map(p => p.id).sort());
  return key(a) === key(b);
}

/** Start one proposal, not an automatic agreement. A broker has to be a
 * third party with reach and a positive incentive. Direct contact is enough.
 * Reused proposal IDs and competing proposals for the same pair are rejected.
 */
export function propose(ledger: Ledger, t: Terms, s: Snapshot,
  mediator: string | null): Ledger {
  if (!isMonth(s.month) || !validTerms(t) || s.month >= t.expires
    || ledger.some(e => e.lastMonth > s.month || e.terms.id === t.id || (e.stage !== 'ended' && samePair(e.terms, t)))) return ledger;
  const [a, b] = t.parties;
  if (![...t.parties, ...t.implementers].every(p => {
    const current = actor(s, p.id);
    return current && same(current.identity, p);
  })) return ledger;
  const direct = contact(s, a.id, b.id);
  if (mediator !== null) {
    const m = actor(s, mediator);
    if (!m || m.canNegotiate !== true || net(m) <= 0 || mediator === a.id || mediator === b.id
      || !contact(s, mediator, a.id) || !contact(s, mediator, b.id)) return ledger;
  } else if (!direct) return ledger;
  // Clone the proposal, preventing a caller from mutating a previously signed scope.
  const terms: Terms = {
    ...t, parties: [{ ...a }, { ...b }],
    implementers: executionActors(t).map(x => ({ ...x })),
    obligations: [...new Set(t.obligations)].sort(),
  };
  return [...ledger, { terms, mediator, stage: 'proposed', reason: 'delivered', lastMonth: s.month,
    history: [{ month: s.month, stage: 'proposed', reason: 'delivered' }] }];
}

/** Advance at most one stage per episode/month. Negotiation and performance
 * are independent. Fulfilled agreements ignore negotiation expiry/revision;
 * only observed breach or disappearance/replacement of a party generation ends one.
 * Missing actor observations do not establish disappearance.
 */
export function advance(ledger: Ledger, s: Snapshot): Ledger {
  if (!isMonth(s.month) || ledger.some(e => e.lastMonth > s.month)) return ledger;
  return ledger.map(e => {
    if (e.stage === 'ended' || s.month <= e.lastMonth) return e;
    const { terms: t } = e;
    const key = termsKey(t);
    const next = (stage: Stage, reason: string): Episode => transition(e, s.month, stage, reason);
    const observedBreach = s.breaches.some(b => b.terms === key && b.month > e.lastMonth && b.month <= s.month);
    if (e.stage === 'fulfilled' && observedBreach) return ended(e, s.month, 'breach');
    const partiesReplaced = t.parties.some(p => {
      const current = actor(s, p.id);
      return (current !== undefined && current.identity.generation !== p.generation)
        || (s.retired ?? []).some(r => r.id === p.id && r.generation === p.generation);
    });
    if (partiesReplaced) return ended(e, s.month, 'party-generation-replaced');
    if (e.stage === 'fulfilled') return next('fulfilled', 'in-force');
    if (s.month >= t.expires) return ended(e, s.month, 'proposal-expired');
    const revised = [...t.parties, ...t.implementers].some(p => {
      const current = actor(s, p.id);
      return (current !== undefined && !same(current.identity, p))
        || (s.retired ?? []).some(r => r.id === p.id && r.generation === p.generation);
    });
    if (revised) return ended(e, s.month, 'scope-revised');
    if (e.stage === 'proposed') {
      if (t.parties.some(p => negotiate(s, p) !== true)) return next('proposed', 'authority-held');
      if (t.purpose === 'civil') {
        const preferences = t.parties.map(p => civilPreference(s, t, p));
        if (preferences.includes(false)) return next('proposed', 'civil-benefit-refused');
        if (preferences.includes(null)) return next('proposed', 'civil-benefit-unknown');
      } else if (t.parties.some(p => net(actor(s, p.id)) <= 0)) return next('proposed', 'benefit-held');
      const decisions = t.parties.map(p => signature(s, t, p, 'negotiate'));
      if (decisions.includes(false)) return next('proposed', 'negotiation-refused');
      if (decisions.includes(null)) return next('proposed', 'negotiation-unknown');
      return next('agreed', 'parties-agreed');
    }
    const implementers = executionActors(t);
    const decisions = implementers.map(p => signature(s, t, p, 'perform'));
    if (decisions.includes(false)) return next('agreed', 'performance-refused');
    if (decisions.includes(null)) return next('agreed', 'performance-unknown');
    if (!implementers.every(p => s.performed.some(o => o.terms === key && same(o.actor, p)
      && o.month === s.month))) return next('agreed', 'performance-unobserved');
    return next('fulfilled', 'performance-confirmed');
  });
}
