/** 全国版の第1単位（Issue #46、DESIGN.md §11-19）のデータ整合と、4軸ゲート・予定・西進の確認。 */
import { describe, expect, it } from 'vitest';
import evalBase from '@data/integration/naming_eval_cases.json';
import evalExtra from '@data/national/naming_eval_cases.json';
import patternExtra from '@data/national/patterns.json';
import referenceData from '@data/national/reference.json';
import targetData from '@data/national/trace_targets.json';
import worldData from '@data/national/world_1560.json';
import patternBase from '@data/patterns/s0_patterns.json';
import { monthIndex, type State } from '../engine/incident/index';
import { buildRegistry, mergePatternData } from '../engine/naming/index';
import { evaluateFourAxes, mergeEvalCases, parseNamingEvalCases } from '../engine/integration/gates';
import { effectiveAuthority } from '../engine/incident/state';
import { getWorld } from '../data/worlds';
import { historyDeviations } from '../engine/integration/digest';
import { checkReferenceFacts, matchingAbdications, validateReference } from '../engine/integration/referenceFacts';
import { runWithNaming } from './realRuns';
import { assignTargets, parseTraceTargets } from '../engine/integration/trace';

const world = worldData as any;
const SCHEDULE = world.factions.uesugi.stub.schedule as any[];
const SEEDS = [...Array(20).keys()];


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
    for (const suffix of ['siege', 'held', 'withdrawal']) {
      const id = `evt-1561-odawara-${suffix}`;
      expect(report.generation.trace.excluded[id]).toContain('#87');
      expect(zero.targets[id]).toBeUndefined();
    }
    expect(zero.targets['evt-1561-kawanakajima4']).toMatchObject({ passed: true, scheduled_dependency: true });
    expect(report.generation.by_amplitude['0'].reference_fact_rates!.uesugi_attacked_takeda_at_kawanakajima).toBe(1);
    expect(report.classification.misclassified).toBe(0);
    expect(report.classification.resolution_mismatches).toEqual([]);
    expect(report.world.invariant_violation_count).toBe(0);
    expect(report.world.counterfactual.passed).toBe(true);
    expect(report.world.anonymous_control_amp0_identical).toBe(true);
    expect(report.world.time_shift_amp0_identical).toBe(true);
    expect(Object.values(report.determinism)).toEqual([true, true, true]);
  });
});

