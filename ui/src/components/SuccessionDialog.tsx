import { useId, useLayoutEffect, useRef } from 'react';
import { portraitPerson } from '../adapter/incidentView.ts';
import {
  authorityLines, contextLines, divergenceLines, eventLine, successionTitle, type SuccessionCard,
} from '../adapter/successionView.ts';
import type { State } from '../engine/incident/index.ts';
import { monthLabel, personLabel } from '../engine/integration/text.ts';
import { CutInFrame } from './incident/CutInFrame';
import { PortraitFrame } from './PortraitFrame';

export function SuccessionDialog({ card, state, count, onClose, onCloseMonth }: {
  card: SuccessionCard; state: State; count: { index: number; total: number; remaining: number };
  onClose: () => void; onCloseMonth: () => void;
}) {
  const abdication = card.kind === 'abdication';
  const event = eventLine(card.history);
  const diverged = divergenceLines(card, state);
  const people = abdication ? [card.predecessor, card.successor] : [card.successor];

  const titleId = useId();
  const host = useRef<HTMLDialogElement>(null);
  const next = useRef<HTMLButtonElement>(null);
  const previous = useRef<HTMLElement | null | undefined>(undefined);

  useLayoutEffect(() => {
    const dialog = host.current!;
    const play = dialog.closest('.iv-shell')?.querySelector<HTMLButtonElement>('.deck .play');
    if (previous.current === undefined) {
      const active = document.activeElement;
      previous.current = active instanceof HTMLElement && !dialog.contains(active) ? active : null;
    }
    if (!dialog.open) dialog.showModal();
    return () => {
      dialog.close();
      for (const target of [previous.current, play]) {
        const active = document.activeElement;
        if (active !== document.body && !dialog.contains(active)) break;
        if (target?.isConnected && !target.matches(':disabled') && !target.closest('[inert]')
          && target.checkVisibility({ visibilityProperty: true, opacityProperty: true })) {
          target.focus({ preventScroll: true });
        }
      }
    };
  }, []);

  useLayoutEffect(() => {
    next.current!.focus({ preventScroll: true });
    host.current!.querySelector('.cutin-panel')!.scrollTop = 0;
  }, [card.key]);

  return (
    <dialog ref={host} className="succession-host" aria-labelledby={titleId}
      onCancel={(e) => { e.preventDefault(); onClose(); }}
      onKeyDown={(e) => {
        // Esc が続くと cancel が取り消せなくなるため、キー入力の段階で処理する。
        if (e.key !== 'Escape') return;
        e.preventDefault();
        if (!e.repeat) onClose();
      }}
      onClose={({ currentTarget }) => {
        // 戻る操作などでブラウザが閉じても、未確認のカードがあれば表示を復元する。
        if (currentTarget.isConnected && !currentTarget.open) {
          currentTarget.showModal();
          next.current?.focus({ preventScroll: true });
        }
      }}>
      <CutInFrame key={card.key} rank="S" className={`iv-succession${abdication ? ' abdication' : ''}`}>
        <small>
          {monthLabel(card.month)}の家督交替{count.total > 1 && ` ${count.total}件中${count.index}件目`}
        </small>
        <p className="seal vermilion">{abdication ? '生前譲渡' : '家督継承'}</p>
        <h2 id={titleId}>{successionTitle(card, state)}</h2>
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
        <div className="row">
          <button ref={next} type="button" className="gold" onClick={onClose}>続ける</button>
          {count.remaining > 1 && <button type="button" onClick={onCloseMonth}>この月の残りを閉じる</button>}
        </div>
      </CutInFrame>
    </dialog>
  );
}
