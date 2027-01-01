import { describe, expect, it } from 'vitest';
import { worlds } from '../../data/worlds.ts';
import { IncidentConfig } from '../incident/index.ts';
import { historyDeviations } from './digest.ts';
import { runWithNaming } from './runner.ts';

describe('命名されなかった大事件の順位（Issue #306）', () => {
  it('全国版の手入れ0では、支配の変化が人物の病死と合戦より先に並ぶ', () => {
    const def = worlds().national_1560;
    const run = runWithNaming(def.world, { worldSeed: 0, amplitude: 0, registry: def.registry, captureStateHashes: false });
    const unnamed = historyDeviations(run, def.reference, def.registry, def.traceTargets)
      .filter((d) => d.title.startsWith('史実にない大事件'));
    // 重み0の勢力離散（faction_dispersed）は重み1の支配変化より先に来る。支配変化は病死・合戦より先に並ぶ
    expect(unnamed.slice(0, 4).every((d) => d.title.includes('の支配変化') || d.title.includes('の離散'))).toBe(true);
    const firstControl = unnamed.findIndex((d) => d.title.includes('の支配変化'));
    const firstDeathOrBattle = unnamed.findIndex((d) => d.title.includes('の病死') || d.title.includes('の合戦'));
    expect(firstControl).toBeGreaterThanOrEqual(0);
    expect(firstDeathOrBattle).toBeGreaterThan(firstControl);
    // 重みは昇順で、同じ重みの中は月の順
    const order = unnamed.map((d) => [d.rank[1] as number, d.rank[2] as number]);
    expect(order).toStrictEqual([...order].sort((a, b) => a[0] - b[0] || a[1] - b[1]));
  }, 60_000); // 全国版を通しで1回実行するので、既定の5秒では CI で足りない
});

describe('結末の表示', () => {
  const digest = (
    def: ReturnType<typeof worlds>['owari_1552'], run: ReturnType<typeof runWithNaming>, targets = def.traceTargets,
  ) => historyDeviations(run, def.reference, def.registry, targets);

  it('世界の最終月より後が期限の出来事は、未成立にしない', () => {
    const def = worlds().owari_1552;
    const run = runWithNaming(def.world, { registry: def.registry, captureStateHashes: false });
    // 照合そのものは行われていて、表示から外しているだけ
    expect(run.diagnostics['pat-1561-moribe']).toBeDefined();
    expect(digest(def, run).filter((d) => d.title.endsWith('は未成立'))).toStrictEqual([]);
  });

  it('時期だけ外れた合戦は部分一致で1回だけ出し、「起きていません」と重ねない', () => {
    const def = worlds().national_1560;
    // #32 の既定では川中島が完全一致する。部分一致の表示は #291 の7月出陣で検査する。
    const run = runWithNaming(def.world, {
      worldSeed: 0, amplitude: 0, registry: def.registry, captureStateHashes: false,
      config: new IncidentConfig({ THEATER_CORPS_ENABLED: 0 }),
    });
    const titles = historyDeviations(run, def.reference, def.registry, def.traceTargets).map((d) => d.title);
    expect(titles).toContain('第四次川中島の戦いは部分一致');
    expect(titles).not.toContain('参照事実が未達: uesugi_attacked_takeda_at_kawanakajima');
    // 部分一致が無ければ、参照事実の未達は残る
    const unmatched = { ...run, namingReport: { ...run.namingReport!,
      matches: run.namingReport!.matches.filter((m) => m.pattern_id !== 'pat-1561-kawanakajima4') } };
    expect(historyDeviations(unmatched, def.reference, def.registry, def.traceTargets).map((d) => d.title))
      .toContain('参照事実が未達: uesugi_attacked_takeda_at_kawanakajima');
  }, 60_000);

  it('当事者の違う出来事との差は並べず、同じ当事者の出来事との差は日本語で示す', () => {
    const def = worlds().okehazama_world;
    const run = runWithNaming(def.world, { registry: def.registry, captureStateHashes: false });
    const moribe = (attacker: string) => digest(def, {
      ...run,
      namingReport: { ...run.namingReport!, matches: run.namingReport!.matches.filter((m) => m.pattern_id !== 'pat-1561-moribe') },
      diagnostics: { 'pat-1561-moribe': { ...run.diagnostics['pat-1561-moribe'], failed_predicates: [
        { predicate_id: 'p_attacker', category: 'party_role', verdict: 'violated', expected: 'oda', observed: attacker, detail: '', missing_fields: [] },
      ] } },
    }, { targets: [] }).find((d) => d.title === '森部の戦いは未成立')!.detail;
    expect(moribe('hojo')).toBe('該当する出来事がありません');
    const location = digest(def, {
      ...run,
      namingReport: { ...run.namingReport!, matches: [] },
      diagnostics: { 'pat-1561-moribe': { ...run.diagnostics['pat-1561-moribe'], failed_predicates: [
        { predicate_id: 'p_location', category: 'location', verdict: 'violated',
          expected: { exact_regions: ['mino'], allow_neighbor_hops: 0 }, observed: ['owari'], detail: '', missing_fields: [] },
        { predicate_id: 'p_time_near', category: 'time_window', verdict: 'indeterminate', expected: null, observed: null, detail: '', missing_fields: [] },
      ] } },
    }, { targets: [] }).find((d) => d.title === '森部の戦いは未成立')!.detail;
    expect(location).toBe('場所: 史実は美濃、この世界は尾張 ／ 時期は判定できません');
  });
});
