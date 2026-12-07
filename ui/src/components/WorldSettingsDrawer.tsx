import { useState } from 'react';
import { monthLabel } from '../data/calendar';
import type { WorldConfig } from '../engine/types';
import type { Simulation } from '../state/useSimulation';
import { Modal } from './Modal';
import { InterventionList } from './RightPanel';
import { GHOST_LEVELS, type GhostLevel } from './StrategicMap';

export interface ViewSettings { ghost: GhostLevel; reducedMotion: boolean; shortCutIns: boolean }

export function WorldSettingsDrawer({ sim, settings, onSettings, onDelete, onSpecimens, onClose }: {
  sim: Simulation; settings: ViewSettings; onSettings: (s: ViewSettings) => void;
  onDelete: (id: string) => void; onSpecimens: () => void; onClose: () => void;
}) {
  // 編集する項目だけを持つ。全体を写すと、この画面で削除した手入れが切り替え時に復活する
  const [draft, setDraft] = useState<Pick<WorldConfig, 'worldSeed' | 'rngSeed' | 'amplitude' | 'pullbackRate'>>(() => {
    const { worldSeed, rngSeed, amplitude, pullbackRate } = sim.config;
    return { worldSeed, rngSeed, amplitude, pullbackRate };
  });
  const number = (key: 'worldSeed' | 'rngSeed' | 'amplitude', label: string, max: number) => (
    <label>{label}
      <input type="number" min="0" max={max} step="1" value={draft[key]}
        onChange={(e) => setDraft({ ...draft, [key]: Math.max(0, Math.min(max, Math.trunc(Number(e.target.value)) || 0)) })} />
    </label>
  );
  const dirty = draft.worldSeed !== sim.config.worldSeed || draft.rngSeed !== sim.config.rngSeed
    || draft.amplitude !== sim.config.amplitude || draft.pullbackRate !== sim.config.pullbackRate;
  return (
    <Modal title="世界線の設定" onClose={onClose} className="side">
      <section className="form">
        {number('worldSeed', '史実シード', 999999)}
        {number('rngSeed', '生成シード', 999999)}
        {number('amplitude', 'ゆらぎ（0=史実固定〜1000）', 1000)}
        <label>引き戻し率
          <select value={draft.pullbackRate ?? 'default'}
            onChange={(e) => setDraft({ ...draft, pullbackRate: e.target.value === 'default' ? null : Number(e.target.value) })}>
            <option value="default">層ごとの既定値</option>
            <option value="0">引き戻さない</option>
            <option value="0.3">強く引き戻す</option>
          </select>
        </label>
        <button type="button" className="vermilion" disabled={!dirty}
          onClick={() => { sim.commit({ ...sim.config, ...draft }, '世界線設定の変更'); onClose(); }}>世界線を切り替える</button>
      </section>
      <section className="form">
        <h2>表示</h2>
        <label>史実ゴースト
          <select value={settings.ghost} onChange={(e) => onSettings({ ...settings, ghost: e.target.value as GhostLevel })}>
            {Object.keys(GHOST_LEVELS).map((g) => <option key={g}>{g}</option>)}
          </select>
        </label>
        <label><input type="checkbox" checked={settings.reducedMotion}
          onChange={(e) => onSettings({ ...settings, reducedMotion: e.target.checked })} /> モーションを軽減する</label>
        <label><input type="checkbox" checked={settings.shortCutIns}
          onChange={(e) => onSettings({ ...settings, shortCutIns: e.target.checked })} /> 一度見た専用演出は短縮する</label>
      </section>
      <h2>適用中の手入れ</h2>
      <InterventionList run={sim.run} onDelete={onDelete} />
      <h2>分岐履歴</h2>
      <ul className="interventions">
        {sim.branches.map((b) => (
          <li key={b.id}>
            <span>「{b.label}」の前の世界（{b.stepIndex === 0 ? '開始前' : monthLabel(b.monthPos)}）</span>
            <button type="button" onClick={() => { sim.restore(b); onClose(); }}>この世界へ戻る</button>
          </li>
        ))}
        {sim.branches.length === 0 && <li className="note">まだ分岐はありません</li>}
      </ul>
      <button type="button" onClick={onSpecimens}>標本箱を開く</button>
    </Modal>
  );
}
