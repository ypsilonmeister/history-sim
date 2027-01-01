/**
 * 全国版の芯（振幅0、高速層）。Issue #162 の裁定（2026-12-16）で統合層から移した。
 *
 * 振幅0は乱数を引かないので、結果がシードに依らない。最初の検査でそれを確かめ、以降は1 run で見る。
 * 振幅を振った分布は統合層（national.integration.test.ts）、1577-12 までの通期の記録は世界線レコードが担う。
 */
import { readFileSync } from 'node:fs';
import spine from '@data/national/spine.json';
import { observe } from '../spine/observe';
import { score } from '../spine/score';
import { describe, expect, it } from 'vitest';
import referenceData from '@data/national/reference.json';
import worldData from '@data/national/world_1560.json';
import { monthIndex, RULE_VERSION, type State } from '../engine/incident/index';
import { effectiveAuthority, isCollapsed } from '../engine/incident/state';
import { getWorld } from '../data/worlds';
import { historyDeviations } from '../engine/integration/digest';
import { checkReferenceFacts, matchingAbdications } from '../engine/integration/referenceFacts';
import { assignTargets } from '../engine/integration/trace';
import { runWithNaming } from '../integration/realRuns';

const world = worldData as State;
const spec = getWorld('national_1560')!;
const ZERO = { amplitude: 0, enableNaming: false, captureStateHashes: false } as const;
/** 振幅0の1 run（命名なし・通期）。 */
const run = runWithNaming(world, { worldSeed: 0, ...ZERO });
/** 命名つきの1 run。背骨の採点は全月を読むので、6か月ごとの写しからの再走行を避ける。 */
const named = runWithNaming(world, { worldSeed: 0, amplitude: 0, registry: spec.registry, captureStateHashes: false, captureEveryMonth: true });

/**
 * 第四次川中島は成立しない（2026-12-30 のオーナー裁定、Issue #291）。理由のない攻めの減点で武田の 1560-06 の
 * 西上野攻めが消え、上杉の信濃攻めが窓（1561-08〜10）より早い 1561-07 に出る。ほかの目標と事実は落とさない。
 */
const KAWANAKAJIMA = { target: 'evt-1561-kawanakajima4', fact: 'uesugi_attacked_takeda_at_kawanakajima' };

/** 受け入れた期間の終わり（Issue #46）。延長分は観測値（#101）。 */
const ACCEPTED_END = monthIndex(1562, 12);
const WEST = ['mikawa', 'owari', 'mino'];
const AWAY = [...WEST, 'suruga'];

describe('振幅0の前提', () => {
  it('振幅0の結果はシードに依らない（1 run に集約する前提）', () => {
    const other = runWithNaming(world, { worldSeed: 1, ...ZERO });
    expect(other.chronicle).toEqual(run.chronicle);
    expect(other.state).toEqual(run.state);
  }, 30_000);

  it('不変条件違反で中断しない', () => {
    expect(run.abortedOnInvariantViolation).toBeFalsy();
    expect(run.invariantViolations).toEqual([]);
  });
});

describe('全国版のトレース目標と参照事実（振幅0）', () => {
  it('採点対象の目標が川中島を除いてすべて成立し、exact の目標は exact で成立する', () => {
    const targets = assignTargets(named, spec.traceTargets);
    expect(Object.keys(targets)).toHaveLength(10);
    expect(Object.keys(targets).filter((id) => !targets[id].passed)).toEqual([KAWANAKAJIMA.target]);
    for (const [id, t] of Object.entries(targets)) {
      if (id === KAWANAKAJIMA.target) continue;
      if (t.tier === 'exact') expect(t.exact, id).toBe(true);
    }
  });

  it('参照事実が川中島を除いてすべて成立する', () => {
    const facts = checkReferenceFacts(named.chronicle, spec.reference, (month) => named.timeline.getStateAtMonth(month));
    expect(Object.keys(facts).filter((id) => facts[id] !== true)).toEqual([KAWANAKAJIMA.fact]);
  });
});

