import { expect, it } from 'vitest';
import data from '@data/national/spine.json';
import patterns from '@data/national/patterns.json';
import world from '@data/national/world_1560.json';
import targets from '@data/national/trace_targets.json';
import reference from '@data/national/reference.json';
import { windows } from './score.ts';

it('背骨項目を前提順に並べ、保留・格下げを除く（13項目目は2026-12-22裁定、14〜24は #265 第1弾、25〜38は #265 第2弾、39〜43は第3弾）', () => {
  const ids = data.items.map(i => i.id);
  expect(ids).toEqual(Array.from({ length: 43 }, (_, i) => 'spine-' + String(i + 1).padStart(2, '0')));
  expect(data.items.filter(i => i.required).map(i => i.id.slice(-2))).toEqual(['04', '06', '07', '08', '11', '12', '21', '39', '40']);
  const excluded = ['A12', 'A15', 'A16', 'A17', 'A18', 'B02', 'B03', 'B16', 'B17', 'B18'];
  for (const [index, item] of data.items.entries()) {
    if (item.after) expect(ids.slice(0, index)).toContain(item.after);
    if (item.kind === 'relation_improve') {
      expect(item.params.pair).toHaveLength(2);
      expect(['alliance', 'peace']).toContain(item.params.goal);
    }
    for (const s of item.sources) {
      if ('row' in s && s.row) {
        expect(excluded).not.toContain(s.row);
        expect(['adopt', 'adopt_with_note']).toContain(s.verdict);
      }
      if ('reference' in s) expect(reference.reference_facts.map(f => f.id)).toContain(s.reference);
      if ('trace' in s) expect(s.trace).toBe(item.params.target);
    }
  }
});

it('対象の地域・勢力・人物・照合目標が実在し、N1 の範囲が支配の対象に一致する', () => {
  const allowed: Record<string, string[]> = {};
  for (const { params: p } of data.items) {
    if (p.region) expect(world.regions).toHaveProperty(p.region);
    if (p.person) expect(world.persons).toHaveProperty(p.person);
    if (p.target) {
      const target = targets.targets.find(t => t.event_id === p.target);
      expect(target?.tier).toBe(['evt-1560-okehazama', 'evt-1561-kawanakajima4'].includes(p.target) ? 'exact' : 'excluded');
      expect(target?.pattern_id).toBe(p.target.replace('evt-', 'pat-'));
    }
    if (p.fact) expect(reference.reference_facts.map(f => f.id)).toContain(p.fact);
    for (const id of [p.from, p.to, p.faction, p.attacker, p.defender, ...p.pair ?? []]) {
      if (id) expect(world.factions).toHaveProperty(id);
    }
    for (const [region, holder] of Object.entries(p.holders ?? {})) {
      expect(world.regions).toHaveProperty(region);
      expect(world.factions).toHaveProperty(holder);
      allowed[region] = [holder];
    }
    if (p.region && p.from && p.to) allowed[p.region] = [p.from, p.to];
  }
  expect(data.negative_signals.allowed).toEqual(allowed);
});

// 許容幅の既定は±12。期間・通期の項目は0、北上野は越山の直後に限る±3（#265）。
const tolerances: Record<string, number> = {
  'spine-02': 0, 'spine-04': 0, 'spine-13': 0, 'spine-19': 3, 'spine-24': 0,
};

it('窓は両端を含み、史実の基準は合否の窓、exact は観測窓に収まる', () => {
  for (const item of data.items) {
    for (const bounds of [item.anchor, item.exact_window, item.observation_window]) {
      if (!bounds) continue;
      expect(bounds).toHaveLength(2);
      for (const label of bounds) expect(label).toMatch(/^\d{4}-(0[1-9]|1[0-2])$/);
      expect(bounds[0] <= bounds[1]).toBe(true);
    }
    const { anchor, window, observation } = windows(item as Parameters<typeof windows>[0]);
    expect(window[0] <= anchor[0] && anchor[1] <= window[1]).toBe(true);
    if (item.kind === 'event') {
      expect(observation![0] <= window[0] && window[1] <= observation![1]).toBe(true);
    } else expect(item.tolerance_months).toBe(tolerances[item.id] ?? 12);
  }
});

it('受け入れ期間外の合戦は背骨と命名器で同じ当事者・場所・窓・勝敗を使う', () => {
  for (const item of data.items.filter(i => i.kind === 'event')) {
    const target = targets.targets.find(t => t.event_id === item.params.target)!;
    if (target.tier !== 'excluded') continue;
    const pattern = patterns.patterns.find(p => p.pattern_id === target.pattern_id)!;
    const params = Object.fromEntries(pattern.predicates.map(p => [p.id, p.params]));
    const { window, observation } = windows(item as Parameters<typeof windows>[0]);
    expect(params.p_attacker_faction.equals).toBe(item.params.attacker);
    expect(params.p_defender_faction.equals).toBe(item.params.defender);
    expect(params.p_location.exact_regions).toEqual([item.params.region]);
    expect(params.p_time_near).toEqual({ start_month_index: window[0], end_month_index: window[1] });
    expect(params.p_time_window).toEqual({ start_month_index: observation![0], end_month_index: observation![1] });
    expect(params.p_battle_outcome?.equals).toBe(item.params.outcome);
  }
});
