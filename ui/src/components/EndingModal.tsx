import { EVENT_BY_ID, INITIAL_STATE } from '../engine/pack';
import { divergenceAt } from '../engine/timeline';
import { LAYER_LABELS, OUTCOME_LABELS } from '../data/metadata';
import type { Simulation } from '../state/useSimulation';
import { topDivergences } from '../state/specimens';
import { Modal } from './Modal';
import { ALL_LAYERS, FULL_VIEW, StrategicMap } from './StrategicMap';

export function EndingModal({ sim, onSave, savedNote, onSettings, onSpecimens }: {
  sim: Simulation; onSave: () => void; savedNote: string; onSettings: () => void; onSpecimens: () => void;
}) {
  const { run, baseline, last } = sim;
  const step = run.steps[last];
  const top = topDivergences(run);
  const end = step.state.persons;
  const historical = baseline.months[31].state.persons;
  const changed = Object.keys(end).filter((id) => end[id].alive !== historical[id].alive);
  return (
    <Modal title="世界線の結び — 永禄五年 十二月" onClose={sim.closeEnding} className="ending">
      <div className="ending-map">
        <StrategicMap run={run} step={step} state={step.state} ghost={baseline.months[31].state} ghostLevel="標準"
          diffOnly={false} layers={{ ...ALL_LAYERS, persons: false, pins: false }} view={FULL_VIEW} />
      </div>
      <h2>史実との大きな分岐</h2>
      {top.length === 0 && <p>史実どおりに結ばれました</p>}
      <ol>{top.map((r) => <li key={r.eventId}>{EVENT_BY_ID[r.eventId].title}: <b>{OUTCOME_LABELS[r.outcome]}</b></li>)}</ol>
      <h2>人物の生死の変化</h2>
      <p>{changed.length ? changed.map((id) => `${INITIAL_STATE.persons[id].name}（${end[id].alive ? '生存' : '死亡'}）`).join('、') : '史実と同じです'}</p>
      <h2>層別乖離</h2>
      <p>{divergenceAt(run, baseline, last).map((d) => `${d.layer} ${LAYER_LABELS[d.layer]} ${d.diverged.length}/${d.total}`).join(' ｜ ')}</p>
      <h2>使った手入れ</h2>
      <p>{run.config.interventions.length
        ? run.config.interventions.map((iv) => <span key={iv.id} className="tag">{iv.label}</span>) : 'なし'}</p>
      <div className="row">
        <button type="button" className="gold" onClick={onSave}>{savedNote || '標本保存'}</button>
        <button type="button" onClick={() => { sim.closeEnding(); sim.goTo(0); sim.setPlaying(true); }}>最初から再生</button>
        <button type="button" onClick={onSettings}>条件を変える</button>
        <button type="button" onClick={onSpecimens}>標本箱</button>
      </div>
    </Modal>
  );
}
