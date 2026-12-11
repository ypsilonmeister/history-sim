import { incidentTitle, monthLabel } from '../../engine/integration/text.ts';
import { SPEEDS, type IncidentSimulation, type Speed } from '../../state/useIncidentSimulation.ts';

/** 各操作は DOM に1つだけ置き、画面ごとの配置は incident.css で切り替える。 */
export function IncidentDeck({ sim, onTool }: { sim: IncidentSimulation; onTool: () => void }) {
  const { run, viewMonth } = sim;
  const holdAtEnd = sim.successionPending && viewMonth === run.last;
  const recent = run.chronicle.filter((i) => i.month_index <= viewMonth && i.kind !== 'intervention').at(-1);
  return (
    <footer className="deck">
      <div className="transport" role="group" aria-label="再生">
        <button type="button" onClick={() => sim.goTo(run.first - 1)}>最初へ</button>
        <button type="button" onClick={() => sim.goTo(viewMonth - 1)} disabled={viewMonth < run.first}>前の月</button>
        <button type="button" className="play" onClick={sim.togglePlay} disabled={holdAtEnd}>{sim.playing ? '一時停止' : '再生'}</button>
        <button type="button" onClick={sim.stepForward}
          disabled={viewMonth >= run.last || sim.successionPending}>次の月</button>
        <button type="button" onClick={() => sim.goTo(run.last)} disabled={holdAtEnd}>最後まで</button>
      </div>
      <div className="iv-deck-row">
        <input type="range" aria-label="表示月" min={run.first - 1} max={run.last} value={viewMonth}
          aria-valuetext={sim.dateLabel} onChange={(e) => sim.goTo(Number(e.target.value))} />
        <select aria-label="再生速度" value={sim.speed} onChange={(e) => sim.setSpeed(e.target.value as Speed)}>
          {Object.keys(SPEEDS).map((s) => <option key={s}>{s}</option>)}
        </select>
        <button type="button" className="gold" disabled={sim.targetMonth === null} onClick={onTool}>手入れ</button>
      </div>
      {sim.targetMonth === null && (
        <p className="note">最終月のため新規の手入れはできません（前の月へ戻して投入してください）</p>
      )}
      <p className="ticker">
        {recent ? `${monthLabel(recent.month_index)}｜${incidentTitle(recent, run.state)}`
          : `${monthLabel(run.first)} 開始前｜再生を押すと世界が動き出します`}
      </p>
    </footer>
  );
}