describe('全国版の通期（振幅0）', () => {
  it('北畠・九鬼の中核と北畠の当主が通期で存続し、1562年の生前継承が成立する', () => {
    const target = referenceData.reference_facts.find((fact) =>
      fact.id === 'kitabatake_tomofusa_abdication_with_authority_in_1562')!;
    for (const [month, state] of Object.entries(run.seriesStates)) {
      expect(state.regions.ise_south.controller, `month ${month}`).toBe('kitabatake');
      expect(state.regions.shima_tashiro.controller, `month ${month}`).toBe('kuki');
      expect(state.factions.kitabatake?.head, `month ${month}`).toBeTruthy();
    }
    const [transfer] = matchingAbdications(run.chronicle, target.params, (month) => run.timeline.getStateAtMonth(month));
    expect(transfer, '北畠の生前継承').toBeDefined();
  });

  it('1560年5月・6月・7月の浅井当主は久政', () => {
    for (const month of [5, 6, 7]) {
      expect(run.seriesStates[monthIndex(1560, month)].factions.azai.head, `month ${month}`).toBe('azai-hisamasa');
    }
  });

  it('信長は1567年末まで、今川家と氏真は1564年末まで存続する（§11-24）', () => {
    const end = monthIndex(1567, 12);
    const imagawaDeadline = monthIndex(1564, 12);
    const death = (person: string) => run.chronicle.find((i) => i.kind === 'person_died' && i.roles.person === person);
    const extinction = run.chronicle.find((i) => i.kind === 'faction_extinct' && i.roles.faction === 'imagawa');
    expect(death('oda-nobunaga')?.month_index ?? Infinity, '信長の死亡月').toBeGreaterThan(end);
    expect(death('imagawa-ujizane')?.month_index ?? Infinity, '氏真の死亡月').toBeGreaterThan(imagawaDeadline);
    expect(extinction?.month_index ?? Infinity, '今川家の断絶月').toBeGreaterThan(imagawaDeadline);
  });

  it('期末に崩壊勢力を含む同盟が0件（Issue #124）', () => {
    const bad = run.state.relations.filter((rel) => rel.kind === 'alliance'
      && rel.between.some((fid) => isCollapsed(run.state, fid)));
    expect(bad).toEqual([]);
  });

  // 上杉は仮勢力の予定ではなく、一般規則で北上野を取り、川中島へ出る（Issue #87、§11-59）。
  // 史実の窓は8〜10月。1か月早い7月の出陣は 2026-12-30 の裁定で認めた（KAWANAKAJIMA の注記）
  it('北上野は1560年9月に上杉領になり、上杉は1561年7〜10月に北信濃で武田と戦う', () => {
    expect(run.chronicle.flatMap((i) => i.outcome.scheduled ?? [])).toEqual([]);
    expect(run.chronicle.filter((i) => i.kind === 'control_changed' && i.region_id === 'kozuke_north'
      && i.roles.attacker === 'uesugi').map((i) => i.month_index)).toEqual([monthIndex(1560, 9)]);
    // 導出要請は内応だけに足すので、史実にない北上野への直接の出兵は起きない
    expect(run.chronicle.filter((i) => i.kind === 'invasion_launched' && i.region_id === 'kozuke_north'
      && i.roles.attacker === 'uesugi' && i.month_index <= monthIndex(1560, 12))).toEqual([]);
    expect(run.chronicle.some((i) => i.kind === 'battle' && i.region_id === 'shinano_north'
      && i.roles.attacker === 'uesugi' && i.roles.defender === 'takeda'
      && i.month_index >= monthIndex(1561, 7) && i.month_index <= monthIndex(1561, 10))).toBe(true);
  });

  it('斎藤・武田の生前譲渡は0件（Issue #85）', () => {
    expect(run.chronicle.filter((i) => i.kind === 'abdication'
      && (i.roles.faction === 'saito' || i.roles.faction === 'takeda'))).toEqual([]);
  });

  it('浅井・朝倉・若狭武田に生前譲渡がなく、六角の実権者が有効な間は蓄積しない', () => {
    expect(run.chronicle.filter((i) => i.kind === 'abdication'
      && ['azai', 'asakura', 'wakasa-takeda', 'rokkaku'].some((id) => i.roles.faction === id))).toEqual([]);
    const checkpoints = new Map([...run.timeline.keyframes].map(([month, frame]) => [month, frame.state]));
    for (const i of run.chronicle) {
      if (i.kind === 'authority_transferred' && i.roles.faction === 'rokkaku') {
        checkpoints.set(i.month_index, run.timeline.getStateAtMonth(i.month_index));
      }
    }
    for (const [month, state] of checkpoints) {
      const faction = state.factions.rokkaku;
      if (effectiveAuthority(state, 'rokkaku')) {
        expect(faction.abdication_progress, `month ${month}`).toBeFalsy();
      } else if (faction.abdication_progress) {
        expect(faction.abdication_progress.load, `month ${month}`)
          .toBeLessThanOrEqual(Math.floor(faction.abdication_progress.limit * 3 / 4));
      }
    }
  });

  it('1560年中に浅井の外圧交替が起きない（Issue #103）', () => {
    expect(run.chronicle.filter((i) => i.kind === 'abdication'
      && i.roles.faction === 'azai' && i.outcome.trigger === 'retainer_pressure'
      && i.month_index >= monthIndex(1560, 5) && i.month_index <= monthIndex(1560, 12))).toEqual([]);
  });

  // 上野は3地域に分けた（Issue #159、2026-12-16 裁定）。上杉が取るのは北上野だけ
  it('西上野・東上野と北信濃は1562年12月まで上杉領にならない', () => {
    expect(run.chronicle.filter((i) => i.month_index <= ACCEPTED_END).flatMap((i) => i.state_diffs)
      .filter((d) => /^regions\.(kozuke_west|kozuke_east|shinano_north)\.controller$/.test(d.path) && d.after === 'uesugi')).toEqual([]);
  });

  it('斎藤義龍が1560年8月に戦死しない（Issue #61）', () => {
    const battleIds = new Set(run.chronicle.filter((i) => i.kind === 'battle').map((i) => i.incident_id));
    const deaths = run.chronicle.filter((i) =>
      i.kind === 'person_died' && i.roles.person === 'saito-yoshitatsu' && i.month_index === monthIndex(1560, 8)
      && (i.outcome.reason === 'battle' || i.outcome.reason === 'wipeout'
        || i.causal_links.some((id) => battleIds.has(id))));
    expect(deaths).toEqual([]);
  });
});

