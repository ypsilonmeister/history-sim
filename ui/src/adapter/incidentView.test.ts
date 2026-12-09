import { describe, expect, it } from 'vitest';
import { ROLE_LABELS } from '../data/metadata.ts';
import { FACTION_ANCHOR, SITES } from '../data/geography.ts';
import type { Incident, Intervention, State } from '../engine/incident/index.ts';
import { diffChronicles } from '../engine/integration/compare.ts';
import { runWithNaming, toIndex } from '../engine/integration/runner.ts';
import { WORLD } from '../engine/integration/world.ts';
import type { NamingReport, PatternMatch } from '../engine/naming/index.ts';
import {
  controlHistory, cutInsFor, diffUntil, factionAnchor, HEIR_LABELS, TERRAIN_LABELS,
} from './incidentView.ts';

const incident = (id: string, month: number, kind: string, roles: Incident['roles'] = {}): Incident => ({
  incident_id: id, kind, month_index: month, campaign_id: null, region_id: 'owari', roles,
  causal_links: [], pre_state_ref: {}, outcome: {}, state_diffs: [], rng_traces: [],
});
const match = (over: Partial<PatternMatch>): PatternMatch => ({
  match_id: 'm1', display_name: '合成の戦い', primary_incident_id: 'a', candidate_incident_ids: ['a', 'b'],
  status: 'exact', resolution_state: 'accepted', diffs: [], ...over,
} as PatternMatch);
const source = (chronicle: Incident[], matches: PatternMatch[]) =>
  ({ chronicle, state: WORLD, namingReport: { matches } as NamingReport });

const chronicle = [
  incident('a', 10, 'battle'),
  incident('b', 11, 'person_died', { person: 'imagawa-yoshimoto' }),
  incident('c', 11, 'control_changed'),
  incident('d', 11, 'battle'),
  incident('e', 11, 'invasion_launched'),
];

describe('cutInsFor', () => {
  it('複数月にまたがる命名は最も遅い月に1回だけ出し、構成する出来事は無名に入れない', () => {
    const run = source(chronicle, [match({})]);
    expect(cutInsFor(run, 10)).toStrictEqual([]);
    const cards = cutInsFor(run, 11);
    expect(cards.map((c) => c.type)).toStrictEqual(['exact', 'unnamed']);
    expect(cards[0]).toMatchObject({ title: '合成の戦い', fallen: ['imagawa-yoshimoto'] });
    // 同じ月の無名は1枚にまとめ、大事件でない出陣は含めない
    expect(cards[1]).toMatchObject({ events: [{ id: 'c' }, { id: 'd' }] });
  });

  it.each([['contested', '競合'], ['deferred', '判定保留']] as const)('%s は命名カードを出さず注記する', (state, note) => {
    const run = source(chronicle, [match({ resolution_state: state, primary_incident_id: 'd', candidate_incident_ids: ['d'] })]);
    const cards = cutInsFor(run, 11);
    expect(cards.map((c) => c.type)).toStrictEqual(['unnamed']);
    expect(cards[0].events).toContainEqual(expect.objectContaining({ id: 'd', note }));
  });

  it('実データ: 無介入は完全一致2件と部分一致2件、信長の統率30は部分一致と無名の大事件', () => {
    const all = (interventions: Intervention[]) => {
      const run = runWithNaming(WORLD, { interventions });
      return Array.from({ length: run.last - run.first + 1 }, (_, i) => cutInsFor(run, run.first + i)).flat();
    };
    expect(all([]).map((c) => c.type)).toStrictEqual([
      'exact', 'exact', ...Array<string>(4).fill('unnamed'), 'partial', ...Array<string>(6).fill('unnamed'),
      'partial', ...Array<string>(4).fill('unnamed'),
    ]);
    const changed = all([{
      month_index: toIndex(WORLD.period.start), kind: 'set_stat', person_id: 'oda-nobunaga', stat: 'leadership', value: 30,
    }]);
    const partial = changed.filter((c) => c.type === 'partial');
    // 桶狭間の部分一致と、時期の遅れた義龍の死
    expect(partial).toHaveLength(2);
    expect(partial[0]).toMatchObject({ diffs: ['結果: 期待=今川義元の戦死 / 実測=生存'] });
    // 統率30でも織田は守りきるので静かな世界になる。統率0まで下げると最初の合戦が今川の勝ちになり、無名の大事件が出る（#51）
    expect(changed.some((c) => c.type === 'unnamed')).toBe(false);
    const collapsed = all([{
      month_index: toIndex(WORLD.period.start), kind: 'set_stat', person_id: 'oda-nobunaga', stat: 'leadership', value: 0,
    }]);
    expect(collapsed.some((c) => c.type === 'unnamed')).toBe(true);
  });
});

describe('表示モデル', () => {
  it('独立勢力の代表点は支配地域で、支配地がなければ描かない', () => {
    const state = { regions: { mikawa: { controller: 'fac_ind_x' } } } as unknown as State;
    expect(factionAnchor(state, 'oda')).toBe(FACTION_ANCHOR.oda);
    expect(factionAnchor(state, 'fac_ind_x')).toBe(SITES.mikawa.display);
    expect(factionAnchor(state, 'fac_ind_y')).toBeNull();
  });

  it('世界データとエンジンが設定する値に日本語ラベルがある', () => {
    const roles = [...Object.values(WORLD.persons).map((p) => p.role),
      'head', 'retainer', 'former_head', 'deceased', 'de_facto_leader', 'exiled'];
    const heirs = [...Object.values(WORLD.factions).map((f) => f.heir_status), 'known', 'partial', 'unknown', 'none'];
    const terrains = [...Object.values(WORLD.regions).map((r) => r.terrain), 'plain', 'hill', 'mountain', 'fort'];
    expect(roles.filter((r) => !ROLE_LABELS[r])).toStrictEqual([]);
    expect(heirs.filter((h) => !HEIR_LABELS[h])).toStrictEqual([]);
    expect(terrains.filter((t) => !TERRAIN_LABELS[t])).toStrictEqual([]);
  });

  it('差と支配の移り変わりは表示月まで', () => {
    const moved = { ...incident('f', 12, 'control_changed'), state_diffs: [{ path: 'regions.owari.controller', before: 'oda', after: 'imagawa' }] };
    expect(controlHistory([moved], 'owari', 11)).toStrictEqual([]);
    expect(controlHistory([moved], 'owari', 12)).toMatchObject([{ from: 'oda', to: 'imagawa' }]);
    const diff = diffChronicles({ chronicle: [], namingReport: null }, { chronicle, namingReport: null });
    expect(diffUntil(diff, 10).added.map((i) => i.incident_id)).toStrictEqual(['a']);
  });
});
