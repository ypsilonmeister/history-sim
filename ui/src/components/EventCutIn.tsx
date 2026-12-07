import { useEffect } from 'react';
import { EVENT_BY_ID } from '../engine/pack';
import { LEGEND_EVENTS, rankOf, regionName, factionName, REVERSED_TEXT } from '../data/metadata';
import { eventDate } from '../data/calendar';
import type { TimelineStep } from '../engine/types';
import { PortraitFrame } from './PortraitFrame';

const duration = { S: 2400, A: 1800, B: 1000, C: 800 };

/** 和睦・城陥落・人物死亡などのカットイン（旗交換と死亡表示は分けて出す） */
export function EventCutIn({ step, onDone }: { step: TimelineStep; onDone: () => void }) {
  const entry = step.entry!;
  const ev = EVENT_BY_ID[entry.event_id!];
  const rank = rankOf(ev.id);
  useEffect(() => {
    const timer = setTimeout(onDone, duration[rank]);
    return () => clearTimeout(timer);
  }, [step.stepIndex, rank, onDone]);
  const reversed = entry.outcome === 'reversed';
  return (
    <div className={`cutin rank-${rank} ${entry.outcome}`} role="status" onClick={onDone}>
      <div className="cutin-panel">
        <small>{eventDate(ev, step.year, step.month)}{LEGEND_EVENTS.has(ev.id) && '・伝承'}</small>
        <h2>{ev.title}</h2>
        {reversed && <p className="seal vermilion">{REVERSED_TEXT}</p>}
        {step.relationChanges.some((r) => r.type === 'add' && r.kind === 'peace') && (
          <p className="seal green">和睦成立</p>
        )}
        {step.regionChanges.length > 0 && (
          <ul className="cutin-list">
            {step.regionChanges.map((c) => (
              <li key={c.region}>🏯 {regionName(c.region)}: {factionName(c.from)} → <b>{factionName(c.to)}</b></li>
            ))}
          </ul>
        )}
        {step.personDeaths.length > 0 && (
          <div className="cutin-people">
            {step.personDeaths.map((id) => (
              <figure key={id}>
                <PortraitFrame id={id} person={step.state.persons[id]} size={72} />
                <figcaption>{step.state.persons[id].name}</figcaption>
              </figure>
            ))}
          </div>
        )}
        {step.successions.map((s) => (
          <p key={s.faction}>家督: {step.state.persons[s.from]?.name} → <b>{step.state.persons[s.to].name}</b></p>
        ))}
        <button type="button" onClick={onDone}>飛ばす</button>
      </div>
    </div>
  );
}
