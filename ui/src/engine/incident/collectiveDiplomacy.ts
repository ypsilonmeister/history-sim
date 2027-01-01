import type { CollectiveIdentity, DiplomaticPurpose, Faction } from './types.ts';

/** The external ledger attests existence independently of any mandate. No military
 * entitlement, head, private land, or inheritance can be derived from this record. */
export function collectiveActive(f: Faction | undefined): boolean {
  return !!(f?.exists && f.status === 'regency' && f.head === null
    && !f.stub && !f.nominal_house && f.collective_diplomacy?.active);
}

export function collectiveIdentity(f: Faction | undefined): CollectiveIdentity | null {
  if (!collectiveActive(f)) return null;
  const { generation, revision } = f!.collective_diplomacy!;
  return { generation, revision };
}

type Verdict = { assent: true; proof: string } | { assent: false | null; proof: null };

/** Half-open interval; no default yes, no resolution of conflicting applicable records.
 * The proof binds the exact action and month, not a person or a reusable group name. */
export function collectiveMandate(f: Faction | undefined, counterpart: string,
  purpose: DiplomaticPurpose, month: number, counterpartGeneration: string | null = null): Verdict {
  const identity = collectiveIdentity(f);
  if (!identity) return { assent: null, proof: null };
  const { generation, revision } = identity;
  const matches = f!.collective_diplomacy!.mandates.filter(m =>
    m.generation === generation && m.revision === revision && m.counterpart === counterpart
    && (m.counterpart_generation ?? null) === counterpartGeneration
    && m.purpose === purpose && m.from_month <= month && month < m.expires_month);
  if (matches.length !== 1) return { assent: null, proof: null };
  const m = matches[0];
  if (m.assent !== true) return { assent: m.assent, proof: null };
  return { assent: true, proof: JSON.stringify([generation, revision, m.id, counterpart, counterpartGeneration, purpose,
    m.from_month, m.expires_month, month]) };
}
