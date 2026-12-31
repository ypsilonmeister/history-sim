/**
 * 世界線レコード（手入れ0の実行結果の Markdown）の組み立て。
 * 差分で世界の変化を読むため、1行1事実・定義順・区間圧縮にする。I/O とハッシュ計算は CLI 側。
 */
import { RULE_VERSION, type State } from '../incident/index.ts';
import { compareStr } from '../incident/pycompat.ts';
import type { PatternRegistry } from '../naming/index.ts';
import type { Deviation } from './digest.ts';
import { checkReferenceFacts, type Reference } from './referenceFacts.ts';
import type { IntegrationResult } from './runner.ts';
import { factionLabel, monthLabel, personLabel, regionLabel } from './text.ts';
import { assignTargets, type TraceTargets } from './trace.ts';

export interface WorldlineInput {
  worldId: string;
  worldLabel: string;
  /** 初期世界 */
  world: State;
  reference: Reference;
  registry: PatternRegistry;
  targets: TraceTargets;
  /** 参照事実が不成立のときの文（否定文） */
  factLabels: Record<string, string>;
  /** 詳細を載せる主シードの結果 */
  main: IntegrationResult;
  mainSeed: number;
  /** 日本語化済みのランク順 */
  deviations: Deviation[];
  /** 集計する全シードの結果（seedIds と同じ順） */
  seeds: IntegrationResult[];
  seedIds: number[];
}

export interface Span {
  from: number;
  to: number;
  value: string | null;
}

/** 月次の値の区間圧縮。undefined はその月に対象が無いことを表し、区間を作らない（null は値の一つ）。 */
export function spans(values: (string | null | undefined)[], first: number): Span[] {
  const out: Span[] = [];
  values.forEach((value, i) => {
    if (value === undefined) return;
    const month = first + i;
    const last = out.at(-1);
    if (last && last.value === value && last.to === month - 1) last.to = month;
    else out.push({ from: month, to: month, value });
  });
  return out;
}

const withId = (label: string, id: string) => (label === id ? id : `${label} (${id})`);
const row = (...cells: string[]) => `| ${cells.join(' | ')} |`;
const head = (...cells: string[]) => [row(...cells), `|${'---|'.repeat(cells.length)}`];
const passed = (ok: boolean) => (ok ? '成立' : '不成立');
const spanText = (items: Span[], label: (value: string | null) => string) =>
  items.map((s) => `${monthLabel(s.from)}〜${monthLabel(s.to)} ${label(s.value)}`).join(' → ');

