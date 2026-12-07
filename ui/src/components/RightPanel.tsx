import { EVENTS, EVENT_BY_ID } from '../engine/pack';
import { eventResults, type LayerDivergence } from '../engine/timeline';
import { actionPoints, relationViolations, violationText } from '../engine/tools';
import { CHALLENGES } from '../data/challenges';
import { monthLabel } from '../data/calendar';
import { CASTLES, EVENT_GEO } from '../data/geography';
import {
  factionName, kindLabel, LAYER_LABELS, OUTCOME_LABELS, regionName, ROLE_LABELS,
} from '../data/metadata';
import type { SimState, SimulationRun, TimelineStep } from '../engine/types';
import { Crest } from './Crest';
import { DualChronicle } from './DualChronicle';
import { describeStep } from './entryText';
import { PersonInspector, type StatCommit } from './PersonInspector';
import type { Selection } from './StrategicMap';

export const TABS = ['戦況', '人物', '勢力', '地域・城', '年代記'] as const;
export type Tab = (typeof TABS)[number];

interface Props {
  tab: Tab;
  onTab: (t: Tab) => void;
  run: SimulationRun;
  step: TimelineStep;
  ghost: SimState;
  divergence: LayerDivergence[];
  selection: Selection;
  onSelect: (s: Selection) => void;
  onJump: (step: number) => void;
  onDelete: (interventionId: string) => void;
  onWater: () => void;
  onPreview: (events: string[]) => void;
  onStatCommit: (c: StatCommit) => void;
  onRaiseAmplitude: () => void;
  onOpenSettings: () => void;
}

export function InterventionList({ run, onDelete }: { run: SimulationRun; onDelete: (id: string) => void }) {
  if (run.config.interventions.length === 0) return <p className="note">適用中の手入れはありません</p>;
  return (
    <ul className="interventions">
      {run.config.interventions.map((iv) => (
        <li key={iv.id}>
          <span>{monthLabel(iv.monthPos)} {iv.label}</span>
          <button type="button" onClick={() => onDelete(iv.id)}>削除</button>
        </li>
      ))}
    </ul>
  );
}

function Status(p: Props) {
  const results = eventResults(p.run);
  const month = p.step.monthPos;
  const upcoming = EVENTS.filter((e) => (results[e.id]?.stepIndex ?? -1) > p.step.stepIndex).slice(0, 3);
  const violations = relationViolations(p.run);
  return (
    <div>
      <h3>{monthLabel(month)}の戦況</h3>
      {violations.map((v) => <p key={violationText(v)} className="notice warning">⚠ {violationText(v)}（手入れを見直してください）</p>)}
      <h4>これから</h4>
      <ul>{upcoming.map((e) => <li key={e.id}>{e.title}</li>)}</ul>
      <h4>史実との乖離</h4>
      {p.divergence.every((d) => d.diverged.length === 0) && <p className="note">ここまで史実どおりです</p>}
      {p.divergence.filter((d) => d.diverged.length > 0).map((d) => (
        <section key={d.layer}>
          <b>{d.layer} {LAYER_LABELS[d.layer]}（{d.diverged.length}/{d.total}）</b>
          <ul>
            {d.diverged.map((r) => (
              <li key={r.eventId}>
                <button type="button" className="link" onClick={() => p.onJump(r.stepIndex)}>
                  <span className="tag">{OUTCOME_LABELS[r.outcome]}</span> {EVENT_BY_ID[r.eventId].title}
                </button>
              </li>
            ))}
          </ul>
        </section>
      ))}
      <h4>適用中の手入れ</h4>
      <InterventionList run={p.run} onDelete={p.onDelete} />
      <h4>観察課題</h4>
      <ul>
        {CHALLENGES.map((c) => {
          const done = c.achieved(p.run, p.step.stepIndex);
          return <li key={c.id} className={done ? 'done' : ''}>{done ? '✔' : '○'} {c.title} <span className="note">{c.hint}</span></li>;
        })}
      </ul>
    </div>
  );
}

function People(p: Props) {
  const selected = p.selection?.kind === 'person' ? p.selection.id : 'oda-nobunaga';
  return (
    <div>
      <div className="roster" role="group" aria-label="人物一覧">
        {Object.entries(p.step.state.persons).map(([id, person]) => (
          <button key={id} type="button" aria-pressed={id === selected} className={person.alive ? '' : 'dead'}
            onClick={() => p.onSelect({ kind: 'person', id })}>
            <Crest faction={person.faction} size={16} /> {person.name}
          </button>
        ))}
      </div>
      <PersonInspector key={selected} id={selected} run={p.run} step={p.step} onPreview={p.onPreview}
        onCommit={p.onStatCommit} onRaiseAmplitude={p.onRaiseAmplitude} onOpenSettings={p.onOpenSettings} />
    </div>
  );
}

