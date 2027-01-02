import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { CorpsChronicle } from '../adapter/corpsView.ts';
import { chronicleEntries, EXPOSURE_KINDS, foldRepulsed } from '../adapter/chronicleDetail.ts';
import { namingOfIncident } from '../adapter/incidentView.ts';
import type { Incident } from '../engine/incident/index.ts';
import { isMajorKind, type HighlightMark } from '../engine/integration/compare.ts';
import type { IntegrationResult } from '../engine/integration/runner.ts';
import { diffLabel, formatDiff, incidentTitle, KIND_LABELS, monthLabel } from '../engine/integration/text.ts';
import { confidenceLabel, evidenceLabel, scopeLabel } from './sourceLabels.ts';
import type { PatternMatch, PatternRegistry } from '../engine/naming/index.ts';

const MARK_LABELS: Record<HighlightMark, string> = {
  intervention: '手入れ', added: '新しく起きた', changed: '結果が変化', downstream: '波及',
};
const FILTERS = ['すべて', '大事件と命名', '無介入との差'] as const;

function Naming({ match, run, registry }: { match: PatternMatch; run: IntegrationResult; registry: PatternRegistry }) {
  const pattern = registry.patterns.find((p) => p.pattern_id === match.pattern_id)!;
  const accepted = match.resolution_state === 'accepted';
  const contested = match.resolution_state === 'contested';
  // 競合は、同じ度合いで当てはまる照合の数だけを伝える（照合器の理由の文は内部向けの英語）
  const rivals = contested ? run.namingReport!.matches.filter((m) => m.resolution_state === 'contested'
    && run.namingReport!.conflicts.some((c) => c.match_ids.includes(m.match_id) && c.match_ids.includes(match.match_id))).length : 0;
  const source = match.source_confidence;
  return (
    <div className="iv-naming" data-status={match.status} data-resolution={match.resolution_state}>
      <p>
        <span className={accepted && match.status === 'exact' ? 'iv-badge exact' : 'iv-badge'}>
          {accepted ? (match.status === 'exact' ? '史実名' : '部分一致') : match.resolution_state === 'contested' ? '競合' : '判定保留'}
        </span>
        <b>{match.display_name ?? pattern.display_name}</b>
      </p>
      {match.diffs.length > 0 && (
        <ul>{match.diffs.map((d) => <li key={d.predicate_id}>{formatDiff(d.expected, d.observed, run.state)}</li>)}</ul>
      )}
      {!accepted && (
        <p className="note">{contested ? `候補${rivals}件が同じ度合いで当てはまり、どれとも決めていません` : '判定に必要な記録が足りません'}</p>
      )}
      <details>
        <summary>史料と確度</summary>
        <ul className="note">
          <li>証拠の種類: {evidenceLabel(source.evidence_type)}／史料の確度: {confidenceLabel(source.confidence)}／根拠: {source.claims_ref.join('、')}</li>
          <li>{source.source_note}</li>
          <li>照合の確度: {match.match_confidence}</li>
          {[...run.unverifiedScope, ...(run.namingReport?.unverified_scope ?? [])
            .filter((s) => s.startsWith(match.pattern_id))].map((s) => <li key={s}>未検証: {scopeLabel(s)}</li>)}
        </ul>
      </details>
    </div>
  );
}

/** 撃退に終わった出兵の行。繰り返しは回数と期間にまとめ、内訳は開いて読む。 */
function Repulsed({ battles, run }: { battles: Incident[]; run: IntegrationResult }) {
  const first = battles[0];
  const last = battles[battles.length - 1];
  const many = battles.length > 1;
  const title = incidentTitle(last, run.state);
  return (
    <li data-kind="battle">
      <p>
        <time className="num">{first.month_index === last.month_index ? monthLabel(last.month_index)
          : `${monthLabel(first.month_index)}〜${monthLabel(last.month_index)}`}</time>{' '}
        <span className="iv-badge unnamed">無名の大事件</span>
        <span>{many ? `${title.replace(/・(?:[^・]*勝利|引き分け)(?:・損害 [^・）]*)?）$/, '）')} ${battles.length}回とも撃退` : title}</span>
      </p>
      {many && (
        <details>
          <summary>内訳</summary>
          <ul className="note">
            {battles.map((b) => <li key={b.incident_id}>{monthLabel(b.month_index)} {incidentTitle(b, run.state)}</li>)}
          </ul>
        </details>
      )}
    </li>
  );
}

/** 方面軍の変化。出来事の記録ではなく、月末の盤面を比べて拾ったモデルの推定。 */
const Corps = ({ children }: { children: ReactNode }) => <><span className="iv-badge">モデルの推定</span>{children}</>;

