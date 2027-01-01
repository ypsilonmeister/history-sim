import { monthLabel } from '../engine/integration/text.ts';
import type { Row, Score } from './score.ts';
import { formatControlReversals, type ControlReversalDiagnostics } from './controlReversals.ts';

const date = (m: number | null) => m === null ? '—' : monthLabel(m);
const range = ([a, b]: number[]) => a === b ? date(a) : `${date(a)}〜${date(b)}`;
const list = (entries: string[]) => entries.join('、') || '—';
const number = (r: Row) => r.id.slice(-2);

function summary(result: Score) {
  const s = result.summary;
  const total = result.rows.length;
  const requiredTotal = result.rows.filter(r => r.required).length;
  return `発生による合格 ${s.passed} / ${total}（必須 ${s.required} / ${requiredTotal}・任意 ${s.optional} / ${total - requiredTotal}）。`
    + `不合格 ${s.failed}、入力による一致 ${s.input}、打ち切り未達 ${s.truncated}、測れない ${s.unknown}`;
}

function row(r: Row, last: number) {
  const transition = r.kind === 'head_change' ? `死 ${date(r.month)}・継承 ${date(r.succession)}` : date(r.month);
  const offset = r.offset === null ? '—' : `${r.offset > 0 ? '+' : ''}${r.offset}（窓${r.inWindow ? '内' : '外'}）`;
  const window = r.observation ? `exact ${range(r.window)}・観測 ${range(r.observation)}`
    : range(r.window) + (r.window[1] > last ? `（${date(last)}まで観測）` : '');
  const codes = [...new Set(r.signals.map(s => s.code))];
  const counts = codes.map(code => `${code} × ${r.signals.filter(s => s.code === code).length}`);
  // N1 の各移転は負例表に載せ、項目表では最初の月だけ残す。
  const reasons = r.reasons.filter(d => !d.reason.startsWith('N1 ') || d.month === r.fdm);
  return [number(r), r.label, r.required ? '必須' : '任意', r.status, transition, range(r.anchor), offset,
    window, date(r.fdm), list(r.inputs), list(counts), list([...r.notes, ...reasons.map(d => `${date(d.month)} ${d.reason}`)])];
}

function table(header: string[], rows: string[][]) {
  return [header, header.map(() => '---'), ...rows].map(cells => `| ${cells.join(' | ')} |`).join('\n');
}

function section(condition: string, result: Score, diagnostics: ControlReversalDiagnostics) {
  const signals = result.rows.flatMap(r => r.signals.map(s => ({ ...s, item: number(r) })))
    .sort((a, b) => a.month - b.month);
  return [
    `### 層C ${condition}`, '', summary(result), '',
    table(['#', '項目', '区分', '状態', '移行月', '史実の基準月', 'ずれ（月）', '合否の窓', 'FDM', '入力の印', '負例', '理由'],
      result.rows.map(r => row(r, result.last))), '',
    `#### 負例（${condition}）`, '',
    signals.length ? table(['月', '#', '種別', '地域', '勢力', '内容'], signals.map(s =>
      [date(s.month), s.item, s.code, s.region ?? '—', s.faction ?? '無支配', s.reason])) : '該当なし', '',
    `#### 全国の支配往復（${condition}、採点外）`, '',
    ...formatControlReversals(diagnostics),
  ];
}

export function report({ version, hashes, on, off, controlReversals }: { version: string; hashes: Record<string, string>; on: Score; off: Score;
  controlReversals: { on: ControlReversalDiagnostics; off: ControlReversalDiagnostics } }) {
  return [
    `## 背骨${on.rows.length}項目の測定結果`, '',
    `national_1560、振幅0、シード0、介入なし、層Cの各条件で1回。背骨の採点期間は ${range([on.first, on.last])}（wareki_month）。`,
    `RULE_VERSION は ${version}。入力の SHA-256 先頭12桁は ${Object.entries(hashes).map(([name, h]) => name + ' ' + h.slice(0, 12)).join('、')}。`, '',
    '既定の ON を現状点とする。FDM は失敗項目の最初の乖離月。ずれは史実の基準月からの差で、期間内は0。', '',
    '三河は一揆期の全域支配が保留のため月末の支配で代用し、係争中の駿河にも武田の期末までの保持を求めた。越後は #176 の指定による。', '',
    'N1 は想定外の支配者、N2a は制圧の根拠なし、N2b は生前退任・断絶。N3a は城別記録がないため同一地域への再侵攻、N3b は支配の往復を示す。N3 は点数に影響しない。', '',
    'spine-24 は勝瑞・十河の局地拠点（awa_shozui / sanuki_sogo）の保持を測る。阿波・讃岐一国の支配を測る項目ではない。', '',
    ...section('ON', on, controlReversals.on), ...section('OFF', off, controlReversals.off),
    '### 層Cの差分（副条件）', '',
    table(['#', '項目', '状態 ON / OFF', '移行月 ON / OFF', 'FDM ON / OFF', '負例数 ON / OFF', '注記'], on.rows.map((a, index) => {
      const b = off.rows[index];
      const onlyOn = a.status === '合格（発生）' && b.status !== a.status;
      return [number(a), a.label, `${a.status} / ${b.status}`, `${date(a.month)} / ${date(b.month)}`,
        `${date(a.fdm)} / ${date(b.fdm)}`, `${a.signals.length} / ${b.signals.length}`,
        onlyOn ? '層C依存（仮勢力が壁になった偽陽性の疑い）' : '—'];
    })), '',
    '### 通期保持の対象地域への侵攻回数', '',
    table(['地域', 'ON', 'OFF'], Object.keys(on.invasions).map(id => [id, String(on.invasions[id]), String(off.invasions[id])])), '',
  ].join('\n');
}
