/** 全国版の第1単位（Issue #46、DESIGN.md §11-19）のデータ整合と、4軸ゲート・予定・西進の確認。 */
import { describe, expect, it } from 'vitest';
import evalBase from '@data/integration/naming_eval_cases.json';
import baseReference from '@data/integration/okehazama_reference.json';
import baseWorld from '@data/integration/okehazama_world.json';
import baseTargets from '@data/integration/trace_targets.json';
import evalExtra from '@data/national/naming_eval_cases.json';
import patternExtra from '@data/national/patterns.json';
import referenceData from '@data/national/reference.json';
import hojo from '@data/national/sources/hojo.json';
import takeda from '@data/national/sources/takeda.json';
import uesugi from '@data/national/sources/uesugi.json';
import targetData from '@data/national/trace_targets.json';
import worldData from '@data/national/world_1560.json';
import patternBase from '@data/patterns/s0_patterns.json';
import { validateInvariants, type State } from '../incident/index';
import { buildRegistry, mergePatternData } from '../naming/index';
import { evaluateFourAxes, mergeEvalCases, parseNamingEvalCases } from './gates';
import { validateReference } from './referenceFacts';
import { runWithNaming } from './runner';
import { parseTraceTargets } from './trace';

const world = worldData as any;
const base = baseWorld as any;
const SIDECARS = [takeda, uesugi, hojo] as any[];
const NEW_REGIONS = ['kai', 'shinano_south', 'shinano_north', 'echigo', 'kozuke', 'sagami'];
const NEW_FACTIONS = ['takeda', 'uesugi', 'hojo'];
const STATS = ['ambition', 'intellect', 'leadership', 'loyalty', 'politics', 'valor'];
const SCHEDULE = world.factions.uesugi.stub.schedule as any[];
const SEEDS = [...Array(20).keys()];

