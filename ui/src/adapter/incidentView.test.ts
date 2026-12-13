import { describe, expect, it } from 'vitest';
import { ROLE_LABELS } from '../data/metadata.ts';
import { NATIONAL_GEO } from '../data/geography.national';
import { OKEHAZAMA_GEO, FACTION_ANCHOR, SITES } from '../data/geography.ts';
import type { Incident, State } from '../engine/incident/index.ts';
import { diffChronicles } from '../engine/integration/compare.ts';
import { WORLD } from '../engine/integration/world.ts';
import type { NamingReport, PatternMatch } from '../engine/naming/index.ts';
import {
  controlHistory, cutInPoint, cutInsFor, diffUntil, factionAnchor, HEIR_LABELS, TERRAIN_LABELS,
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
      'head', 'retainer', 'former_head', 'deceased', 'de_facto_leader', 'house_authority', 'exiled'];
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

it('完全一致は地点の印、次に地域の拠点を使う', () => {
  const [exact, unnamed] = cutInsFor(source(chronicle, [match({ pattern_id: 'pat-1560-okehazama' })]), 11);
  if (exact.type !== 'exact') throw new Error('完全一致の fixture が必要');
  expect(cutInPoint(exact, NATIONAL_GEO)).toEqual(NATIONAL_GEO.sites.okehazama.marker);
  expect(cutInPoint(exact, OKEHAZAMA_GEO)).toEqual(SITES.okehazama.display);
  const moribe = { ...exact, patternId: 'pat-1561-moribe', region: 'mino' };
  expect(cutInPoint(moribe, NATIONAL_GEO)).toEqual(NATIONAL_GEO.sites.mino.marker);
  expect(cutInPoint({ ...moribe, region: null }, NATIONAL_GEO)).toBeNull();
  expect(cutInPoint({ ...exact, type: 'partial' }, NATIONAL_GEO)).toBeNull();
  expect(cutInPoint(unnamed, NATIONAL_GEO)).toBeNull();
});