/** 表示月までの出来事を古い順に並べる。命名は期間を通した照合の結果。 */
export function IncidentChronicle({ run, registry, viewMonth, marks, corps, detail, onDetail }: {
  run: IntegrationResult; registry: PatternRegistry; viewMonth: number; marks: Map<string, HighlightMark>;
  corps?: CorpsChronicle;
  detail: boolean; onDetail: (detail: boolean) => void;
}) {
  const [filter, setFilter] = useState<(typeof FILTERS)[number]>('すべて');
  const list = useRef<HTMLOListElement>(null);
  const named = (i: Incident) => !!run.namingReport?.incident_annotations[i.incident_id];
  const entries = chronicleEntries(run.chronicle, detail).filter((i) => i.month_index <= viewMonth && (
    filter === 'すべて' || (filter === '大事件と命名' ? isMajorKind(i.kind) || named(i) : marks.has(i.incident_id))));
  // ログ詳細がオフの間は、撃退に終わった出兵を畳む。命名・手入れとの差がある出来事は畳まない
  const records = detail ? entries.map((incident) => ({ type: 'incident' as const, incident }))
    : foldRepulsed(entries, (i) => {
      const { matches, partOf } = namingOfIncident(run, i);
      return marks.has(i.incident_id) || named(i) || matches.length > 0 || partOf.length > 0;
    });
  const monthOf = (row: (typeof rows)[number]) => (row.type === 'incident' ? row.incident.month_index
    : row.type === 'repulsed' ? row.battles.at(-1)!.month_index : row.month);
  // 絞り込みは出来事の記録を選ぶものなので、記録のない方面軍の変化は「すべて」でだけ出す。同じ月の最後に置く
  const rows = [...records, ...(filter === 'すべて' ? corps?.rows ?? [] : [])
    .filter((r) => r.month <= viewMonth && (detail || !r.detail)).map((r) => ({ type: 'corps' as const, ...r }))];
  rows.sort((a, b) => monthOf(a) - monthOf(b));

  useEffect(() => {
    const el = list.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [viewMonth, run, filter, detail]);

  return (
    <section className="iv-chronicle" aria-label="年代記">
      <div className="iv-chronicle-head">
        <h2>年代記</h2>
        <label><input type="checkbox" checked={detail} onChange={(e) => onDetail(e.target.checked)} />ログ詳細</label>
        <select aria-label="年代記の絞り込み" value={filter} onChange={(e) => setFilter(e.target.value as typeof filter)}>
          {FILTERS.map((f) => <option key={f}>{f}</option>)}
        </select>
      </div>
      <ol ref={list} tabIndex={0}>
        {!rows.length && <li className="note">まだ出来事はありません</li>}
        {rows.map((row) => {
          if (row.type === 'repulsed') return <Repulsed key={row.battles[0].incident_id} battles={row.battles} run={run} />;
          if (row.type === 'corps') {
            return (
              <li key={`${row.month}-${row.text}`} data-kind="corps">
                <p><time className="num">{monthLabel(row.month)}</time> <Corps>{row.text}</Corps></p>
              </li>
            );
          }
          const i = row.incident;
          const mark = marks.get(i.incident_id);
          const { matches, partOf } = namingOfIncident(run, i);
          // 発覚の題だけでは勢力間関係が変わったことが分からないので併記する
          const relations = EXPOSURE_KINDS.has(i.kind) ? i.state_diffs.filter((d) => d.path === 'relations') : [];
          return (
            <li key={i.incident_id} data-kind={i.kind} data-mark={mark}>
              <p>
                <time className="num">{monthLabel(i.month_index)}</time>{' '}
                {mark && <span className="iv-badge mark">{MARK_LABELS[mark]}</span>}
                {isMajorKind(i.kind) && !named(i) && <span className="iv-badge unnamed">無名の大事件</span>}
                {typeof i.outcome.scheduled === 'string' && <span className="iv-badge">史実予定</span>}
                <span>{i.kind === 'intervention'
                  ? `${KIND_LABELS.intervention}（${i.state_diffs.map((d) => diffLabel(d, run.state)).join('、')}）`
                  : incidentTitle(i, run.state)}{relations.length > 0 && `（${relations.map((d) => diffLabel(d, run.state)).join('、')}）`}</span>
              </p>
              {matches.map((m) => <Naming key={m.match_id} match={m} run={run} registry={registry} />)}
              {partOf.map((m) => <p key={m.match_id} className="note">└ {m.display_name} の一部</p>)}
              {corps?.notes.get(i.incident_id)?.map((text) => <p key={text} className="note">└ <Corps>{text}</Corps></p>)}
            </li>
          );
        })}
      </ol>
    </section>
  );
}
