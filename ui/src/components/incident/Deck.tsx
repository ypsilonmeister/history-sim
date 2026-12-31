import { incidentTitle, monthLabel } from '../../engine/integration/text.ts';
import { SPEEDS, type IncidentSimulation, type Speed } from '../../state/useIncidentSimulation.ts';

/** 各操作は DOM に1つだけ置き、画面ごとの配置は incident.css で切り替える。 */
export function IncidentDeck({ sim, onTool, onWhatIf }: { sim: IncidentSimulation; onTool: () => void; onWhatIf: () => void }) {
  const { run, viewMonth } = sim;
  const recent = run.chronicle.filter((i) => i.month_index <= viewMonth && i.kind !== 'intervention').at(-1);
  return (
    <footer className="deck">
      <div className="transport" role="group" aria-label="再生">
        <button type="button" onClick={() => sim.goTo(run.first - 1)}>最初へ</button>
        <button type="button" onClick={() => sim.goTo(viewMonth - 1)} disabled={viewMonth < run.first}>前の月</button>
        <button type="button" className="play" onClick={sim.togglePlay}>{sim.playing ? '一時停止' : '再生'}</button>
        <button type="button" onClick={sim.stepForward}
          disabled={viewMonth >= sim.reach}>次の月</button>
        <button type="button" onClick={() => sim.goTo(run.last)} disabled={sim.computing}>最後まで</button>
      </div>
      <div className="iv-deck-row">
        <input type="range" aria-label="表示月" min={run.first - 1} max={run.last} value={viewMonth}
          aria-valuetext={sim.dateLabel} onChange={(e) => sim.goTo(Number(e.target.value))} />
        <select aria-label="再生速度" value={sim.speed} onChange={(e) => sim.setSpeed(e.target.value as Speed)}>
          {Object.keys(SPEEDS).map((s) => <option key={s}>{s}</option>)}
        </select>
        <button type="button" onClick={onWhatIf} disabled={sim.computing}>もしも</button>
        <button type="button" className="gold" disabled={sim.targetMonth === null} onClick={onTool}>手入れ</button>
      </div>
      {sim.computing && (
        <p className="iv-progress" role="status">
          <progress aria-label="計算の進み具合" value={sim.reach - run.first + 1} max={run.last - run.first + 1} />
          <span>{sim.reach < run.first ? '歴史を計算しています…' : `${Math.floor((sim.reach - 1) / 12)}年まで計算済み`}</span>
        </p>
      )}
      {!sim.computing && sim.targetMonth === null && (
        <p className="note">最終月のため新規の手入れはできません（前の月へ戻して投入してください）</p>
      )}
      <p className="ticker">
        {recent ? `${monthLabel(recent.month_index)}｜${incidentTitle(recent, run.state)}`
          : `${monthLabel(run.first)} 開始前｜再生を押すと世界が動き出します`}
      </p>
    </footer>
  );
}
