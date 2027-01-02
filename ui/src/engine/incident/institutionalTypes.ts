import type { Choice, Ledger } from './mediatedDiplomacy.ts';

export interface InstitutionalInput {
  group: string;
  grantor: string;
  region: string;
  local: string;
  /** Observed restriction, not a claim to all property in the region. */
  restriction: 'restricted' | 'unknown';
  /** Explicit model assumptions. null = unknown, never inferred from history. */
  negotiate: Choice;
  reciprocal: Choice;
  localConsent: Choice;
  /** Independent execution choices, not inferred from consent or time. */
  localPerformance: Choice;
  grantPerformance: Choice;
  contact: boolean;
  /** Separate hypothetical local asset and military route (not historical). */
  defense?: { parent: string; seat: string; share: number; connection: boolean; initialHostility: boolean };
}
export interface InstitutionalMonth {
  month: number;
  event: 'disputed' | 'proposed' | 'agreed' | 'fulfilled' | 'ended' | 'activity-open' | 'activity-suspended' | 'held';
  reason: string;
}
export interface InstitutionalCaseState {
  input: InstitutionalInput;
  rights: 'restricted' | 'unknown' | 'permitted';
  activity: boolean;
  localUndertaking: boolean;
  civilLedger: Ledger;
  peaceLedger: Ledger;
  evidenceEpoch: string | null;
  peaceOfferEpoch: string | null;
  history: InstitutionalMonth[];
  serial: number;
  breachEpoch: number;
  hasConflict: boolean;
}
