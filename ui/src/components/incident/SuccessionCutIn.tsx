import { portraitPerson } from '../../adapter/incidentView.ts';
import {
  authorityLines, contextLines, divergenceLines, eventLine, successionTitle, type SuccessionCutIn as Entry,
} from '../../adapter/successionView.ts';
import type { State } from '../../engine/incident/index.ts';
import { monthLabel, personLabel } from '../../engine/integration/text.ts';
import { PortraitFrame } from '../PortraitFrame';

export function SuccessionCutIn({ entry: { card, index, total }, state }: { entry: Entry; state: State }) {
  const abdication = card.kind === 'abdication';
  const event = eventLine(card.history);
  const diverged = divergenceLines(card, state);
  const people = abdication ? [card.predecessor, card.successor] : [card.successor];

  return (
    <>
      <small>
        {monthLabel(card.month)}の家督交替{total > 1 && ` ${total}件中${index}件目`}
      </small>
      <p className="seal vermilion">{abdication ? '生前譲渡' : '家督継承'}</p>
      <h2>{successionTitle(card, state)}</h2>
      <div className="cutin-people">
        {people.map((id) => (
          <figure key={id}>
            <PortraitFrame person={portraitPerson(id, state.persons[id])} size={abdication ? 96 : 72} />
            <figcaption>{abdication && (id === card.predecessor ? '前当主 ' : '新当主 ')}{personLabel(state, id)}</figcaption>
          </figure>
        ))}
      </div>
      <div className="iv-succession-authority">{authorityLines(card, state).map((l) => <p key={l}>{l}</p>)}</div>
      {contextLines(card, state).map((l) => <p key={l}>{l}</p>)}
      {event && <p className={card.history.event.type === 'unrecorded' ? 'history-unrecorded' : 'history-event'}>{event}</p>}
      {diverged && (
        <div className="history-diverged">
          <strong>{diverged.title}</strong>
          {diverged.lines.map((l) => <p key={l}>{l}</p>)}
        </div>
      )}
    </>
  );
}