function Factions(p: Props) {
  const { state } = p.step;
  return (
    <div>
      {Object.entries(state.factions).map(([id, f]) => {
        const owned = Object.keys(state.regions).filter((r) => state.regions[r].controller === id);
        const quantity = state.quantities[`${id}.strength`];
        return (
          <section key={id} className={`paper${p.selection?.id === id ? ' focus' : ''}`}>
            <h3><Crest faction={id} /> {factionName(id)}家</h3>
            <p>当主: <button type="button" className="link" onClick={() => p.onSelect({ kind: 'person', id: f.head })}>{state.persons[f.head].name}</button>
              （{ROLE_LABELS[state.persons[f.head].role]}{state.persons[f.head].alive ? '' : '・死亡'}）</p>
            <p>支配 {owned.length}: {owned.map(regionName).join('、') || 'なし'}</p>
            {quantity && <p>戦力指数（モデル値）: <span className="num">{quantity.value.toFixed(1)}</span></p>}
            <p>{state.relations.filter((r) => r.between.includes(id)).map((r) => `${r.between.filter((x) => x !== id).map(factionName)}と${kindLabel(r.kind)}`).join(' ／ ') || '関係なし'}</p>
          </section>
        );
      })}
    </div>
  );
}

function Regions(p: Props) {
  const selected = p.selection?.kind === 'region' ? p.selection.id : 'owari';
  const results = eventResults(p.run);
  const controller = p.step.state.regions[selected].controller;
  const ap = actionPoints(p.run.config.interventions, p.step.monthPos);
  const history = p.run.steps.slice(0, p.step.stepIndex + 1)
    .flatMap((s) => s.regionChanges.filter((c) => c.region === selected).map((c) => ({ ...c, step: s })));
  const related = EVENTS.filter((e) => [...e.preconditions, ...e.effects].some((i) => 'region' in i && i.region === selected)
    || EVENT_GEO[e.id]?.at === selected);
  return (
    <div>
      <select value={selected} aria-label="地域・城を選ぶ" onChange={(e) => p.onSelect({ kind: 'region', id: e.target.value })}>
        {CASTLES.map((c) => <option key={c.id} value={c.id}>{regionName(c.id)}</option>)}
      </select>
      <section className="paper">
        <h3><Crest faction={controller} /> {regionName(selected)}</h3>
        <p>支配: {factionName(controller)}家{p.ghost.regions[selected].controller !== controller && `（史実では${factionName(p.ghost.regions[selected].controller)}家）`}</p>
        <p className="note">{p.step.state.regions[selected].note}</p>
        <button type="button" className="gold" disabled={!ap.usable} title={ap.usable ? undefined : ap.note}
          onClick={p.onWater}>ここに水やりする</button>
      </section>
      <h4>支配の移り変わり</h4>
      <ul>
        {history.map((h) => <li key={h.step.stepIndex}>{describeStep(h.step).date}: {factionName(h.from)} → {factionName(h.to)}</li>)}
        {history.length === 0 && <li className="note">変化はありません</li>}
      </ul>
      <h4>関わる出来事</h4>
      <ul>
        {related.map((e) => (
          <li key={e.id}>
            <button type="button" className="link" onClick={() => p.onSelect({ kind: 'event', id: e.id })}>{e.title}</button>
            {results[e.id] && results[e.id].stepIndex <= p.step.stepIndex && <span className="tag">{OUTCOME_LABELS[results[e.id].outcome]}</span>}
          </li>
        ))}
      </ul>
    </div>
  );
}

export function RightPanel(p: Props) {
  return (
    <section className="panel" aria-label="情報パネル">
      <div className="tabs" role="tablist">
        {TABS.map((t) => (
          <button key={t} type="button" role="tab" aria-selected={p.tab === t} onClick={() => p.onTab(t)}>{t}</button>
        ))}
      </div>
      <div className="panel-body" role="tabpanel" aria-label={p.tab}>
        {p.tab === '戦況' && <Status {...p} />}
        {p.tab === '人物' && <People {...p} />}
        {p.tab === '勢力' && <Factions {...p} />}
        {p.tab === '地域・城' && <Regions {...p} />}
        {p.tab === '年代記' && (
          <DualChronicle run={p.run} stepIndex={p.step.stepIndex} onJump={p.onJump}
            focus={p.selection?.kind === 'event' ? p.selection.id : undefined} />
        )}
      </div>
    </section>
  );
}