describe('全国版のデータ整合', () => {
  it('不変条件・隣接の対称性・ID 参照・能力値', () => {
    expect(() => validateInvariants(structuredClone(world) as State)).not.toThrow();
    for (const [id, r] of Object.entries<any>(world.regions)) {
      for (const n of r.neighbors) expect(world.regions[n].neighbors, `${id}-${n}`).toContain(id);
    }
    for (const [id, p] of Object.entries<any>(world.persons)) {
      expect(Object.keys(world.factions), id).toContain(p.faction);
      expect(Object.keys(p.stats).sort(), id).toEqual(STATS);
      for (const v of Object.values<number>(p.stats)) expect(v >= 0 && v <= 100, id).toBe(true);
      // 没年は世界に入れない（読むと台本になる）
      expect(Object.keys(p).filter((k) => /died|death|life_history/.test(k)), id).toEqual([]);
    }
    const ids = [
      ...Object.values<any>(world.factions).flatMap((f) => [f.head, ...f.heirs]),
      ...world.lineage.memberships.map((m: any) => m.person),
      ...world.lineage.unions.flatMap((u: any) => [u.a, u.b]),
      ...Object.entries<any>(world.lineage.parentage).flatMap(([child, p]) => [child, p.father, p.mother]),
    ].filter((v) => v !== null);
    for (const id of ids) expect(Object.keys(world.persons)).toContain(id);
  });

  it('既存の4勢力・人物・4地域は縦切りと同じで、差は追加の隣接と関係だけ', () => {
    for (const section of ['factions', 'persons'] as const) {
      for (const [id, value] of Object.entries(base[section])) expect(world[section][id], id).toEqual(value);
    }
    const added: Record<string, string[]> = { suruga: ['kai', 'sagami'], mikawa: ['shinano_south'], mino: ['shinano_south'] };
    for (const [id, r] of Object.entries<any>(base.regions)) {
      expect(world.regions[id], id).toEqual({ ...r, neighbors: [...r.neighbors, ...(added[id] ?? [])] });
    }
    expect(world.relations.slice(0, base.relations.length)).toEqual(base.relations);
    expect(world.period).toEqual(base.period);
  });

  it('新規6地域の資源は同じ1組', () => {
    for (const id of NEW_REGIONS) {
      const { controller: _c, neighbors: _n, terrain: _t, ...resources } = world.regions[id];
      expect(resources, id).toEqual({
        occupier: null, occupying_campaign_id: null, occupation_months: 0, population: 10000, kokudaka: 3000,
        devastation: 0, garrison: 500, mobilizable_troops: 200, supply_stock: 200,
      });
    }
  });

  it('追加した人物・地域・勢力・予定にサイドカーがあり、確認済みの種別は閲覧した出典を持つ', () => {
    const records = SIDECARS.flatMap((s) => s.records);
    const has = (kind: string, id: string) => records.some((r) => r.kind === kind && r.id === id);
    for (const [id, p] of Object.entries<any>(world.persons)) {
      if (NEW_FACTIONS.includes(p.faction)) expect(has('person', id), id).toBe(true);
    }
    for (const id of NEW_REGIONS) expect(has('region', id), id).toBe(true);
    for (const id of NEW_FACTIONS) expect(has('faction', id), id).toBe(true);
    for (const entry of SCHEDULE) expect(has('schedule', entry.id), entry.id).toBe(true);
    for (const sidecar of SIDECARS) {
      for (const r of [...sidecar.records, ...(sidecar.castles ?? [])]) {
        // 判定案があるのは武田だけ。仮勢力には採用の印を付けない
        expect(sidecar === takeda ? ['adopted', 'adopted_with_note', 'downgraded', 'held', 'not_applicable']
          : ['not_reviewed_here', 'held'], r.id).toContain(r.verdict);
        const sources = r.source_ids.map((id: string) => sidecar.sources.find((s: any) => s.id === id));
        for (const s of sources) expect(s, r.id).toBeDefined();
        if (r.evidence_type === 'official_secondary' || r.evidence_type === 'compiled') {
          expect(sources.some((s: any) => s.access === 'viewed' && s.evidence_type === r.evidence_type), r.id).toBe(true);
        }
        if (r.evidence_type === 'compiled') expect(r.confidence, r.id).not.toBe('confirmed');
      }
    }
  });

  it('エンジンが読む生年は、閲覧した Wikipedia 以外の出典を持つ（2026-12-09 裁定）', () => {
    for (const sidecar of SIDECARS) {
      for (const r of sidecar.records) {
        if (r.kind !== 'person' || (world.persons[r.id].birth_month ?? null) === null) continue;
        const independent = sidecar.sources.filter((s: any) => r.source_ids.includes(s.id)
          && s.access === 'viewed' && !s.url.includes('wikipedia.org'));
        expect(independent.length, r.id).toBeGreaterThan(0);
      }
    }
  });

  it('武田の判定案と裁定を反映し、格下げ・保留は確度を下げる', () => {
    const records = [...takeda.records, ...takeda.castles] as any[];
    const count = (kind: string) => records.filter((r) => r.kind === kind)
      .reduce<Record<string, number>>((n, r) => ({ ...n, [r.verdict]: (n[r.verdict] ?? 0) + 1 }), {});
    expect(count('person')).toEqual({ adopted: 1, adopted_with_note: 6, downgraded: 2, held: 17 });
    const claims = (verdict: string) => records.filter((r) => r.verdict === verdict && r.kind !== 'stats')
      .map((r) => r.claim_id);
    expect(claims('downgraded').sort()).toEqual(['T-G16', 'T-P10', 'T-P11']);
    for (const r of records) {
      expect(['official_secondary', 'compiled', 'unverified', 'model'], r.id).toContain(r.evidence_type);
      expect(r.basis, r.id).toBeTruthy();
      if (r.verdict === 'adopted_with_note') expect(r.note, r.id).toBeTruthy();
      if (r.verdict === 'downgraded' || r.verdict === 'held') {
        expect(r.confidence, r.claim_id).toBe(r.claim_id === 'T-P15' ? 'tradition' : null);
      }
    }
  });

  it('参照データと目標は縦切りの項目をすべて含む', () => {
    const reference = referenceData as any;
    const original = baseReference as any;
    for (const key of ['reference_facts', 'historical_series']) {
      expect(reference[key]).toEqual(expect.arrayContaining(original[key]));
    }
    for (const [key, value] of Object.entries(original.final_state)) expect(reference.final_state[key]).toMatchObject(value as object);
    expect(reference.counterfactual_check).toEqual(original.counterfactual_check);
    expect(targetData.targets).toEqual(expect.arrayContaining(baseTargets.targets as any));
  });

  it('追加ファイルの id・辞書の衝突はエラー', () => {
    expect(() => mergeEvalCases(evalExtra, evalExtra)).toThrow(/duplicate/);
    expect(() => mergePatternData(patternBase, { dictionaries: { geography_hierarchy: { otaka: 'mino' } } }))
      .toThrow(/conflicting/);
    expect(() => buildRegistry(mergePatternData(patternExtra, patternExtra))).toThrow(/duplicate/);
  });
});

