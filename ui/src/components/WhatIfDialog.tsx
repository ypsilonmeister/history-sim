import { useRef, useState } from 'react';
import type { State } from '../engine/incident/index.ts';
import { monthLabel } from '../engine/integration/text.ts';
import { whatIfPresets, type WhatIfPreset } from '../state/whatIfPresets.ts';
import { Modal } from './Modal';
import './whatIf.css';

export function WhatIfDialog({ world, worldLabel, first, count, error, onApply, onClose }: {
  world: State; worldLabel: string; first: number; count: number; error?: string;
  onApply: (preset: WhatIfPreset) => boolean; onClose: () => void;
}) {
  const [pending, setPending] = useState<string | null>(null);
  const buttons = useRef(new Map<string, HTMLButtonElement>());
  const presets = whatIfPresets(world, first);
  const [failed, setFailed] = useState(false);
  const apply = (p: WhatIfPreset) => { if (!onApply(p)) setFailed(true); };
  return (
    <Modal title="もしも、歴史をひとつ変えたら" className="what-if" onClose={onClose}>
      <p>{worldLabel}｜開始月 {monthLabel(first)}</p>
      <p className="note">お題を選ぶと、開始月に手入れを入れて再計算します。変えるのは条件だけ。結末は決まっていません。</p>
      {failed && <p role="alert" className="notice warning">{error ?? '再計算できませんでした。元の世界線を保持しています。'}</p>}
      {!presets.length && <p>この世界で使えるお題はありません。「手入れ」から自分で条件を選べます。</p>}
      {presets.filter(p => !pending || pending === p.id).map(p => (
        <section key={p.id} className="what-if-card" aria-label={p.title}>
          <h2>{p.title}</h2>
          <p>{p.watch}</p>
          <p className="what-if-preview"><span>手入れ</span> {p.preview}</p>
          {pending ? (
            <>
              <p className="notice warning" role="alert">今の手入れ {count} 件を、このお題の {p.interventions.length} 件に置き換えます。シードと振幅などの設定は変わりません。</p>
              <div className="row">
                <button type="button" autoFocus onClick={() => {
                  setFailed(false);
                  setPending(null);
                  requestAnimationFrame(() => buttons.current.get(p.id)?.focus());
                }}>お題に戻る</button>
                <button type="button" className="gold" onClick={() => apply(p)}>置き換えて始める</button>
              </div>
            </>
          ) : (
            <button type="button" className="gold" aria-label={`「${p.title}」で始める`}
              ref={el => { if (el) buttons.current.set(p.id, el); else buttons.current.delete(p.id); }}
              onClick={() => {
                if (!count) { apply(p); return; }
                setFailed(false);
                setPending(p.id);
              }}>このお題で始める</button>
          )}
        </section>
      ))}
    </Modal>
  );
}
