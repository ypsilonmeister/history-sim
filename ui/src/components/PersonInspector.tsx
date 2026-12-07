import { useEffect, useMemo, useState } from 'react';
import { EVENTS, INITIAL_STATE } from '../engine/pack';
import { previewStats, statRefsFor, type StatPreview } from '../engine/preview';
import { eventResults } from '../engine/timeline';
import { eventDate } from '../data/calendar';
import { factionName, kindLabel, OUTCOME_LABELS, ROLE_LABELS, STAT_KEYS, STAT_LABELS } from '../data/metadata';
import { yearMonth } from '../engine/timeline';
import type { HistoricalEvent, SimulationRun, StatKey, Stats, TimelineStep, WorldConfig } from '../engine/types';
import { PortraitFrame } from './PortraitFrame';

const PRESETS: { label: string; apply: (s: Stats) => Stats }[] = [
  { label: '知将寄り', apply: (s) => ({ ...s, intellect: Math.min(100, s.intellect + 15), valor: Math.max(0, s.valor - 10) }) },
  { label: '猛将寄り', apply: (s) => ({ ...s, valor: Math.min(100, s.valor + 15), politics: Math.max(0, s.politics - 10) }) },
  { label: '凡庸化', apply: (s) => Object.fromEntries(STAT_KEYS.map((k) => [k, Math.round((s[k] + 50) / 2)])) as Stats },
];

const clamp = (n: number) => Math.max(0, Math.min(100, Math.round(n) || 0));

const involves = (ev: HistoricalEvent, id: string) =>
  [...ev.preconditions, ...ev.effects].some((i) => ('person' in i && i.person === id) || ('new_head' in i && i.new_head === id));

export interface StatCommit { config: WorldConfig; label: string; saveFirst: boolean }

