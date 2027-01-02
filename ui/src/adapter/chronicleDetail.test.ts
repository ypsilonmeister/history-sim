import { describe, expect, it } from 'vitest';
import type { Incident, StateDiff } from '../engine/incident/index.ts';
import { KIND_LABELS } from '../engine/integration/text.ts';
import { chronicleEntries, foldRepulsed, isDetailOnly } from './chronicleDetail.ts';

const SHOWN = [
  'lord_killed', 'nominal_restrained', 'nominal_refuge', 'house_absorbed', 'house_usurped',
  'battle', 'invasion_launched', 'retreat', 'siege_surrendered', 'siege_lifted', 'siege_base_turned', 'supply_exhausted', 'foraging', 'person_died', 'person_born', 'faction_extinct',
  'succession', 'abdication', 'succession_unknown', 'succession_pending_birth', 'authority_transferred', 'control_changed',
  'vassal_independence', 'defection_succeeded', 'alliance_formed', 'alliance_dissolved', 'alliance_broken', 'faction_dispersed', 'relation_changed', 'intrigue_succeeded',
  'infiltration_completed', 'infiltration_resisted', 'rebellion_succeeded', 'rebellion_failed', 'rebellion_reconciled', 'service_entered', 'intervention',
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

const event = (id: string, kind: string, month: number, campaign: string | null, outcome: object = {}, region = 'omi_north') => ({
  incident_id: id, kind, month_index: month, campaign_id: campaign, region_id: region, outcome, state_diffs: [],
  roles: { attacker: 'asakura', defender: 'azai' },
}) as unknown as Incident;
/** 出陣・合戦・撤退の3件。 */
const sortie = (month: number, result = 'repulsed', region = 'omi_north') => [
  event(`${month}-${region}-i`, 'invasion_launched', month, `c${month}-${region}`, {}, region),
  event(`${month}-${region}-b`, 'battle', month, `c${month}-${region}`, { objective_outcome: result }, region),
  event(`${month}-${region}-r`, 'retreat', month, `c${month}-${region}`, {}, region),
];
const shape = (entries: Incident[], keep: (i: Incident) => boolean = () => false) => foldRepulsed(entries, keep)
  .map((row) => (row.type === 'repulsed' ? row.battles.map((b) => b.month_index) : row.incident.incident_id));

describe('撃退に終わった出兵の畳み込み', () => {
  it('出陣と撤退を省き、繰り返しは最後の合戦の位置にまとめる', () => {
    const other = event('x', 'intrigue_succeeded', 11, null);
    expect(shape([...sortie(10), other, ...sortie(12)])).toStrictEqual(['x', [10, 12]]);
  });

  it('最初の合戦から1年を超えるか、支配が変わると束を分ける', () => {
    expect(shape([...sortie(10), ...sortie(22)])).toStrictEqual([[10], [22]]);
    const change = event('c', 'control_changed', 11, null);
    expect(shape([...sortie(10), change, ...sortie(12)])).toStrictEqual([[10], 'c', [12]]);
  });

  it('撃退以外の結果と、残す指定の出兵は畳まない', () => {
    expect(shape(sortie(10, 'failed_garrison_held'))).toStrictEqual(['10-omi_north-i', '10-omi_north-b', '10-omi_north-r']);
    expect(shape(sortie(10), (i) => i.kind === 'battle')).toHaveLength(3);
  });
});
