import { factionFullLabel, factionLabel, monthLabel, regionLabel } from '../engine/integration/text.ts';
import type { WorldLookup } from '../data/worldDef.ts';
import { namesOf, type IncidentSpecimen } from '../state/specimens';
import { Modal } from './Modal';
import { staleVersions } from './WorldCompareModal';

/** 発生型の標本カード。 */
export function IncidentSpecimenBoxModal({ specimens, persistent, lookup, loading, onRestore, onCompare, onDelete, onClose }: {
  specimens: IncidentSpecimen[]; persistent: boolean; lookup: WorldLookup; loading: boolean;
  onRestore: (s: IncidentSpecimen) => void; onCompare: (s: IncidentSpecimen) => void;
  onDelete: (id: string) => void; onClose: () => void;
}) {
  return (
    <Modal title="標本箱" onClose={onClose}>
      {!persistent && <p className="notice warning">この環境では保存できないため、標本はページを閉じると消えます</p>}
      {specimens.length === 0 && <p>まだ標本はありません</p>}
      {loading && <p role="status">読み込んでいます…</p>}
      <div className="specimens">
        {!loading && specimens.map((s) => {
          const names = namesOf(s, lookup);
          // 読み込めなかった世界は勢力名を引けないので、勢力名が要る行を出さない
          const named = lookup(s.replay.worldId).status !== 'unavailable';
          const people = Object.values(s.finalSummary.personStatuses);
          const extinct = Object.entries(s.finalSummary.factionStatuses).filter(([, f]) => !f.exists);
          return (
            <article key={s.id} className="paper">
              <h2>{s.title}</h2>
              <p className="note">{new Date(s.savedAt).toLocaleString('ja-JP')}</p>
              <div className="row">
                <button type="button" className="gold" onClick={() => onRestore(s)}>この条件で再実行</button>
                <button type="button" onClick={() => onCompare(s)}>比較</button>
                <button type="button" onClick={() => onDelete(s.id)}>削除</button>
              </div>
              {staleVersions(s, lookup).map((w) => <p key={w} className="note">⚠ {w}</p>)}
              <h3>命名された史実名</h3>
              <ul>
                {s.namedEvents.length === 0 && <li>なし</li>}
                {s.namedEvents.map((e, i) => (
                  <li key={i}>{monthLabel(e.monthIndex)} {e.displayName}
                    {e.resolutionState !== 'accepted' && `（${e.resolutionState === 'contested' ? '競合' : '判定保留'}）`}</li>
                ))}
              </ul>
              <details>
                <summary>命名されなかった大事件 {s.unnamedMajorIncidents.length} 件</summary>
                <ul>{s.unnamedMajorIncidents.map((i) => <li key={i.matchKey}>{monthLabel(i.monthIndex)} {i.summary}</li>)}</ul>
              </details>
              <h3>手入れの記録</h3>
              <ul>
                {s.interventionLogs.length === 0 && <li>なし</li>}
                {s.interventionLogs.map((l, i) => <li key={i}>{l.label}</li>)}
              </ul>
              <details>
                <summary>最終勢力図と生死・断絶</summary>
                {named && <p>{Object.entries(s.finalSummary.regionControllers).map(([r, f]) => `${regionLabel(r)}=${factionLabel(f, names)}`).join('、')}</p>}
                <p>生存: {people.filter((p) => p.alive).map((p) => p.name).join('、') || 'なし'}</p>
                <p>死亡: {people.filter((p) => !p.alive).map((p) => p.name).join('、') || 'なし'}</p>
                {named && <p>断絶: {extinct.map(([f]) => factionFullLabel(f, names)).join('、') || 'なし'}</p>}
              </details>
            </article>
          );
        })}
      </div>
    </Modal>
  );
}
