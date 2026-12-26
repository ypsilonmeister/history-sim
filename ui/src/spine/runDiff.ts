/** `npm run diff` の比較と Markdown 化。走行と git は scripts/diff-runs.ts が持つ。 */
import { isDeepStrictEqual } from 'node:util';
import type { MonthState, Snapshot, SnapshotEvent, SpineRow } from '../../scripts/diff-snapshot.ts';
import { diffChronicles } from '../engine/integration/compare.ts';
import { KIND_LABELS, monthLabel } from '../engine/integration/text.ts';
import type { Incident } from '../engine/incident/index.ts';

export interface DiffInput {
  world: string;
  limit: number;
  beforeLabel: string;
  afterLabel: string;
  before: Snapshot;
  after: Snapshot;
  spread?: { amplitude: number; sides: [Snapshot, Snapshot] };
}

type Labels = Record<string, string>;
const label = (labels: Labels, id: unknown): string => {
  if (id === null || id === undefined) return 'なし';
  if (Array.isArray(id)) return id.map((x) => label(labels, x)).join('・');
  return labels[String(id)] ?? String(id);
};

const table = (headers: string[], rows: (string | number)[][]) =>
  [`| ${headers.join(' | ')} |`, `|${'---|'.repeat(headers.length)}`, ...rows.map((r) => `| ${r.join(' | ')} |`)];

const capped = (lines: string[], limit: number) =>
  lines.length > limit ? [...lines.slice(0, limit), `- ほか ${lines.length - limit} 件（--limit で増やせます）`] : lines;

const kindLabel = (kind: string) => KIND_LABELS[kind] ?? kind;

const describe = (labels: Labels, e: SnapshotEvent) => {
  const roles = Object.entries(e.roles).map(([k, v]) => `${k}=${label(labels, v)}`).join(', ');
  return `${kindLabel(e.kind)}${e.region_id ? ` @${label(labels, e.region_id)}` : ''}${roles ? `（${roles}）` : ''}`;
};

/** 値が違う欄だけを「欄: 前 → 後」にする。 */
function changedFields(a: Record<string, unknown>, b: Record<string, unknown>): string {
  const keys = [...new Set([...Object.keys(a), ...Object.keys(b)])]
    .filter((k) => k !== 'incident_id' && k !== 'causal_links' && !isDeepStrictEqual(a[k], b[k]));
  const text = (v: unknown) => (v === undefined ? '欠' : JSON.stringify(v));
  return keys.map((k) => `${k}: ${text(a[k])} → ${text(b[k])}`).join('、');
}

interface Change { month: number; line: string; detail?: string }

export function eventChanges(before: Snapshot, after: Snapshot, labels: Labels): Change[] {
  const run = (s: Snapshot) => ({ chronicle: s.events as unknown as Incident[], namingReport: null });
  const diff = diffChronicles(run(before), run(after));
  return [
    ...diff.removed.map((e) => ({ month: e.month_index, line: `- ${monthLabel(e.month_index)} 消えた: ${describe(labels, e)}`,
      detail: JSON.stringify(e.outcome) })),
    ...diff.added.map((e) => ({ month: e.month_index, line: `- ${monthLabel(e.month_index)} 増えた: ${describe(labels, e)}`,
      detail: JSON.stringify(e.outcome) })),
    ...diff.changed.map((c) => ({
      month: c.after.month_index,
      line: `- ${monthLabel(c.after.month_index)} 結果が違う: ${describe(labels, c.after)} — ${changedFields(c.before.outcome, c.after.outcome)}`,
    })),
  ].sort((a, b) => a.month - b.month);
}

const KINDS = [['regions', '支配'], ['heads', '当主'], ['alive', '生死']] as const;