export function worldlineRecord(input: WorldlineInput): string {
  const { world, reference, targets, main, seeds, seedIds } = input;
  const end = main.state;
  const total = seeds.length;
  const months = Array.from({ length: main.last - main.first + 1 }, (_, i) => main.first + i);

  const regionIds = Object.keys(world.regions);
  const initialFactions = Object.keys(world.factions);
  const factionIds = [...initialFactions,
    ...Object.keys(end.factions).filter((f) => !Object.hasOwn(world.factions, f)).sort(compareStr)];

  const region = (id: string) => withId(regionLabel(id), id);
  const faction = (id: string | null) => (id === null ? '空白' : withId(factionLabel(id, end), id));
  const person = (id: string | null) => (id === null ? '不在' : withId(personLabel(end, id), id));
  const extinctMonth = (id: string) => (end.factions[id].exists ? null : end.factions[id].extinct_month ?? null);

  const status = (id: string) => {
    const f = end.factions[id];
    const month = extinctMonth(id);
    const base = f.exists ? '存続' : month === null ? '断絶' : `断絶 ${monthLabel(month)}`;
    return f.status === 'active' ? base : `${base}（${f.status}）`;
  };
  const headHistory = (id: string) => {
    const extinct = extinctMonth(id);
    const items = spans(months.map((m) => (extinct !== null && m >= extinct
      ? undefined : main.seriesStates[m].factions[id]?.head)), main.first);
    const text = spanText(items, person);
    return extinct === null ? text : `${text}（${monthLabel(extinct)} 断絶）`;
  };

  const targetsByRun = new Map<IntegrationResult, ReturnType<typeof assignTargets>>();
  const factsByRun = new Map<IntegrationResult, Record<string, boolean>>();
  const getTargets = (run: IntegrationResult) => {
    let hit = targetsByRun.get(run);
    if (!hit) { hit = assignTargets(run, targets); targetsByRun.set(run, hit); }
    return hit;
  };
  const factsOf = (run: IntegrationResult) => {
    let hit = factsByRun.get(run);
    if (!hit) {
      hit = checkReferenceFacts(run.chronicle, reference, (month) => run.timeline.getStateAtMonth(month));
      factsByRun.set(run, hit);
    }
    return hit;
  };
  const assigned = getTargets(main);
  const scored = targets.targets.filter((t) => Object.hasOwn(assigned, t.event_id))
    .sort((a, b) => a.order - b.order || compareStr(a.event_id, b.event_id));
  const byId = new Map(main.chronicle.map((i) => [i.incident_id, i]));
  const facts = factsOf(main);

  const seedTargets = seeds.map(getTargets);
  const seedFacts = seeds.map(factsOf);
  const distribution = (rid: string) => {
    const counts = new Map<string | null, number>();
    for (const run of seeds) {
      const controller = run.seriesStates[run.last].regions[rid].controller;
      counts.set(controller, (counts.get(controller) ?? 0) + 1);
    }
    return [...counts].sort(([a, x], [b, y]) => y - x || compareStr(a ?? '', b ?? ''))
      .map(([id, n]) => {
        // 独立勢力の名前は、その勢力ができたシードの状態から引く
        const run = seeds.find((r) => r.seriesStates[r.last].regions[rid].controller === id)!;
        return `${id === null ? '空白' : withId(factionLabel(id, run.state), id)} ${n}/${total}`;
      }).join(', ');
  };

  const seedRange = `${seedIds[0]}..${seedIds.at(-1)}`;
  const lines = [
    `# 世界線レコード: ${input.worldLabel}手入れ0`,
    '',
    '<!-- 生成: npm run worldline（ui/）。手で編集しない。生成日時と対象コミットは `git log -- docs/worldline/` で引く。 -->',
    '',
    '## 実行条件',
    '',
    `- 世界: ${input.worldId} / 振幅: 0 / 介入: なし / 主シード: ${input.mainSeed} / 集計シード: ${seedRange}`,
    `- 期間: ${monthLabel(main.first)}〜${monthLabel(main.last)}`,
    `- RULE_VERSION: ${RULE_VERSION}`,
    `- registry_version: ${input.registry.registry_version}`,
    '',
    `## 期末の要約（シード${input.mainSeed}）`,
    '',
    ...head('地域', '初期支配', '期末支配'),
    ...regionIds.map((r) => row(region(r), faction(world.regions[r].controller), faction(end.regions[r].controller))),
    '',
    ...head('勢力', '期末当主', '状態'),
    ...factionIds.map((f) => row(faction(f), person(end.factions[f].head), status(f))),
    '',
    `## 支配の推移（シード${input.mainSeed}、区間）`,
    '',
    ...regionIds.map((r) =>
      `- ${region(r)}: ${spanText(spans(months.map((m) => main.seriesStates[m].regions[r].controller), main.first), faction)}`),
    '',
    `## 当主の推移（シード${input.mainSeed}、区間）`,
    '',
    ...factionIds.map((f) => `- ${faction(f)}: ${headHistory(f)}`),
    '',
    `## トレース目標（シード${input.mainSeed}）`,
    '',
    ...head('目標', '段', '成否', '一致した出来事の月'),
    ...scored.map((t) => {
      const a = assigned[t.event_id];
      const when = [...new Set(a.incident_ids.map((id) => byId.get(id)!.month_index))].sort((x, y) => x - y);
      return row(t.event_id, a.tier, passed(a.passed), when.map(monthLabel).join('、'));
    }),
    '',
    `## 参照事実（シード${input.mainSeed}）`,
    '',
    ...head('事実', '成否', 'ずれ'),
    ...reference.reference_facts.map(({ id }) =>
      row(id, passed(facts[id]), facts[id] ? '' : input.factLabels[id] ?? '')),
    '',
    `## 終了時ダイジェスト（シード${input.mainSeed}: 史実から最もずれた点）`,
    '',
    ...input.deviations.map((d) => `- ${d.title} — ${d.detail}`),
    '',
    `## 全シード集計（${seedRange}）`,
    '',
    ...head('地域', '期末支配の分布'),
    ...regionIds.map((r) => row(region(r), distribution(r))),
    '',
    ...head('目標', '成立'),
    ...scored.map((t) => row(t.event_id, `${seedTargets.filter((a) => a[t.event_id].passed).length}/${total}`)),
    '',
    ...head('事実', '成立'),
    ...reference.reference_facts.map(({ id }) => row(id, `${seedFacts.filter((f) => f[id]).length}/${total}`)),
  ];
  return `${lines.map((line) => line.trimEnd()).join('\n')}\n`;
}
