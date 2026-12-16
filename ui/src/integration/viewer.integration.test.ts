/**
 * ビューアが画面に出す「世界の結果」（L4 統合・node）。
 * 旧ブラウザ版の統合テスト（<App /> で実データを全期間再生して表示を照合）が見ていた文字列を、
 * UI と同じ関数（cutInsFor・interventionEffect・incidentTitle・factionLabel など）で作ってブラウザなしで照合する。
 * 表示の部品（描画・操作）は L3（*.browser.test.tsx）が fixture の世界で見る。
 * describe / it の名前は旧ブラウザ版のものを引き継ぐ（名前の集合の包含を確かめるため）。
 */
import { describe, expect, it } from 'vitest';
import { cutInsFor, namingOfIncident } from '../adapter/incidentView.ts';
import { getWorld, initialWorldId } from '../data/worlds.ts';
import type { Intervention } from '../engine/incident/index.ts';
import { historyDeviations, interventionEffect } from '../engine/integration/digest.ts';
import { diffChronicles, highlightIncidents, isMajorKind } from '../engine/integration/compare.ts';
import { toIndex } from '../engine/integration/runner.ts';
import {
  factionFullLabel, factionLabel, factionStatusLabel, formatDiff, incidentTitle, regionLabel,
} from '../engine/integration/text.ts';
import { localizeDeviation } from '../data/worlds.ts';
import { runWithNaming } from './realRuns.ts';

const OKE = getWorld('okehazama_world')!;
const NAT = getWorld('national_1560')!;
const FIRST = toIndex(OKE.world.period.start);
const stat = (person_id: string, name: string, value: number, month_index = FIRST): Intervention =>
  ({ month_index, kind: 'set_stat', person_id, stat: name, value });
const INDEPENDENCE = [
  stat('oda-nobunaga', 'leadership', 30), stat('imagawa-ujizane', 'loyalty', 0), stat('imagawa-ujizane', 'ambition', 100),
];
const run = (def = OKE, interventions: Intervention[] = [], end?: number) =>
  runWithNaming(def.world, { worldSeed: 0, amplitude: 0, interventions, registry: def.registry, ...(end ? { end } : {}) });
const titles = (r: ReturnType<typeof run>, month?: number) =>
  r.chronicle.filter((i) => month === undefined || i.month_index === month).map((i) => incidentTitle(i, r.state));
/** 年代記（IncidentChronicle）が 1 件ずつ出す文字列。タイトル・命名・差異・「の一部」・無名の大事件の札。 */
const chronicleLines = (r: ReturnType<typeof run>, month?: number) => r.chronicle
  .filter((i) => month === undefined || i.month_index === month)
  .flatMap((i) => {
    const { matches, partOf } = namingOfIncident(r, i);
    const named = !!r.namingReport?.incident_annotations[i.incident_id];
    return [
      incidentTitle(i, r.state),
      ...(isMajorKind(i.kind) && !named ? ['無名の大事件'] : []),
      ...matches.flatMap((m) => [m.display_name ?? '', ...m.diffs.map((d) => formatDiff(d.expected, d.observed, r.state))]),
      ...partOf.map((m) => `${m.display_name} の一部`),
    ];
  });
const cards = (r: ReturnType<typeof run>) =>
  Array.from({ length: r.last - r.first + 1 }, (_, i) => cutInsFor(r, r.first + i)).flat();

describe('戦略画面シェル', () => {
  it('完全一致がカットインと年代記の両方に出る', () => {
    const r = run();
    const [first] = cutInsFor(r, FIRST);
    expect(first).toMatchObject({ type: 'exact', title: '桶狭間の戦い' });
    expect(r.namingReport!.matches.some((m) => m.display_name === '桶狭間の戦い' && m.status === 'exact')).toBe(true);
  });

  it('「飛ばす」1回で閉じるカットインは1枚だけ', () => {
    const r = run(OKE, [{ month_index: FIRST, kind: 'kill_person', person_id: 'imagawa-ujizane' }]);
    const first = cutInsFor(r, FIRST);
    expect(first.map((c) => c.type)).toStrictEqual(['exact', 'unnamed']);
    expect(first[0]).toMatchObject({ title: '桶狭間の戦い' });
  });

  it('無名の大事件がカットインと年代記の両方に出る。スライダーでは出ない', () => {
    // 統率30では静かな世界になるので、統率0（最初の合戦が今川の勝ち）で無名の大事件が出る
    const r = run(OKE, [stat('oda-nobunaga', 'leadership', 0)]);
    expect(cards(r).some((c) => c.type === 'unnamed')).toBe(true);
  });
});

