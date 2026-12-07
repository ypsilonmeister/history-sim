import { actionPoints, AP_CAP } from '../engine/tools';
import { CHALLENGES } from '../data/challenges';
import { monthLabel } from '../data/calendar';
import type { ToolKind } from '../engine/types';
import { SPEEDS, type Simulation } from '../state/useSimulation';
import { describeStep } from './entryText';
import { TOOLS } from './ToolDialog';

export function Playback({ sim }: { sim: Simulation }) {
  const { step } = sim;
  const value = sim.index === 0 ? 0 : step.monthPos + 1;
  return (
    <div className="playback">
      <div className="transport" role="group" aria-label="再生操作">
        <button type="button" onClick={() => sim.goTo(0)} aria-label="巻き戻し（開始前へ）">⏮</button>
        <button type="button" onClick={() => sim.stepMonth(-1)} aria-label="1か月戻る">⏪</button>
        <button type="button" className="play" onClick={sim.togglePlay} aria-label={sim.playing ? '一時停止' : '再生'}>
          {sim.playing ? '⏸' : '▶'}
        </button>
        <button type="button" onClick={() => sim.stepMonth(1)} aria-label="1か月進む">⏩</button>
        <select value={sim.speed} aria-label="再生速度" onChange={(e) => sim.setSpeed(e.target.value as typeof sim.speed)}>
          {SPEEDS.map((s) => <option key={s} value={s}>{s === 'watch' ? '見守り' : s}</option>)}
        </select>
      </div>
      <label className="month-slider">
        <input type="range" min="0" max="32" value={value} aria-label="月スライダー"
          aria-valuetext={value === 0 ? monthLabel(-1) : `${monthLabel(value - 1)}末`}
          onChange={(e) => sim.goTo(sim.monthEnd(Number(e.target.value) - 1))} />
        <span>{sim.index === 0 ? '開始前' : monthLabel(step.monthPos)}</span>
      </label>
    </div>
  );
}

export function Ticker({ sim }: { sim: Simulation }) {
  const recent = sim.run.steps.slice(0, sim.index + 1).reverse().find((s) => s.entry);
  const d = recent && describeStep(recent);
  return (
    <p className={`ticker tone-${d?.tone ?? 'pending'}`} role="status">
      {d ? `${d.date}｜${d.place}｜${d.title} — ${d.result}` : `${monthLabel(-1)}｜再生を押すと世界が動き出します`}
    </p>
  );
}

/** 手入れ道具・行動力・取り消し（PC は下部デッキ、スマホは下部シート内） */
export function ToolBar({ sim, onTool }: { sim: Simulation; onTool: (t: ToolKind) => void }) {
  const ap = actionPoints(sim.config.interventions, sim.step.monthPos);
  return (
    <>
      <div className="tools" role="group" aria-label="手入れ道具">
        {(Object.keys(TOOLS) as ToolKind[]).map((t) => (
          <button key={t} type="button" disabled={!ap.usable} title={ap.usable ? TOOLS[t].hint : ap.note} onClick={() => onTool(t)}>
            <span aria-hidden="true">{TOOLS[t].icon}</span>{TOOLS[t].name}
          </button>
        ))}
      </div>
      <div className="ap">
        <span>行動力 <b className="num">{ap.available}</b>/{ap.cap}</span>
        <span className="ap-gauge" aria-hidden="true">
          {Array.from({ length: AP_CAP }, (_, i) => <i key={i} className={i < ap.available ? 'on' : i < ap.cap ? 'spent' : ''} />)}
        </span>
        {ap.note && <small>{ap.note}</small>}
      </div>
      <button type="button" className="undo" disabled={sim.branches.length === 0} onClick={sim.undo} title="Ctrl+Z">
        ↩ 戻す{sim.branches.length > 0 && `（分岐 ${sim.branches.length}）`}
      </button>
    </>
  );
}

export function CommandDeck({ sim, onTool }: { sim: Simulation; onTool: (t: ToolKind) => void }) {
  const challenge = CHALLENGES.find((c) => !c.achieved(sim.run, sim.index));
  return (
    <footer className="deck">
      <Playback sim={sim} />
      <ToolBar sim={sim} onTool={onTool} />
      <small className="deck-challenge">{challenge ? `課題: ${challenge.title}` : '課題はすべて達成'}</small>
      <Ticker sim={sim} />
    </footer>
  );
}
