/** #442 全国版で既存合格を保つ設定を探す。使い方は npm run search:spine -- --help */
import { parseArgs } from 'node:util';
import { IncidentConfig, RULE_VERSION } from '../src/engine/incident/index.ts';
import { monthLabel } from '../src/engine/integration/text.ts';
import { ALLOWED_PARAMETERS } from '../src/engine/integration/fitting.ts';
import { parameterGrid } from '../src/spine/parameterGrid.ts';
import { analyzeSearch, type Measurement } from '../src/spine/parameterSearch.ts';
import { emit, table } from './cli-common.ts';
import { nationalFingerprints, resolveConfig, scoreNationalPoint } from './sweep-params.ts';

function measure(settings: Record<string, number>): Measurement {
  const { rows, assignments, facts } = scoreNationalPoint(settings);
  return {
    spine: rows.map(({ id, label, required, status, offset, window, month, reasons, notes, inputs }) =>
      ({ id, label, required, status, offset, window, month, reasons, notes, inputs })),
    trace: Object.keys(assignments).filter(id => assignments[id].passed),
    facts: Object.keys(facts).filter(id => facts[id]),
  };
}

const list = (items: (number | string)[]) => items.join(', ') || '—';
const show = (settings: Record<string, number>) =>
  Object.entries(settings).map(([key, value]) => key + '=' + value).join(', ') || '既定';

type SearchResult = ReturnType<typeof analyzeSearch>;
type Item = SearchResult['rows'][number]['measurement']['spine'][number];

function timing(item: Item) {
  const gap = item.windowGap;
  if (gap === null) return item.status === '不合格' ? '採点月なし' : item.status;
  if (gap === 0) return '期間内';
  return Math.abs(gap) + (gap < 0 ? 'か月早い' : 'か月遅い');
}

function proximityTable({ rows, proximity }: SearchResult) {
  const lines: string[][] = [];
  for (const { id, closest } of proximity) {
    const itemAt = (i: number) => rows[i].measurement.spine.find(x => x.id === id)!;
    const base = itemAt(0);
    const [start, end] = base.window.map(monthLabel);
    // 月数が同じでも合否や採点上の理由が異なる点をまとめない。
    const groups = new Map<string, number[]>();
    for (const index of closest.length ? closest : [0]) {
      const item = itemAt(index);
      const details = [...new Set([...item.reasons.map(r => r.reason), ...item.inputs,
        ...(item.windowGap === null ? item.notes : [])])];
      const text = [timing(item), item.status, ...details].filter((v, i, a) => a.indexOf(v) === i).join('、');
      const group = groups.get(text) ?? [];
      group.push(index);
      groups.set(text, group);
    }
    for (const [text, indices] of groups) {
      lines.push([id + ' ' + base.label, start === end ? start : start + '〜' + end, timing(base),
        closest.length ? list(indices) : '—', text.replaceAll('|', '｜')]);
    }
  }
  return table(['項目', '許容期間', '既定', '最短の番号', '判定と採点記録'], lines);
}

function markdown(result: ReturnType<typeof analyzeSearch>) {
  const { rows, timed, never, rejectedOnly, preserved, best } = result;
  const lines = [
    '# 全国版の一般パラメーター探索', '',
    `national_1560・${RULE_VERSION}・振幅0・シード0。既存合格を維持した点は既定を含め ${preserved}/${rows.length}。1位の番号は ${list(best)}。`, '',
    `時期は既定で合格した ${timed.length} 項目の史実の期間からのずれの絶対値合計（月）。欠測は「—」。`,
    '近傍は1軸だけ隣の値に変えた点。左は既定の合格、右はその点の追加合格も含めて維持した数。回復欄は単独では除外された変更の番号。', '',
    ...table(['番号', '変更', '順位', '必須', '背骨', '月', '近傍（既定・追加込）', '失った項目', '得た項目', '回復'],
      rows.map(r => {
        const n = r.neighbors.length;
        return [r.index, show(r.settings), r.rank ?? '除外', r.required, r.passed, r.months ?? '—',
          n ? `${r.safe.length}/${n}・${r.retained.length}/${n}` : '—', list(r.lost), list(r.gained), list(r.recovered)];
      })),
    '', '## 既定で未合格の項目と許容期間までの距離', '',
    '既存合格を守った点だけで比較する。番号0は既定。期間内でも保持や前提などの条件が残る。順位には使わない。',
    '比較できる月がない場合は番号を「—」とし、既定の記録を示す。採点記録には史実からのずれも含む。', '',
    ...proximityTable(result),
    '', '## 除外した点だけで合格した背骨', '', list(rejectedOnly),
    '', '## 指定した範囲で一度も合格しなかった背骨', '', list(never), '',
  ];
  return lines.join('\n');
}

export function main(args: string[]) {
  const { values } = parseArgs({ args, options: {
    axis: { type: 'string', multiple: true }, 'max-runs': { type: 'string', default: '64' },
    'dry-run': { type: 'boolean' }, help: { type: 'boolean' },
    'out-json': { type: 'string' }, 'out-md': { type: 'string' },
  } });
  if (values.help) {
    console.log('npm run search:spine -- --axis INVASION_THRESHOLD=119,121 [--axis KEY=1,2] [--dry-run]'
      + ' [--max-runs 64] [--out-json PATH] [--out-md PATH]\n各軸に既定値を加えます。指定可能な軸は ' + list([...ALLOWED_PARAMETERS]));
    return;
  }
  const defaults = { ...new IncidentConfig() };
  const grid = parameterGrid(values.axis ?? [], defaults, Number(values['max-runs']));
  for (const key of grid.keys) {
    if (!ALLOWED_PARAMETERS.includes(key)) throw new Error(`fit の探索対象外です（${key}）`);
  }
  for (const { settings } of grid.points) {
    if (Object.values(settings).some(v => v < 0)) throw new Error('候補には非負の整数を指定してください');
    resolveConfig(settings);
  }
  const axes = Object.fromEntries(grid.keys.map(k => [k, defaults[k as keyof IncidentConfig]]));
  const conditions = { world: 'national_1560', ruleVersion: RULE_VERSION, amplitude: 0, seed: 0,
    defaults: axes, fingerprints: nationalFingerprints() };
  const total = grid.points.length;
  if (values['dry-run']) {
    emit({ conditions, points: grid.points }, [`既定を含む ${total} 点（走行なし）`, '',
      ...grid.points.map((p, i) => `- ${i}　${show(p.settings)}`), ''].join('\n'), values['out-json'], values['out-md']);
    return;
  }
  const result = analyzeSearch(grid, grid.points.map(({ settings }, i) => {
    console.error(`[${i + 1}/${total}] ${show(settings)}`);
    return measure(settings);
  }));
  emit({ conditions, ...result }, markdown(result), values['out-json'], values['out-md']);
}
