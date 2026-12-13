import { useEffect } from 'react';
import { portraitPerson, type CutInCard } from '../../adapter/incidentView.ts';
import type { State } from '../../engine/incident/index.ts';
import { monthLabel, regionLabel } from '../../engine/integration/text.ts';
import { PortraitFrame } from '../PortraitFrame';

const DURATION = { exact: 2400, partial: 3200, unnamed: 1200 };

/** 命名された大事件は全面、無名の大事件は下帯。地図の上にだけ重ねる。 */
export function IncidentCutIn({ card, state, onDone, focused }: { focused: boolean; card: CutInCard; state: State; onDone: () => void }) {
  useEffect(() => {
    const timer = setTimeout(onDone, focused ? 3000 : DURATION[card.type]);
    return () => clearTimeout(timer);
  }, [card, onDone, focused]);
  return (
    <div className={`cutin iv-cutin ${card.type === 'unnamed' ? 'rank-B' : 'rank-S'}`} data-type={card.type} data-focused={focused || undefined}
      role="status" onClick={onDone}>
      <div className="cutin-panel">
        <small>{monthLabel(card.month)}{card.type !== 'unnamed' && card.region && `・${regionLabel(card.region)}`}</small>
        {card.type === 'unnamed' ? (
          <>
            <h2>無名の大事件</h2>
            <ul className="cutin-list">
              {card.events.map((e) => <li key={e.id}>{e.title}{e.note && <span className="tag">{e.note}</span>}</li>)}
            </ul>
          </>
        ) : (
          <>
            <p className={`seal ${card.type === 'exact' ? 'green' : 'vermilion'}`}>{card.type === 'exact' ? '史実名' : '部分一致'}</p>
            <h2>{card.title}</h2>
            {card.diffs.length > 0 && <ul className="cutin-list">{card.diffs.map((d) => <li key={d}>{d}</li>)}</ul>}
            <ul className="cutin-list note">{card.events.map((e, i) => <li key={i}>{e}</li>)}</ul>
            {card.fallen.length > 0 && (
              <div className="cutin-people">
                {card.fallen.filter((id) => state.persons[id]).map((id) => (
                  <figure key={id}>
                    <PortraitFrame person={portraitPerson(id, state.persons[id])} size={64} />
                    <figcaption>{state.persons[id].name}</figcaption>
                  </figure>
                ))}
              </div>
            )}
          </>
        )}
        {/* クリックは外側の onDone に届く。ここにも付けると1回で2枚飛ぶ */}
        <button type="button">飛ばす</button>
      </div>
    </div>
  );
}