describe('武田の西進（Issue #46、〜1562年12月、振幅0）', () => {
  const westward = (r: typeof run) => ({
    moves: r.chronicle.filter((i) => i.month_index <= ACCEPTED_END && AWAY.includes(i.region_id!)
      && ((i.kind === 'invasion_launched' && i.roles.attacker === 'takeda')
        || (i.kind === 'infiltration_started' && i.roles.actor === 'takeda'))),
    taken: WEST.filter((r2) => Object.entries(r.seriesStates).some(([month, s]) =>
      Number(month) <= ACCEPTED_END && s.regions[r2].controller === 'takeda')),
  });

  it('西と南へ軍も浸透も出さず、西の支配を一度も持たない', () => {
    expect(westward(run)).toEqual({ moves: [], taken: [] });
  });

  it('対照: 上杉が動けないと、武田は西の地域を取る（牽制は上杉の存在に依る）', () => {
    // 抑えの無い世界での到達範囲は観察量。https://github.com/ypsilonmeister/history-sim/issues/67#issuecomment-7553643672
    // 期末の保持ではなく、期間中に一度でも取ったかを見る（2026-12-25 のオーナー裁定、PR #298、§11-106）
    const control = structuredClone(worldData) as any;
    control.factions.uesugi.status = 'collapsed';
    const result = runWithNaming(control as State, { worldSeed: 0, ...ZERO, end: ACCEPTED_END });
    expect(westward(result).taken.length).toBeGreaterThan(0);
  });
});

