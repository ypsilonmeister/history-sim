import { useEffect, useRef, useState } from 'react';
import { chronicleEntries, EXPOSURE_KINDS } from '../adapter/chronicleDetail.ts';
import { namingOfIncident } from '../adapter/incidentView.ts';
import type { Incident } from '../engine/incident/index.ts';
import { isMajorKind, type HighlightMark } from '../engine/integration/compare.ts';
import type { IntegrationResult } from '../engine/integration/runner.ts';
import { diffLabel, formatDiff, incidentTitle, KIND_LABELS, monthLabel } from '../engine/integration/text.ts';
import type { PatternMatch, PatternRegistry } from '../engine/naming/index.ts';

const MARK_LABELS: Record<HighlightMark, string> = {
  intervention: '手入れ', added: '新しく起きた', changed: '結果が変化', downstream: '波及',
};
const FILTERS = ['すべて', '大事件と命名', '無介入との差'] as const;

function Naming({ match, run, registry }: { match: PatternMatch; run: IntegrationResult; registry: PatternRegistry }) {
  const pattern = registry.patterns.find((p) => p.pattern_id === match.pattern_id)!;
  const accepted = match.resolution_state === 'accepted';
  const conflict = run.namingReport?.conflicts.find((c) => c.match_ids.includes(match.match_id));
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
        <p className="note">理由: {conflict?.reason ?? match.missing_info.map((m) => `${m.field}（${m.reason}）`).join('、')}</p>
      )}
      <details>
        <summary>史料と確度</summary>
        <ul className="note">
          <li>証拠の種類: {source.evidence_type}／史料の確度: {source.confidence}／根拠: {source.claims_ref.join('、')}</li>
          <li>{source.source_note}</li>
          <li>照合の確度: {match.match_confidence}</li>
          {[...run.unverifiedScope, ...(run.namingReport?.unverified_scope ?? [])
            .filter((s) => s.startsWith(match.pattern_id))].map((s) => <li key={s}>未検証: {s}</li>)}
        </ul>
      </details>
    </div>
  );
}

/** 表示月までの出来事を古い順に並べる。命名は期間を通した照合の結果。 */
export function IncidentChronicle({ run, registry, viewMonth, marks, detail, onDetail }: {
  run: IntegrationResult; registry: PatternRegistry; viewMonth: number; marks: Map<string, HighlightMark>;
  detail: boolean; onDetail: (detail: boolean) => void;
}) {
  const [filter, setFilter] = useState<(typeof FILTERS)[number]>('すべて');
  const list = useRef<HTMLOListElement>(null);
  const named = (i: Incident) => !!run.namingReport?.incident_annotations[i.incident_id];
  const entries = chronicleEntries(run.chronicle, detail).filter((i) => i.month_index <= viewMonth && (
    filter === 'すべて' || (filter === '大事件と命名' ? isMajorKind(i.kind) || named(i) : marks.has(i.incident_id))));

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
        {!entries.length && <li className="note">まだ出来事はありません</li>}
        {entries.map((i) => {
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
            </li>
          );
        })}
      </ol>
    </section>
  );
}