function stateLines(a: MonthState | undefined, b: MonthState | undefined, labels: Labels): string[] {
  return KINDS.flatMap(([kind, title]) => {
    const x: Record<string, unknown> = a?.[kind] ?? {};
    const y: Record<string, unknown> = b?.[kind] ?? {};
    const show = (v: unknown) => (typeof v === 'boolean' ? (v ? '生存' : '死亡') : v === undefined ? '欠' : label(labels, v));
    return [...new Set([...Object.keys(x), ...Object.keys(y)])].sort()
      .filter((id) => x[id] !== y[id])
      .map((id) => `- ${title} ${label(labels, id)}: ${show(x[id])} → ${show(y[id])}`);
  });
}

const monthAt = (s: Snapshot, month: number): MonthState | undefined => s.months[month - s.first];

/** 月末の支配・当主・生死が最初に食い違う月。 */
export function firstStateDivergence(before: Snapshot, after: Snapshot): number | null {
  const first = Math.min(before.first, after.first);
  const last = Math.max(before.first + before.months.length, after.first + after.months.length) - 1;
  for (let m = first; m <= last; m++) if (!isDeepStrictEqual(monthAt(before, m), monthAt(after, m))) return m;
  return null;
}

/** その月の判断のうち、片側にしかない行。 */
export function decisionLines(before: Snapshot, after: Snapshot, month: number, labels: Labels): string[] {
  const only = (a: Record<string, unknown>[], b: Record<string, unknown>[], mark: string) =>
    a.filter((x) => !b.some((y) => isDeepStrictEqual(x, y))).map((x) => {
      const rest = Object.entries(x).filter(([k]) => k !== 'faction' && k !== 'rng_traces')
        .map(([k, v]) => `${k}=${k === 'target' || k === 'origin' ? label(labels, v) : JSON.stringify(v)}`).join(' ');
      return `- ${mark} ${label(labels, x.faction)}: ${rest}`;
    });
  const a = before.decisions[month] ?? [];
  const b = after.decisions[month] ?? [];
  return [...only(a, b, '変更前'), ...only(b, a, '変更後')];
}

const spineText = (r: SpineRow | undefined) => (r ? `${r.status}${r.month ? ` ${r.month}` : ''}` : '項目なし');

function spineSection(before: SpineRow[], after: SpineRow[]): string[] {
  const summary = (rows: SpineRow[]) => {
    const passed = rows.filter((r) => r.passed);
    return `${passed.length}/${rows.length}（必須 ${passed.filter((r) => r.required).length}/${rows.filter((r) => r.required).length}）`;
  };
  const a = new Map(before.map((r) => [r.id, r]));
  const b = new Map(after.map((r) => [r.id, r]));
  const rows = [...new Set([...a.keys(), ...b.keys()])].sort().flatMap((id) => {
    const x = a.get(id);
    const y = b.get(id);
    if (x && y && x.status === y.status && x.month === y.month) return [];
    const item = (y ?? x)!;
    const mark = !x ? '項目追加' : !y ? '項目削除' : x.passed === y.passed ? '' : y.passed ? '改善' : '悪化';
    return [[id, `${item.label}${item.required ? '（必須）' : ''}`, spineText(x), spineText(y), mark]];
  });
  return ['## 背骨', '', `合格 ${summary(before)} → ${summary(after)}`, '',
    ...(rows.length ? table(['項目', '名前', '変更前', '変更後', '合否'], rows) : ['項目ごとの状態と移行月に違いはありません。']), ''];
}