describe('今川の実権移行の照合（Issue #74）', () => {
  const fact = 'ujizane_received_imagawa_authority';
  const failure = '義元の戦死に続く今川氏真への実権移行が起きなかった';

  it('義元の戦死から実権移行、松平の自立へつながる', () => {
    // e4-0.27（§11-62）以降は北条（1567-06）・六角（1573-06）でも実権移行が起きるため、今川分だけを見る
    const transfers = named.chronicle.filter((i) => i.kind === 'authority_transferred' && i.roles.faction === 'imagawa');
    expect(transfers).toHaveLength(1);
    const [transfer] = transfers;
    expect(transfer.roles).toEqual({
      faction: 'imagawa', predecessor: 'imagawa-yoshimoto', successor: 'imagawa-ujizane',
    });
    const death = named.chronicle.find((i) => i.kind === 'person_died' && i.roles.person === 'imagawa-yoshimoto')!;
    expect(transfer.causal_links).toContain(death.incident_id);
    const battle = named.chronicle.find((i) => i.kind === 'battle' && death.causal_links.includes(i.incident_id))!;
    expect(battle.roles.attacker_commander).toBe('imagawa-yoshimoto');
    const independence = named.chronicle.find((i) => i.kind === 'vassal_independence' && i.roles.faction === 'matsudaira')!;
    expect(independence.causal_links).toContain(transfer.incident_id);
    // e4-0.42 で無領勢力の離散（LANDLESS_DISPERSAL_MONTHS=12）が既定化したため、今川家の離散前の全月で当主が氏真であることを確かめる
    const dispersed = named.chronicle.find((i) => i.kind === 'faction_dispersed' && i.roles.faction === 'imagawa');
    for (const [month, series] of Object.entries(named.seriesStates)) {
      if (!dispersed || Number(month) < dispersed.month_index) expect(series.factions.imagawa.head, `month ${month}`).toBe('imagawa-ujizane');
    }
    const targets = assignTargets(named, spec.traceTargets);
    expect(targets['evt-1560-okehazama'].exact).toBe(true);
    expect(targets['evt-1560-motoyasu-okazaki'].passed).toBe(true);
    expect(checkReferenceFacts(named.chronicle, spec.reference, (month) => named.timeline.getStateAtMonth(month))[fact]).toBe(true);
    expect(historyDeviations(named, spec.reference, spec.registry, spec.traceTargets).map((d) => d.title)).not.toContain(failure);
  });

  it('役が異なる移行、または戦死への直接リンクがない移行は未達になる', () => {
    const replacement = (patch: Partial<(typeof named.chronicle)[number]>) => named.chronicle.map((i) =>
      i.kind === 'authority_transferred' ? { ...i, ...patch } : i);
    const transfer = named.chronicle.find((i) => i.kind === 'authority_transferred')!;
    const at = (month: number) => named.timeline.getStateAtMonth(month);
    for (const key of ['faction', 'predecessor', 'successor']) {
      expect(checkReferenceFacts(replacement({ roles: { ...transfer.roles, [key]: 'other' } }), spec.reference, at)[fact]).toBe(false);
    }
    const chronicle = replacement({ causal_links: [] });
    expect(checkReferenceFacts(chronicle, spec.reference, at)[fact]).toBe(false);
    expect(historyDeviations({ ...named, chronicle }, spec.reference, spec.registry, spec.traceTargets)
      .map((d) => d.title)).toContain(failure);
    expect(spec.factLabels[fact]).toBe(failure);
  });
});

describe('生前譲渡の参照評価（Issue #85）', () => {
  const fact = 'kitabatake_tomofusa_abdication_with_authority_in_1562';
  const { params } = spec.reference.reference_facts.find((entry) => entry.id === fact)!;

  it('先例入力を外すと照合窓に譲渡しない', () => {
    const control = structuredClone(spec.world);
    delete control.lineage!.houses!['kitabatake-house'];
    const result = runWithNaming(control, { worldSeed: 0, ...ZERO, end: params.window[1] });
    expect(result.chronicle.filter((i) => i.kind === 'abdication' && i.roles.faction === params.faction)).toEqual([]);
  });

  it('月末の有効な実権と照合し、同月の死亡や離反を除外する', () => {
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

// #461 既存の命名つき走行を再利用する。合格基準は各テストと Issue の裁定で管理する。
it('README の全国版の一覧が盤面・採点期間・既定の走行結果と一致する', () => {
  const text = readFileSync(new URL('../../../README.md', import.meta.url), 'utf8');
  const targets = assignTargets(named, spec.traceTargets);
  const facts = checkReferenceFacts(named.chronicle, spec.reference, m => named.timeline.getStateAtMonth(m));
  const { rows, summary } = score(observe(named, targets, facts, spec.traceTargets));
  const required = rows.filter(row => row.required);
  // #32 方面軍の編成を早めると、同じ合格数でも必須の出雲を失う。総数とは別に守る。
  expect(required).toContainEqual(expect.objectContaining({ id: 'spine-39', status: '合格（発生）' }));
  const missing = required.filter(row => row.status !== '合格（発生）');
  const { regions, factions, persons, period } = worldData;
  const date = ([y, m]: number[]) => y + '-' + String(m).padStart(2, '0');
  const count = (table: object) => Object.keys(table).length;
  expect(text).toContain(`| 実行期間 | ${date(period.start)}〜${date(period.end)} |`);
  expect(text).toContain(`| 盤面の登録数 | ${count(regions)}地域・${count(factions)}勢力・${count(persons)}人 |`);
  expect(text).toContain(`| ルール版 | ${RULE_VERSION} |`);
  expect(text).toContain(`| 背骨の採点終端 | ${spine.meta.period_end} |`);
  expect(text).toContain(`| 背骨の発生による合格 | ${summary.passed}/${rows.length}（必須 ${summary.required}/${required.length}） |`);
  const line = text.split('\n').find(l => l.startsWith('| 必須の未合格 |'));
  expect(line?.match(/\b\d+\b/g) ?? []).toEqual(missing.map(row => row.id.slice(6)));
}, 30_000);
