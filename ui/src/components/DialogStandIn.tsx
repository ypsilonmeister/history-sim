import { useLayoutEffect, useRef } from 'react';
import { Modal } from './Modal';

/** 画面のコードが届くまでの代わり。届いたら本物の画面に置き換わる。 */
export function DialogStandIn({ title, failed, onRetry, onClose }: {
  title: string; failed: boolean; onRetry: () => void; onClose: () => void;
}) {
  const body = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const dialog = body.current!.closest('dialog')!;
    // 先に閉じて、フォーカスを開いたボタンへ戻す。本物の画面を閉じたときの戻り先になる
    return () => dialog.close();
  }, []);
  /** close は後から届く。置き換わって外れたときと、開き直されたときは、利用者が閉じたのではない。 */
  const closed = () => {
    const dialog = body.current?.closest('dialog');
    if (dialog && !dialog.open) onClose();
  };
  return (
    <Modal title={title} onClose={closed}>
      <div ref={body}>
        {failed ? (
          <>
            <p role="alert">画面を読み込めませんでした。繰り返し失敗するときは、ページを再読み込みしてください</p>
            <button type="button" onClick={onRetry}>再試行</button>
          </>
        ) : <p role="status">読み込んでいます…</p>}
      </div>
    </Modal>
  );
}
