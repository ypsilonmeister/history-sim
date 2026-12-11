import { portraitPerson } from '../adapter/incidentView.ts';
import {
  authorityLines, contextLines, divergenceLines, eventLine, successionTitle, type SuccessionCard,
} from '../adapter/successionView.ts';
import type { State } from '../engine/incident/index.ts';
import { monthLabel, personLabel } from '../engine/integration/text.ts';
import { Modal } from './Modal';
import { PortraitFrame } from './PortraitFrame';

/** 呼び出し側は key={card.key} で作り直す（Modal はマウント時にだけ showModal する）。 */
export function SuccessionDialog({ card, state, count, onClose, onCloseMonth }: {
  card: SuccessionCard; state: State; count: { index: number; total: number; remaining: number };
  onClose: () => void; onCloseMonth: () => void;
}) {
  const abdication = card.kind === 'abdication';
  const event = eventLine(card.history);
  const diverged = divergenceLines(card, state);
  const people = abdication ? [card.predecessor, card.successor] : [card.successor];
  return (
    <Modal title={successionTitle(card, state)} onClose={onClose}
      className={`iv-succession${abdication ? ' abdication' : ''}`}>
      <p className="note">
        {monthLabel(card.month)}の家督交替{count.total > 1 && ` ${count.total}件中${count.index}件目`}
      </p>
      <p className="seal vermilion">{abdication ? '生前譲渡' : '家督継承'}</p>
      <div className="iv-succession-people">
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
      <div className="row">
        <button type="button" className="gold" onClick={onClose}>続ける</button>
        {count.remaining > 1 && <button type="button" onClick={onCloseMonth}>この月の残りを閉じる</button>}
      </div>
    </Modal>
  );
}
