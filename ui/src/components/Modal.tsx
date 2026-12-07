import { useEffect, useId, useRef, type ReactNode } from 'react';

/** ネイティブ <dialog> のモーダル。Esc・フォーカス管理はブラウザに任せる。 */
export function Modal({ title, onClose, children, className = '' }:
  { title: string; onClose: () => void; children: ReactNode; className?: string }) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  useEffect(() => {
    const d = ref.current!;
    if (!d.open) d.showModal();
  }, []);
  return (
    <dialog ref={ref} className={`modal ${className}`} aria-labelledby={id} onClose={onClose}>
      <header className="modal-head">
        <h1 id={id}>{title}</h1>
        <button type="button" onClick={() => ref.current?.close()}>閉じる</button>
      </header>
      <div className="modal-body">{children}</div>
    </dialog>
  );
}
