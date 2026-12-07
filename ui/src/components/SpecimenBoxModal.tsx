import type { Specimen } from '../state/specimens';
import { Modal } from './Modal';

export function SpecimenBoxModal({ specimens, onRestore, onDelete, onClose }: {
  specimens: Specimen[]; onRestore: (s: Specimen) => void; onDelete: (id: string) => void; onClose: () => void;
}) {
  return (
    <Modal title="標本箱" onClose={onClose}>
      {specimens.length === 0 && <p>まだ標本はありません</p>}
      <div className="specimens">
        {specimens.map((s) => (
          <article key={s.id} className="paper">
            <h2>{s.title}</h2>
            <p className="note">{new Date(s.savedAt).toLocaleString('ja-JP')}｜世界線 {s.config.worldSeed}-{s.config.rngSeed}｜ゆらぎ {s.config.amplitude}</p>
            <ul>{s.highlights.map((h) => <li key={h}>{h}</li>)}</ul>
            <p>没: {s.deaths.join('、') || 'なし'}</p>
            <p>手入れ: {s.tools.join(' ／ ') || 'なし'}</p>
            <div className="row">
              <button type="button" className="gold" onClick={() => onRestore(s)}>この条件で再開</button>
              <button type="button" onClick={() => onDelete(s.id)}>削除</button>
            </div>
          </article>
        ))}
      </div>
    </Modal>
  );
}