describe('発生型ビューア', () => {
  it('最後まで実行すると命名つき年代記とダイジェストが出る', () => {
    const r = run();
    const t = chronicleLines(r);
    expect(t).toContain('桶狭間の戦い');
    expect(t).toContain('桶狭間の戦い の一部');
    expect(t).toContain('松平元康の岡崎自立');
    expect(t).toContain('無名の大事件');
    expect(cards(r).some((c) => c.type === 'unnamed')).toBe(true);
    expect(cards(r).some((c) => c.type === 'partial')).toBe(true);
    // 無介入のずれは、目標に無い合戦だけが並ぶ
    const dev = historyDeviations(r, OKE.reference, OKE.registry, OKE.traceTargets).slice(0, 5)
      .map((d) => localizeDeviation(d, OKE.factLabels));
    expect(dev.length).toBeGreaterThan(0);
    expect(dev.every((d) => d.title.startsWith('史実にない大事件'))).toBe(true);
  });

  it('手入れが即座に返り、因果が強調され、標本を保存して比較できる', () => {
    const base = run();
    const r = run(OKE, [stat('oda-nobunaga', 'leadership', 0)]);
    const effect = interventionEffect(base, r, OKE.registry);
    const finals = effect.final.regions.map((id) =>
      `最終支配: ${regionLabel(id)} ${factionLabel(base.state.regions[id].controller, base.state)} → ${factionLabel(r.state.regions[id].controller, r.state)}`);
    expect(finals).toContain('最終支配: 尾張 織田 → 斎藤');
    const marks = highlightIncidents(r.chronicle, diffChronicles(base, r));
    expect(r.chronicle.some((i) => i.kind === 'control_changed' && marks.has(i.incident_id))).toBe(true);
    const lines = chronicleLines(r);
    expect(lines).toContain('結果: 期待=今川義元の戦死 / 実測=生存');
    expect(lines).toContain('無名の大事件');
  });

  it('独立勢力が生まれても地図・年代記・結末が人物名で表示される', () => {
    const r = run(OKE, INDEPENDENCE);
    const id = 'fac_ind_imagawa-ujizane';
    // 1560-07（18727）の地図は「駿河（今川氏真方）」
    const mid = run(OKE, INDEPENDENCE, 18727);
    expect(`${regionLabel('suruga')}（${factionLabel(mid.state.regions.suruga.controller, mid.state)}）`).toBe('駿河（今川氏真方）');
    expect(`${factionFullLabel(id, r.state)}: ${factionStatusLabel(r.state, id)}`).toBe('今川氏真方: 存続');
    const t = chronicleLines(r);
    expect(t).toContain('今川氏真の独立（今川から・駿河）');
    expect(t.some((x) => x.includes('調略見送り'))).toBe(true);
    expect(t.join('\n')).not.toMatch(/fac_ind_|\[object|undefined/);
  });

  it('出陣と同じ月に占領へ移った作戦は、占領中の矢印1本だけになる', () => {
    const r = run(OKE, [stat('oda-nobunaga', 'leadership', 0)], 18727);
    const saito = Object.values(r.state.campaigns).filter((c) => c.attacker === 'saito');
    expect(saito.map((c) => c.phase)).toContain('occupying');
    expect(r.chronicle.some((i) => i.month_index === 18727 && i.kind === 'invasion_launched'
      && r.state.campaigns[i.campaign_id!]?.attacker === 'saito')).toBe(true);
  });

  it('進行中の作戦を矢印で描く', () => {
    const r = run(OKE, [], FIRST);
    const moved = r.chronicle.filter((i) => i.month_index === FIRST && (i.kind === 'retreat' || i.kind === 'invasion_launched'));
    expect(moved.map((i) => i.kind).sort()).toStrictEqual(['invasion_launched', 'retreat']);
    const attackers = moved.map((i) => r.state.campaigns[i.campaign_id!].attacker);
    expect(attackers).toStrictEqual(['imagawa', 'imagawa']);
  });
});

describe('全国版の表示', () => {
  it('既定の世界は全国版で、武田・上杉・北条のうち上杉に仮勢力の表記が付く', () => {
    expect(initialWorldId('')).toBe('national_1560');
    expect(factionLabel('uesugi', NAT.world)).toBe('越後長尾（仮）');
    expect(factionLabel('hojo', NAT.world)).toBe('北条');
    expect(factionLabel('takeda', NAT.world)).toBe('武田');
  });

  it('第四次川中島: 1561-08 に上杉が出陣・合戦・撤退まで済ませ、1561-09 の撤収予定は見送られる', () => {
    const r = run(NAT);
    const t = (m: number) => chronicleLines(r, m);
    expect(t(18740)).toContain('第四次川中島の戦い');
    expect(t(18740)).toContain('上杉（仮）の撤退（北信濃）');
    const inv = r.chronicle.filter((i) => i.month_index === 18740 && i.kind === 'invasion_launched');
    expect(inv.some((i) => {
      const c = r.timeline.getStateAtMonth(18740).campaigns[i.campaign_id!];
      return (c?.attacker ?? i.roles.attacker) === 'uesugi' && (c?.origin ?? i.roles.origin) === 'echigo';
    })).toBe(true);
    expect(t(18741)).toContain('上杉（仮）の撤収見送り（北信濃）');
    const end741 = r.timeline.getStateAtMonth(18741);
    expect(Object.values(end741.campaigns).some((c) => c.attacker === 'uesugi' && c.target === 'shinano_north'
      && ['marching', 'occupying', 'retreating'].includes(c.phase))).toBe(false);
  });

  it('「再生」で 1560-05 から自動で進み、第四次川中島のカットインをはさんで 1573-12 に結末が出る（英語 ID が出ない）', () => {
    const r = run(NAT);
    expect(r.first).toBe(18725);
    expect(r.last).toBe(toIndex(NAT.world.period.end as [number, number]));
    const card = cutInsFor(r, 18740);
    expect(card.map((c) => ('title' in c ? c.title : '') + ('events' in c ? JSON.stringify(c.events) : '')).join('\n')).toContain('川中島');
    const shown = [...titles(r), ...Object.keys(r.state.factions).map((f) => factionFullLabel(f, r.state))].join('\n');
    expect(shown).not.toMatch(/uesugi_|hojo|takeda_|fac_ind_|\[object|undefined/);
  });
});
