import { eraMonth, monthLabel, season } from '../data/calendar';
import { factionName, LAYER_LABELS, MANDATORY } from '../data/metadata';
import { EVENT_BY_ID } from '../engine/pack';
import { eventResults, type LayerDivergence } from '../engine/timeline';
import type { Simulation } from '../state/useSimulation';
import { Crest } from './Crest';

export function TopHud({ sim, divergence, focus, onFocus, onLayer, onSettings, onSave, savedNote, onModeSwitch }: {
  sim: Simulation; divergence: LayerDivergence[]; focus: string; onFocus: (f: string) => void;
  onLayer: () => void; onSettings: () => void; onSave: () => void; savedNote: string; onModeSwitch?: () => void;
}) {
  const { step, config } = sim;
  const owned = Object.values(step.state.regions).filter((r) => r.controller === focus).length;
  const results = eventResults(sim.run);
  const omen = MANDATORY
    .map((id) => results[id])
    .find((r) => r && r.stepIndex > sim.index && r.monthIndex - step.monthIndex <= 3);
  return (
    <header className="hud">
      <div className="hud-date">
        <strong>{sim.index === 0 ? monthLabel(-1) : eraMonth(step.year, step.month)}</strong>
        <small>{step.year}・{season(step.month)}</small>
      </div>
      <div className="hud-faction">
        <Crest faction={focus} />
        <select value={focus} aria-label="注目勢力" onChange={(e) => onFocus(e.target.value)}>
          {Object.keys(step.state.factions).map((f) => <option key={f} value={f}>{factionName(f)}</option>)}
        </select>
        <span className="num">支配 {owned}</span>
      </div>
      <div className="hud-gauges" role="group" aria-label="史実からの層別乖離">
        {divergence.map((d) => (
          <button key={d.layer} type="button" onClick={onLayer}
            aria-label={`${d.layer} ${LAYER_LABELS[d.layer]}の乖離 ${d.diverged.length}/${d.total}件`}
            title={d.layer === 'L0' ? `構造量の差 ${(d.quantityDrift * 100).toFixed(1)}%` : undefined}>
            <span>{d.layer}</span>
            <span className="segments" aria-hidden="true">
              {d.total === 0
                ? <i className={d.quantityDrift > 0.001 ? 'on' : ''} />
                : Array.from({ length: d.total }, (_, i) => <i key={i} className={i < d.diverged.length ? 'on' : ''} />)}
            </span>
          </button>
        ))}
      </div>
      <button type="button" className="hud-seed" onClick={onSettings}>
        世界線 {config.worldSeed}-{config.rngSeed}｜ゆらぎ {config.amplitude}
      </button>
      {omen && <span className="omen">◆ 予兆: {EVENT_BY_ID[omen.eventId].title}</span>}
      <div className="hud-actions">
        <button type="button" data-keepmode aria-pressed={sim.mode === 'observe'}
          onClick={() => sim.setMode(sim.mode === 'observe' ? 'strategy' : 'observe')}>
          {sim.mode === 'observe' ? '戦略へ' : '観察へ'}
        </button>
        <button type="button" onClick={onSettings}>設定</button>
        <button type="button" onClick={onSave}>{savedNote || '標本保存'}</button>
        {onModeSwitch && <button type="button" onClick={onModeSwitch}>発生型へ</button>}
      </div>
    </header>
  );
}