function spreadSection(amplitude: number, [before, after]: [Snapshot, Snapshot]): string[] {
  const runs = before.seeds.length;
  const head = [`## 分布（振幅${amplitude}、${runs}シード）`, ''];
  if (!before.seeds[0]?.spine) return [...head, 'この世界には背骨の項目がないため、分布は比べられません。', ''];
  const counts = (s: Snapshot) => {
    const out = new Map<string, { label: string; passed: number }>();
    for (const { spine } of s.seeds) {
      for (const r of spine ?? []) {
        const row = out.get(r.id) ?? { label: r.label, passed: 0 };
        row.passed += Number(r.passed);
        out.set(r.id, row);
      }
    }
    return out;
  };
  const a = counts(before);
  const b = counts(after);
  const mean = (m: Map<string, { passed: number }>) => ([...m.values()].reduce((n, r) => n + r.passed, 0) / runs).toFixed(2);
  const rows = [...new Set([...a.keys(), ...b.keys()])].sort()
    .filter((id) => a.get(id)?.passed !== b.get(id)?.passed)
    .map((id) => [id, (b.get(id) ?? a.get(id))!.label, a.get(id)?.passed ?? '-', b.get(id)?.passed ?? '-']);
  return [...head, `合格数の平均 ${mean(a)} → ${mean(b)}`, '',
    ...(rows.length ? table(['項目', '名前', '変更前の合格数', '変更後の合格数'], rows) : ['項目ごとの合格数に違いはありません。']), ''];
}

export function renderDiff(input: DiffInput): string {
  const { before, after, limit } = input;
  const labels = { ...before.labels, ...after.labels };
  const changes = eventChanges(before, after, labels);
  const diverged = firstStateDivergence(before, after);
  const lines = [
    `# 走行の比較（${input.world}、振幅0・シード0）`, '',
    `- 変更前: ${input.beforeLabel}（${before.ruleVersion}）`,
    `- 変更後: ${input.afterLabel}（${after.ruleVersion}）`, '',
  ];
  if (before.seeds[0].spine && after.seeds[0].spine) lines.push(...spineSection(before.seeds[0].spine, after.seeds[0].spine));

  lines.push('## どこから分かれたか', '');
  const months = [changes[0]?.month, diverged ?? undefined].filter((m): m is number => m !== undefined);
  if (!months.length) {
    lines.push('出来事と月末の支配・当主・生死は同じです。', '');
  } else {
    const fork = Math.min(...months);
    lines.push(`最初の違いは ${monthLabel(fork)} です。`, '', '### この月の出来事', '');
    // 分岐の月は中身まで見せる
    const events = changes.filter((c) => c.month === fork).map((c) => (c.detail ? `${c.line} ${c.detail}` : c.line));
    lines.push(...(events.length ? capped(events, limit) : ['- 出来事の違いはなし']), '', '### この月の判断', '');
    const decisions = decisionLines(before, after, fork, labels);
    lines.push(...(decisions.length ? capped(decisions, limit) : ['- 判断ログの違いはなし']), '');
    if (diverged !== null) {
      lines.push(`### 盤面が最初に違う月: ${monthLabel(diverged)}`, '',
        ...capped(stateLines(monthAt(before, diverged), monthAt(after, diverged), labels), limit), '');
    }
  }

  const end = stateLines(before.months.at(-1), after.months.at(-1), labels);
  lines.push(`## 期末の違い（${end.length}件）`, '', ...(end.length ? capped(end, limit) : ['なし']), '');

  const count = (s: Snapshot) => s.events.reduce<Record<string, number>>(
    (out, e) => ({ ...out, [e.kind]: (out[e.kind] ?? 0) + 1 }), {});
  const a = count(before);
  const b = count(after);
  const kinds = [...new Set([...Object.keys(a), ...Object.keys(b)])].sort().filter((k) => a[k] !== b[k]);
  lines.push('## 出来事の件数', '',
    ...(kinds.length ? table(['種類', '変更前', '変更後'], kinds.map((k) => [kindLabel(k), a[k] ?? 0, b[k] ?? 0])) : ['種類ごとの件数は同じです。']), '');

  lines.push(`## 出来事の違い（${changes.length}件）`, '', ...(changes.length ? capped(changes.map((c) => c.line), limit) : ['なし']), '');
  if (input.spread) lines.push(...spreadSection(input.spread.amplitude, input.spread.sides));
  return `${lines.join('\n')}\n`;
}
