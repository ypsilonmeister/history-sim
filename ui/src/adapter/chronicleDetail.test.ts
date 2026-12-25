import { describe, expect, it } from 'vitest';
import type { Incident, StateDiff } from '../engine/incident/index.ts';
import { KIND_LABELS } from '../engine/integration/text.ts';
import { chronicleEntries, isDetailOnly } from './chronicleDetail.ts';

const SHOWN = [
  'lord_killed', 'nominal_restrained', 'nominal_refuge', 'house_absorbed', 'house_usurped',
  'battle', 'invasion_launched', 'retreat', 'siege_surrendered', 'siege_lifted', 'supply_exhausted', 'foraging', 'person_died', 'person_born', 'faction_extinct',
  'succession', 'abdication', 'succession_unknown', 'succession_pending_birth', 'authority_transferred', 'control_changed',
  'vassal_independence', 'defection_succeeded', 'alliance_formed', 'alliance_dissolved', 'alliance_broken', 'faction_dispersed', 'relation_changed', 'intrigue_succeeded',
  'infiltration_completed', 'infiltration_resisted', 'rebellion_succeeded', 'rebellion_failed', 'rebellion_reconciled', 'intervention',
];
const DETAIL = [
  'intent_rejected', 'alliance_rejected', 'defection_failed', 'intrigue_failed', 'infiltration_started',
  'infiltration_progressed', 'infiltration_stalled', 'infiltration_aborted', 'infiltration_retargeted',
  'loyalty_wavered', 'conflict_resolved', 'birth_cancelled',
];
const BY_RELATIONS = ['intrigue_exposed', 'infiltration_exposed'];

const incident = (kind: string, ...paths: string[]) => ({
  kind, state_diffs: paths.map((path): StateDiff => ({ path, before: null, after: null })),
}) as unknown as Incident;

describe('年代記の振り分け', () => {
  it('全 kind を過不足なく分類する', () => {
    expect([...SHOWN, ...DETAIL, ...BY_RELATIONS].sort()).toStrictEqual(Object.keys(KIND_LABELS).sort());
    expect(SHOWN.filter((k) => isDetailOnly(incident(k)))).toStrictEqual([]);
    expect(DETAIL.filter((k) => !isDetailOnly(incident(k, 'relations')))).toStrictEqual([]);
  });

  it.each(BY_RELATIONS)('%s は関係差分があるときだけ出す', (kind) => {
    expect(isDetailOnly(incident(kind, 'persons.x.role', 'relations'))).toBe(false);
    expect(isDetailOnly(incident(kind))).toBe(true);
    expect(isDetailOnly(incident(kind, 'persons.x.loyalty'))).toBe(true);
  });

  it('オフは詳細だけを除き、オンは全件で、順序と入力を変えない', () => {
    const input = [incident('battle'), incident('intrigue_failed'), incident('unknown_kind'), incident('succession')];
    const copy = [...input];
    expect(chronicleEntries(input, false)).toStrictEqual([copy[0], copy[2], copy[3]]);
    expect(chronicleEntries(input, true)).toStrictEqual(copy);
    expect(input).toStrictEqual(copy);
  });
});
