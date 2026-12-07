import { useEffect, useRef, useState } from 'react';
import { EVENTS, EVENT_BY_ID } from '../engine/pack';
import { eventResults } from '../engine/timeline';
import { eventDate } from '../data/calendar';
import { LEGEND_EVENTS, OUTCOME_LABELS, regionName, REVERSED_TEXT, SOURCE_LABELS } from '../data/metadata';
import type { Condition, HistoricalEvent, SimulationRun } from '../engine/types';
import { yearMonth } from '../engine/timeline';
import { describeStep } from './entryText';
import { conditionText } from './conditionText';

type Filter = 'all' | 'diverged' | 'generic';

function Sources({ ev }: { ev: HistoricalEvent }) {
  const basis = [...new Set(ev.preconditions.map((c: Condition) => SOURCE_LABELS[c.basis ?? 'source'] ?? c.basis))];
  return (
    <details className="sources">
      <summary>史料</summary>
      <dl>
        <dt>確度</dt><dd>{(LEGEND_EVENTS.has(ev.id) ? ['伝承', ...basis] : basis).join(' / ')}</dd>
        <dt>台帳</dt><dd>{ev.claims_ref?.join(', ') || '—'}</dd>
        <dt>原表記</dt><dd>{ev.date.original ?? '—'}</dd>
        {ev.fiction_note && <><dt>注記</dt><dd>{ev.fiction_note}</dd></>}
      </dl>
    </details>
  );
}

/** 上段=史実（金線）、下段=この世界 の二重年表 */
export function DualChronicle({ run, stepIndex, focus, onJump }: {
  run: SimulationRun; stepIndex: number; focus?: string; onJump: (step: number) => void;
}) {
  const [filter, setFilter] = useState<Filter>('all');
  const results = eventResults(run);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.querySelector(`[data-event="${focus}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [focus]);
  // 生成イベントと手入れは通過後にだけ載せる（先の出来事を見せない）
  const generics = run.steps.slice(0, stepIndex + 1).filter((s) => s.entry && s.entry.kind !== 'event');
  const items = [
    ...EVENTS.map((ev) => ({ order: results[ev.id]?.stepIndex ?? Infinity, ev, step: undefined })),
    ...generics.map((step) => ({ order: step.stepIndex, ev: undefined, step })),
  ].filter((i) => {
    if (filter === 'generic') return i.step?.entry?.kind === 'generic';
    if (filter === 'diverged') {
      if (i.step) return true;
      const r = results[i.ev!.id];
      return !!r && r.stepIndex <= stepIndex && r.outcome !== 'fired';
    }
    return true;
  }).sort((a, b) => a.order - b.order);

  return (
    <div className="chronicle" ref={ref}>
      <div className="segmented" role="group" aria-label="年代記の絞り込み">
        {([['all', 'すべて'], ['diverged', '分岐'], ['generic', '生成']] as const).map(([key, label]) => (
          <button key={key} type="button" aria-pressed={filter === key} onClick={() => setFilter(key)}>{label}</button>
        ))}
      </div>
      <ol>
        {items.map((item) => {
          if (item.step) {
            const d = describeStep(item.step);
            return (
              <li key={`s${item.step.stepIndex}`} className={`card tone-${d.tone}`}>
                <button type="button" className="card-world" onClick={() => onJump(item.step!.stepIndex)}>
                  <span className="tag">{d.tag}</span> {d.date} {d.title}
                </button>
                {item.step.entry!.kind === 'generic' && item.step.entry!.context?.vanished_event_id && (
                  <p className="reason">「{EVENT_BY_ID[item.step.entry!.context.vanished_event_id].title}」が消えた月の出来事</p>
                )}
              </li>
            );
          }
          const ev = item.ev!;
          const r = results[ev.id];
          const reached = !!r && r.stepIndex <= stepIndex;
          const { year, month } = r ? yearMonth(r.monthIndex) : { year: ev.date.year, month: ev.date.month ?? 1 };
          const diag = r ? run.diagnosticsByEntry[r.entryIndex] : undefined;
          const date = eventDate(ev, year, month);
          return (
            <li key={ev.id} data-event={ev.id}
              className={`card${focus === ev.id ? ' focus' : ''}${reached ? '' : ' future'}${ev.date.precision === 'year' ? ' year-band' : ''}`}>
              <div className="card-history"><span className="tag gold">史実</span> {date} {ev.title}</div>
              <button type="button" className={`card-world tone-${reached ? r.outcome : 'pending'}`} disabled={!r}
                onClick={() => r && onJump(r.stepIndex)}>
                <span className="tag">この世界</span>{' '}
                {!reached ? '未到来' : (
                  <>
                    <b className="seal-mini">{OUTCOME_LABELS[r.outcome]}</b>{' '}
                    {r.outcome === 'fired' && ev.title}
                    {r.outcome === 'vanished' && <s>{ev.title}</s>}
                    {r.outcome === 'reversed' && REVERSED_TEXT}
                    {r.outcome === 'fallback' && r.entry.fallback_title}
                  </>
                )}
              </button>
              {reached && r.outcome === 'vanished' && diag && (
                <p className="reason">{diag.failedHard.map((c) => <span key={JSON.stringify(c)} className="chip-reason">{conditionText(c, run)}</span>)}</p>
              )}
              {reached && r.outcome === 'fallback' && <p className="reason">{r.entry.fiction_note}</p>}
              <Sources ev={ev} />
            </li>
          );
        })}
      </ol>
      <p className="note">地点名は戦略地図上の表示です（{regionName('suruga')}は地図外）</p>
    </div>
  );
}