export function PersonInspector({ id, run, step, onPreview, onCommit, onRaiseAmplitude, onOpenSettings }: {
  id: string; run: SimulationRun; step: TimelineStep;
  onPreview: (events: string[]) => void;
  onCommit: (c: StatCommit) => void;
  onRaiseAmplitude: () => void;
  onOpenSettings: () => void;
}) {
  const person = step.state.persons[id];
  const current = run.initialState.persons[id].stats;
  const historical = INITIAL_STATE.persons[id].stats;
  const [draft, setDraft] = useState<Stats | null>(null);
  const [confirming, setConfirming] = useState(false);
  const preview: StatPreview | null = useMemo(
    () => (draft ? previewStats(run, id, draft) : null), [run, id, draft],
  );
  const dirty = !!draft && STAT_KEYS.some((k) => draft[k] !== current[k]);
  useEffect(() => {
    onPreview(dirty && preview
      ? [...preview.crossings.map((c) => c.eventId), ...preview.diff.events.map((c) => c.eventId)] : []);
    return () => onPreview([]);
  }, [preview, dirty, onPreview]);

  const shown = draft ?? current;
  const set = (key: StatKey, value: number) => setDraft({ ...shown, [key]: clamp(value) });
  const results = eventResults(run);
  const related = EVENTS.filter((e) => involves(e, id));
  const crossed = new Set(preview?.crossings.map((c) => c.stat));
  const relations = step.state.relations.filter((r) => r.between.includes(person.faction));
  const status = (ev: HistoricalEvent) => {
    const r = results[ev.id];
    return r && r.stepIndex <= step.stepIndex ? OUTCOME_LABELS[r.outcome] : '予定';
  };
  const commit = (saveFirst: boolean) => {
    setDraft(null);
    setConfirming(false);
    onCommit({ config: preview!.next, label: `${person.name}の能力値を変更`, saveFirst });
  };

  return (
    <article className="inspector">
      <header>
        <PortraitFrame id={id} person={person} returned={step.state.flags.family_returned} />
        <div>
          <h3>{person.name}</h3>
          <p>{factionName(person.faction)}家・{ROLE_LABELS[person.role] ?? person.role}・{person.alive ? '生存' : '死亡'}</p>
          <p className="note">{person.tuning_note}</p>
          {!draft && <button type="button" className="gold" onClick={() => setDraft({ ...current })}>手入れする</button>}
        </div>
      </header>

      {draft && run.config.amplitude === 0 && (
        <div className="notice" role="status">
          <p>現在のゆらぎは 0（史実固定）のため、能力値を変えても史実イベントの結果は変わりません</p>
          <button type="button" onClick={onRaiseAmplitude}>ゆらぎを 300 にして影響を確認</button>
          <button type="button" onClick={onOpenSettings}>世界線設定を開く</button>
        </div>
      )}

      <ul className="stats">
        {STAT_KEYS.map((key) => {
          const refs = statRefsFor(id, key);
          const value = shown[key];
          const diff = value - historical[key];
          return (
            <li key={key} className={crossed.has(key) ? 'crossed' : ''} data-stat={key}>
              <span className="stat-name">{STAT_LABELS[key]}</span>
              <span className={`stat-value ${value >= 80 ? 'high' : value >= 60 ? 'mid' : value < 40 ? 'low' : ''}`}>{value}</span>
              <span className="stat-bar"><i style={{ width: `${value}%` }} /></span>
              {diff !== 0 && <span className="diff">{diff > 0 ? `+${diff}` : diff}</span>}
              {refs.length
                ? <span className="badge linked" title={refs.map((r) => r.title).join('、')}>判定連動: {refs.map((r) => r.title).join('、')}</span>
                : <span className="badge">S0 未参照{draft ? '（記録・鑑賞用）' : ''}</span>}
              {draft && (
                <div className="stat-edit">
                  <input type="range" min="0" max="100" value={value} aria-label={`${STAT_LABELS[key]}スライダー`}
                    onChange={(e) => set(key, Number(e.target.value))} />
                  {[-10, -1, 1, 10].map((d) => (
                    <button key={d} type="button" onClick={() => set(key, value + d)}>{d > 0 ? `+${d}` : d}</button>
                  ))}
                  <input type="number" min="0" max="100" value={value} aria-label={`${STAT_LABELS[key]}の値`}
                    onChange={(e) => set(key, Number(e.target.value))} />
                </div>
              )}
            </li>
          );
        })}
      </ul>
      <p className="note">能力値は本作の解釈値です</p>

      {draft && (
        <section className="preview">
          <div className="row">
            {PRESETS.map((p) => <button key={p.label} type="button" onClick={() => setDraft(p.apply(shown))}>{p.label}</button>)}
            <button type="button" onClick={() => setDraft({ ...historical })}>史実値に戻す</button>
          </div>
          <h4>影響プレビュー</h4>
          {!dirty && <p className="note">変更はありません</p>}
          {dirty && preview && (
            <ul>
              {preview.crossings.map((c) => <li key={c.eventId + c.stat} className="crossing">{c.message}</li>)}
              {preview.diff.events.map((c) => (
                <li key={c.eventId}>{c.title}: {OUTCOME_LABELS[c.from]} → <b>{OUTCOME_LABELS[c.to]}</b></li>
              ))}
              {preview.crossings.length === 0 && preview.diff.events.length === 0 && <li>この世界線の史実イベントの結果は変わりません</li>}
            </ul>
          )}
          {!confirming && (
            <div className="row">
              <button type="button" className="vermilion" disabled={!dirty}
                onClick={() => (step.stepIndex === 0 ? commit(false) : setConfirming(true))}>確定する</button>
              <button type="button" onClick={() => setDraft(null)}>やめる</button>
            </div>
          )}
          {confirming && (
            <div className="notice">
              <p>この変更は初期値の変更です。世界を最初から育て直します</p>
              <button type="button" onClick={() => commit(true)}>現在の世界を標本保存してから育て直す</button>
              <button type="button" className="vermilion" onClick={() => commit(false)}>そのまま育て直す</button>
              <button type="button" onClick={() => setConfirming(false)}>戻る</button>
            </div>
          )}
        </section>
      )}

      <h4>関係</h4>
      <p>{relations.length ? relations.map((r) => `${r.between.map(factionName).join('・')}: ${kindLabel(r.kind)}`).join(' ／ ') : '特になし'}</p>

      <h4>関与する出来事</h4>
      <ul className="related">
        {related.slice(0, 3).map((e) => <li key={e.id}><span className="tag">{status(e)}</span> {e.title}</li>)}
        {related.length === 0 && <li className="note">S0 の出来事には直接の関与がありません</li>}
      </ul>

      {related.length > 0 && (
        <>
          <h4>生涯年表</h4>
          <table className="life">
            <thead><tr><th>史実</th><th>この世界</th></tr></thead>
            <tbody>
              {related.map((e) => {
                const r = results[e.id];
                const when = r ? yearMonth(r.monthIndex) : { year: e.date.year, month: e.date.month ?? 1 };
                return (
                  <tr key={e.id}>
                    <td>{eventDate(e, when.year, when.month)} {e.title}</td>
                    <td>{status(e)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </>
      )}
    </article>
  );
}