describe('全国版の4軸ゲート', () => {
  it('振幅0で既存9件と第四次川中島が成立し、誤分類と不変条件違反が無い', () => {
    const report = evaluateFourAxes(world as State, validateReference(structuredClone(referenceData) as any), {
      registry: buildRegistry(mergePatternData(patternBase, patternExtra)),
      classificationCases: parseNamingEvalCases(mergeEvalCases(evalBase, evalExtra)),
      traceTargets: parseTraceTargets(targetData),
      seeds: [0, 1], amplitudes: [0, 20],
    });
    const zero = report.generation.trace.amplitude_zero;
    expect(zero.passed).toBe(true);
    expect(report.generation.trace.denominator).toBe(10);
    expect(zero.targets['evt-1561-kawanakajima4']).toMatchObject({ passed: true, scheduled_dependency: true });
    expect(report.generation.by_amplitude['0'].reference_fact_rates!.uesugi_attacked_takeda_at_kawanakajima).toBe(1);
    expect(report.classification.misclassified).toBe(0);
    expect(report.classification.resolution_mismatches).toEqual([]);
    expect(report.world.invariant_violation_count).toBe(0);
    expect(report.world.counterfactual.passed).toBe(true);
    expect(report.world.anonymous_control_amp0_identical).toBe(true);
    expect(report.world.time_shift_amp0_identical).toBe(true);
    expect(Object.values(report.determinism)).toEqual([true, true, true]);
  }, 60000);
});

describe('上杉の予定と武田の西進', () => {
  const runs = [0, 10, 20, 40].flatMap((amplitude) => SEEDS.map((worldSeed) =>
    ({ amplitude, result: runWithNaming(world as State, { worldSeed, amplitude, enableNaming: false }) })));
  const zero = runs.filter((r) => r.amplitude === 0).map((r) => r.result);

  it('振幅0では出兵の予定が2件とも実行される', () => {
    for (const { chronicle } of zero) {
      expect(chronicle.filter((i) => i.kind === 'invasion_launched' && i.outcome.scheduled !== undefined)
        .map((i) => i.outcome.scheduled)).toEqual(['uesugi-1560-etsuzan', 'uesugi-1561-kawanakajima']);
    }
  });

  it('撤収により、上野と北信濃はどの run でも上杉領にならない', () => {
    for (const { result } of runs) {
      const gained = result.chronicle.flatMap((i) => i.state_diffs)
        .filter((d) => /^regions\.(kozuke|shinano_north)\.controller$/.test(d.path) && d.after === 'uesugi');
      expect(gained).toEqual([]);
    }
  });

  // Issue #46 の受け入れ条件。軍（侵攻）と浸透の両方を、全振幅・全シードで見る
  const WEST = ['mikawa', 'owari', 'mino'];
  const AWAY = [...WEST, 'suruga'];
  const FIRST_MARCH = Math.min(...SCHEDULE.filter((e) => e.action === 'invade').map((e) => e.month_index));
  const westward = ({ chronicle, state }: (typeof runs)[number]['result']) => ({
    moves: chronicle.filter((i) => AWAY.includes(i.region_id!)
      && ((i.kind === 'invasion_launched' && i.roles.attacker === 'takeda')
        || (i.kind === 'infiltration_started' && i.roles.actor === 'takeda'))),
    held: WEST.filter((r) => state.regions[r].controller === 'takeda'),
  });
  const control = (amplitude: number) => SEEDS.map((worldSeed) => {
    const w = structuredClone(world);
    w.factions.uesugi.stub.schedule = [];
    return westward(runWithNaming(w as State, { worldSeed, amplitude, enableNaming: false }));
  });

  it('振幅0では西と南へ軍も浸透も出さない。振幅>0でも西の支配は残らず、動くのは最初の出兵まで', () => {
    for (const { amplitude, result } of runs) {
      const { moves, held } = westward(result);
      expect(held).toEqual([]);
      if (amplitude === 0) expect(moves).toEqual([]);
      for (const move of moves) expect(move.month_index).toBeLessThanOrEqual(FIRST_MARCH);
    }
  });

  // 2026-12-09 の裁定で受け入れた実測値（Issue #46）。超えたら原因を調べる
  it('西と南へ侵攻する run は、受け入れた数を超えない', () => {
    for (const [amplitude, accepted] of [[0, 0], [10, 4], [20, 6], [40, 7]]) {
      const invaded = runs.filter((r) => r.amplitude === amplitude
        && westward(r.result).moves.some((i) => i.kind === 'invasion_launched'));
      expect(invaded.length, `amplitude ${amplitude}`).toBeLessThanOrEqual(accepted);
    }
  });

  it('対照: 上杉の予定を空にすると、武田は西の地域を取る（牽制は予定の出兵に依る）', () => {
    for (const { held } of control(0)) expect(held).toEqual(['mino']);
    for (const amplitude of [10, 20, 40]) {
      const results = control(amplitude);
      expect(results.filter((r) => r.held.length > 0).length).toBeGreaterThan(SEEDS.length / 2);
      expect(results.some((r) => r.moves.some((i) => i.kind === 'invasion_launched'))).toBe(true);
    }
  }, 60000);
});