describe('全国版の通期実行', () => {
  const runs = [0, 10, 20, 40].flatMap((amplitude) => SEEDS.map((worldSeed) =>
    ({ amplitude, result: runWithNaming(world as State, { worldSeed, amplitude, enableNaming: false }) })));
  const zero = runs.filter((r) => r.amplitude === 0).map((r) => r.result);

  it('北畠・九鬼の中核と北畠の当主が振幅0の通期で存続し、1562年の生前継承が成立する', () => {
    const target = referenceData.reference_facts.find((fact) =>
      fact.id === 'kitabatake_tomofusa_abdication_with_authority_in_1562')!;
    const observations = zero.map(({ seriesStates, chronicle, timeline }, seed) => {
      for (const [month, state] of Object.entries(seriesStates)) {
        expect(state.regions.ise_south.controller, `seed ${seed}, month ${month}`).toBe('kitabatake');
        expect(state.regions.shima_tashiro.controller, `seed ${seed}, month ${month}`).toBe('kuki');
        expect(state.factions.kitabatake?.head, `seed ${seed}, month ${month}`).toBeTruthy();
      }
      const [transfer] = matchingAbdications(chronicle, target.params, (month) => timeline.getStateAtMonth(month));
      expect(transfer, `seed ${seed}: 北畠の生前継承`).toBeDefined();
      return { seed, month: transfer?.month_index ?? null };
    });
    console.info('北畠の生前継承の観測（月番号）', JSON.stringify(observations));
  });

  it('斎藤・武田の通期の生前譲渡は全振幅・全シードで0件（Issue #85）', () => {
    for (const [index, { amplitude, result }] of runs.entries()) {
      const abdications = result.chronicle.filter((incident) => incident.kind === 'abdication'
        && (incident.roles.faction === 'saito' || incident.roles.faction === 'takeda'));
      expect(abdications, `amplitude ${amplitude}, seed ${SEEDS[index % SEEDS.length]}`).toEqual([]);
    }
  });

  it('浅井・朝倉・若狭武田に生前譲渡がなく、六角の実権者が有効な間は蓄積しない', () => {
    for (const [index, { amplitude, result }] of runs.entries()) {
      const label = `amplitude ${amplitude}, seed ${SEEDS[index % SEEDS.length]}`;
      expect(result.chronicle.filter((i) => i.kind === 'abdication'
        && ['azai', 'asakura', 'wakasa-takeda', 'rokkaku'].some((id) => i.roles.faction === id)), label).toEqual([]);
      const checkpoints = new Map([...result.timeline.keyframes].map(([month, frame]) => [month, frame.state]));
      for (const incident of result.chronicle) {
        if (incident.kind === 'authority_transferred' && incident.roles.faction === 'rokkaku') {
          checkpoints.set(incident.month_index, result.timeline.getStateAtMonth(incident.month_index));
        }
      }
      for (const [month, state] of checkpoints) {
        const faction = state.factions.rokkaku;
        if (effectiveAuthority(state, 'rokkaku')) {
          expect(faction.abdication_progress, `${label}, month ${month}`).toBeFalsy();
        } else if (faction.abdication_progress) {
          expect(faction.abdication_progress.load, `${label}, month ${month}`)
            .toBeLessThanOrEqual(Math.floor(faction.abdication_progress.limit * 3 / 4));
        }
      }
    }
  });

  it('振幅0の全シードで1560年5月・6月・7月の浅井当主は久政', () => {
    for (const [seed, result] of zero.entries()) {
      for (const month of [5, 6, 7]) {
        expect(result.seriesStates[monthIndex(1560, month)].factions.azai.head, `seed ${seed}, month ${month}`)
          .toBe('azai-hisamasa');
      }
    }
  });

  it('振幅0で信長は1567年末まで、今川家と氏真は1564年末まで存続する（§11-24）', () => {
    const end = monthIndex(1567, 12);
    const imagawaDeadline = monthIndex(1564, 12);
    const start = monthIndex(...(worldData.period.start as [number, number]));
    const observations = zero.map(({ chronicle, seriesStates }, seed) => {
      const death = (person: string) => chronicle.find((i) => i.kind === 'person_died' && i.roles.person === person);
      const nobunaga = death('oda-nobunaga');
      const ujizane = death('imagawa-ujizane');
      const extinction = chronicle.find((i) => i.kind === 'faction_extinct' && i.roles.faction === 'imagawa');
      let firstSurugaLoss: { month: number; controller: string | null } | null = null;
      for (let month = start; month <= end; month++) {
        const controller = seriesStates[month].regions.suruga.controller;
        if (controller !== 'imagawa') firstSurugaLoss ??= { month, controller };
      }
      return {
        seed, nobunaga: nobunaga?.month_index ?? null,
        ujizane: ujizane ? { month: ujizane.month_index, reason: ujizane.outcome.reason } : null,
        extinction: extinction?.month_index ?? null,
        firstSurugaLoss,
        surugaAtEnd: seriesStates[end].regions.suruga.controller,
        imagawaHeadAtEnd: seriesStates[end].factions.imagawa?.head ?? null,
      };
    });
    console.info('振幅0の駿河・今川家の観測（月番号）', JSON.stringify(observations));
    for (const { seed, nobunaga, ujizane, extinction } of observations) {
      expect(nobunaga ?? Infinity, `seed ${seed}: 信長の死亡月`).toBeGreaterThan(end);
      expect(ujizane?.month ?? Infinity, `seed ${seed}: 氏真の死亡月`).toBeGreaterThan(imagawaDeadline);
      expect(extinction ?? Infinity, `seed ${seed}: 今川家の断絶月`).toBeGreaterThan(imagawaDeadline);
    }
  });

  it('振幅0では出兵の予定が2件とも実行される', () => {
    for (const { chronicle } of zero) {
      expect(chronicle.filter((i) => i.kind === 'invasion_launched' && i.outcome.scheduled !== undefined)
        .map((i) => i.outcome.scheduled)).toEqual(['uesugi-1560-etsuzan', 'uesugi-1561-kawanakajima']);
    }
  });

  it('越山前は対立に留まり、8月の交戦移行が越山の処理に先行する（#91）', () => {
    const august = monthIndex(1560, 8);
    const pair = (state: State) => state.relations.filter(({ between }) => (
      between.includes('hojo') && between.includes('uesugi')
    ));
    for (const [seed, { chronicle, timeline }] of zero.entries()) {
      for (const month of [5, 6, 7]) {
        const state = timeline.getStateAtMonth(monthIndex(1560, month));
        expect(pair(state).map((r) => r.kind), `seed ${seed}, month ${month}`).toEqual(['hostile']);
        expect(state.factions.hojo.head).toBe('hojo-ujimasa');
        expect(effectiveAuthority(state, 'hojo')).toBe('hojo-ujiyasu');
      }
      const scheduled = chronicle.filter((i) => i.outcome.scheduled === 'uesugi-1560-etsuzan-war');
      expect(scheduled, `seed ${seed}`).toEqual([expect.objectContaining({
        kind: 'relation_changed', month_index: august, outcome: expect.objectContaining({ relation: 'war' }),
      })]);
      const attempts = chronicle.filter((i) => i.outcome.scheduled === 'uesugi-1560-etsuzan');
      expect(attempts, `seed ${seed}`).toEqual([expect.objectContaining({ month_index: august })]);
      // 出兵そのものの成功は、直前の予定2件のテストで検証する。
      expect(chronicle.indexOf(attempts[0]), `seed ${seed}`).toBeGreaterThan(chronicle.indexOf(scheduled[0]));
      expect(pair(timeline.getStateAtMonth(august)).map((r) => r.kind)).toEqual(['war']);
    }
  });

  it('越山前に北条は上杉へ出兵・交戦しない（#91）', () => {
    const august = monthIndex(1560, 8);
    for (const [seed, { chronicle }] of zero.entries()) {
      const early = chronicle.filter((i) => i.month_index < august && (
        i.roles.attacker === 'hojo' && (
          (i.kind === 'invasion_launched' && i.region_id === 'echigo')
          || (i.kind === 'battle' && i.roles.defender === 'uesugi')
        )
      ));
      expect(early.map(({ incident_id, kind }) => ({ incident_id, kind })), `seed ${seed}`).toEqual([]);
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
  // 受け入れた期間は 1562年12月まで。実行期間は 1567年12月まで延ばしたので、範囲を限って見る（延長分は観測値 §4）
  const ACCEPTED_END = 1562 * 12 + 12;
  const FIRST_MARCH = Math.min(...SCHEDULE.filter((e) => e.action === 'invade').map((e) => e.month_index));
  const westward = ({ chronicle, seriesStates }: (typeof runs)[number]['result']) => ({
    moves: chronicle.filter((i) => i.month_index <= ACCEPTED_END && AWAY.includes(i.region_id!)
      && ((i.kind === 'invasion_launched' && i.roles.attacker === 'takeda')
        || (i.kind === 'infiltration_started' && i.roles.actor === 'takeda'))),
    held: WEST.filter((r) => seriesStates[ACCEPTED_END].regions[r].controller === 'takeda'),
  });
  const control = (amplitude: number) => SEEDS.map((worldSeed) => {
    const w = structuredClone(world);
    w.factions.uesugi.stub.schedule = [];
    // 比較するのは1562年12月までなので、対照側もその月で実行を終える。
    return westward(runWithNaming(w as State, { worldSeed, amplitude, enableNaming: false, end: ACCEPTED_END }));
  });

  it('〜1562年12月: 振幅0では西と南へ軍も浸透も出さない。振幅>0でも西の支配は残らず、動くのは最初の出兵まで', () => {
    for (const { amplitude, result } of runs) {
      const { moves, held } = westward(result);
      expect(held).toEqual([]);
      if (amplitude === 0) expect(moves).toEqual([]);
      for (const move of moves) expect(move.month_index).toBeLessThanOrEqual(FIRST_MARCH);
    }
  });

  // 2026-12-09 の裁定で受け入れた実測値（Issue #46）。超えたら原因を調べる
  it('〜1562年12月: 西と南へ侵攻する run は、受け入れた数を超えない', () => {
    for (const [amplitude, accepted] of [[0, 0], [10, 4], [20, 6], [40, 7]]) {
      const invaded = runs.filter((r) => r.amplitude === amplitude
        && westward(r.result).moves.some((i) => i.kind === 'invasion_launched'));
      expect(invaded.length, `amplitude ${amplitude}`).toBeLessThanOrEqual(accepted);
    }
  });

  it('対照: 上杉の予定を空にすると、武田は西の地域を取る（牽制は予定の出兵に依る）', () => {
    // 抑えの無い世界での拡大の到達範囲は、人物追加の時機で変わりうる観察量。
    // コーディネーター裁定（2026-12-09）: https://github.com/ypsilonmeister/history-sim/issues/67#issuecomment-7553643672
    for (const { held } of control(0)) expect(held).toEqual(['owari', 'mino']);
    for (const amplitude of [10, 20, 40]) {
      const results = control(amplitude);
      expect(results.filter((r) => r.held.length > 0).length).toBeGreaterThan(SEEDS.length / 2);
      expect(results.some((r) => r.moves.some((i) => i.kind === 'invasion_launched'))).toBe(true);
    }
  }, 60000);
});

describe('今川の実権移行の照合（Issue #74）', () => {
  const spec = getWorld('national_1560')!;
  const fact = 'ujizane_received_imagawa_authority';
  const failure = '義元の戦死に続く今川氏真への実権移行が起きなかった';

  it('振幅0の全20シードで義元の戦死から実権移行、松平の自立へつながる', () => {
    for (const worldSeed of SEEDS) {
      const run = runWithNaming(world as State, { worldSeed, amplitude: 0, registry: spec.registry });
      const transfers = run.chronicle.filter((i) => i.kind === 'authority_transferred');
      expect(transfers, `seed ${worldSeed}`).toHaveLength(1);
      const [transfer] = transfers;
      expect(transfer.roles).toEqual({
        faction: 'imagawa', predecessor: 'imagawa-yoshimoto', successor: 'imagawa-ujizane',
      });
      const death = run.chronicle.find((i) => i.kind === 'person_died' && i.roles.person === 'imagawa-yoshimoto')!;
      expect(transfer.causal_links).toContain(death.incident_id);
      const battle = run.chronicle.find((i) => i.kind === 'battle' && death.causal_links.includes(i.incident_id))!;
      expect(battle.roles.attacker_commander).toBe('imagawa-yoshimoto');
      const independence = run.chronicle.find((i) => i.kind === 'vassal_independence' && i.roles.faction === 'matsudaira')!;
      expect(independence.causal_links).toContain(transfer.incident_id);
      for (const series of Object.values(run.seriesStates)) expect(series.factions.imagawa.head).toBe('imagawa-ujizane');
      const targets = assignTargets(run, spec.traceTargets);
      expect(targets['evt-1560-okehazama'].exact).toBe(true);
      expect(targets['evt-1560-motoyasu-okazaki'].passed).toBe(true);
      expect(checkReferenceFacts(run.chronicle, spec.reference, (month) => run.timeline.getStateAtMonth(month))[fact]).toBe(true);
      expect(historyDeviations(run, spec.reference, spec.registry, spec.traceTargets).map((d) => d.title)).not.toContain(failure);
    }
  });

  it('役が異なる移行、または戦死への直接リンクがない移行は未達になる', () => {
    const run = runWithNaming(world as State, { registry: spec.registry });
    const replacement = (patch: Partial<(typeof run.chronicle)[number]>) => run.chronicle.map((i) =>
      i.kind === 'authority_transferred' ? { ...i, ...patch } : i);
    const transfer = run.chronicle.find((i) => i.kind === 'authority_transferred')!;
    for (const key of ['faction', 'predecessor', 'successor']) {
      expect(checkReferenceFacts(replacement({ roles: { ...transfer.roles, [key]: 'other' } }), spec.reference, (month) => run.timeline.getStateAtMonth(month))[fact]).toBe(false);
    }
    const chronicle = replacement({ causal_links: [] });
    expect(checkReferenceFacts(chronicle, spec.reference, (month) => run.timeline.getStateAtMonth(month))[fact]).toBe(false);
    expect(historyDeviations({ ...run, chronicle }, spec.reference, spec.registry, spec.traceTargets)
      .map((d) => d.title)).toContain(failure);
    expect(spec.factLabels[fact]).toBe(failure);
  });
});

describe('生前譲渡の参照評価（Issue #85）', () => {
  const spec = getWorld('national_1560')!;
  const fact = 'kitabatake_tomofusa_abdication_with_authority_in_1562';
  const { params } = spec.reference.reference_facts.find((entry) => entry.id === fact)!;

  it('先例入力を外すと振幅0では照合窓に譲渡しない', () => {
    const control = structuredClone(spec.world);
    delete control.lineage!.houses!['kitabatake-house'];
    const run = runWithNaming(control, { end: params.window[1], enableNaming: false });
    expect(run.chronicle.filter((i) => i.kind === 'abdication' && i.roles.faction === params.faction)).toEqual([]);
  });

  it('月末の有効な実権と照合し、同月の死亡や離反を除外する', () => {
    const run = runWithNaming(spec.world, { enableNaming: false });
    const [abdication] = matchingAbdications(run.chronicle, params, (month) => run.timeline.getStateAtMonth(month));
    expect(abdication).toBeDefined();
    const state = run.timeline.getStateAtMonth(abdication.month_index);
    for (const month of params.window) {
      expect(matchingAbdications([{ ...abdication, month_index: month }], params, () => state)).toHaveLength(1);
    }
    expect(matchingAbdications([{ ...abdication, month_index: params.window[1] + 1 }], params, () => state)).toEqual([]);
    expect(matchingAbdications([{ ...abdication, roles: { ...abdication.roles, predecessor: 'other' } }],
      params, () => state)).toEqual([]);
    for (const patch of [{ alive: false }, { faction: 'kuki' }, { role: 'retainer' }]) {
      const lost = structuredClone(state);
      Object.assign(lost.persons[params.predecessor], patch);
      expect(matchingAbdications([abdication], params, () => lost)).toEqual([]);
    }
    const replaced = structuredClone(state);
    replaced.factions[params.faction].head = params.predecessor;
    expect(matchingAbdications([abdication], params, () => replaced)).toEqual([]);
    expect(checkReferenceFacts(run.chronicle, spec.reference, (month) => run.timeline.getStateAtMonth(month))[fact]).toBe(true);
    expect(() => checkReferenceFacts(run.chronicle, spec.reference)).toThrow(/month-end timeline/);
  });
});
