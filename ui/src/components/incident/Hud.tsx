import { eraMonth, season } from '../../data/calendar';
import { factionLabel } from '../../engine/integration/text.ts';
import type { IncidentSimulation } from '../../state/useIncidentSimulation.ts';
import { Crest } from '../Crest';

export function IncidentHud({
  sim, focus, onFocus, observing, onObserve, specimenCount, savedNote, onSave, onSpecimens, onCompare, onSettings,
}: {
  sim: IncidentSimulation; focus: string; onFocus: (f: string) => void; observing: boolean; onObserve: () => void;
  specimenCount: number; savedNote: string; onSave: () => void; onSpecimens: () => void; onCompare: () => void;
  onSettings: () => void;
}) {
  const { state, viewMonth, settings } = sim;
  // 開始前は最初の月の和暦を添える
  const month = Math.max(sim.run.first, viewMonth);
  const year = Math.floor((month - 1) / 12);
  const inYear = ((month - 1) % 12) + 1;
  const owned = Object.values(state.regions).filter((r) => r.controller === focus).length;
  const was = sim.baselineState.factions;
  const heads = Object.entries(state.factions).filter(([id, f]) => f.exists && was[id]?.exists && was[id].head !== f.head).length;
  const lands = sim.changed.regions.length;
  return (
    <header className="hud">
      <div className="hud-date">
        <strong className="iv-date num">{sim.dateLabel}</strong>
        <small className="iv-era">{eraMonth(year, inYear)}・{season(inYear)}</small>
      </div>
      <div className="hud-faction">
        <Crest faction={focus} label={factionLabel(focus, state)} />
        <select value={focus} aria-label="注目勢力" onChange={(e) => onFocus(e.target.value)}>
          {Object.keys(state.factions).map((f) => <option key={f} value={f}>{factionLabel(f, state)}</option>)}
        </select>
        <span className="num">支配 {owned}</span>
      </div>
      <span className="iv-diffcount num" title="表示月の時点で、手を入れない場合と違う当主と地域の数">
        違い 当主{heads}・地域{lands}
      </span>
      <span className="hud-seed num">世界線 {settings.worldSeed}｜振幅 {settings.amplitude}</span>
      <div className="hud-actions">
        <button type="button" onClick={onSave} title={savedNote || undefined} disabled={sim.computing}>
          {savedNote.replace(/（.*）/, '') || '標本保存'}
        </button>
        <button type="button" onClick={onSpecimens} disabled={sim.computing}>標本箱（{specimenCount}）</button>
        <button type="button" onClick={onCompare} disabled={sim.computing}>比較</button>
        <button type="button" aria-pressed={observing} onClick={onObserve}>{observing ? '戦略へ' : '観察へ'}</button>
        <button type="button" onClick={onSettings} disabled={sim.computing}>設定</button>
      </div>
    </header>
  );
}
