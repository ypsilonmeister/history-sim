import { useEffect, useState } from 'react';
import { REVERSED_TEXT } from '../data/metadata';
import type { ChronicleEntry } from '../engine/types';
import { PortraitFrame } from './PortraitFrame';
import type { Person } from '../engine/types';

export const PHASES = ['予兆', '接近', '豪雨', '突撃', '戦死', 'タイトル'] as const;
const DURATION = [1100, 1100, 1100, 900, 1300, 1800];

export function okehazamaTitle(entry: ChronicleEntry) {
  if (entry.outcome === 'fallback') {
    return { title: '桶狭間ならざる戦い', sub: `尾張国境での野戦・代替形 — ${entry.fiction_note}` };
  }
  if (entry.outcome === 'reversed') {
    return { title: '桶狭間・反転', sub: `${REVERSED_TEXT}（今川義元は生存）` };
  }
  return { title: '桶狭間', sub: '今川義元、戦場に斃れる' };
}

const CAPTIONS: Record<string, string> = {
  予兆: '東海道の軍勢が大高・鳴海へ迫る',
  接近: '雨雲が尾張南部を覆う',
  豪雨: '激しい雨が視界を奪う',
  突撃: '織田勢、桶狭間の斜面へ',
};

/** 6段階の専用演出。史実どおりでない場合は「戦死」を出さない。phase は地図側の状態切替にも使う。 */
export function OkehazamaStage({ entry, yoshimoto, reducedMotion, short, onPhase, onDone }: {
  entry: ChronicleEntry; yoshimoto: Person; reducedMotion: boolean; short: boolean;
  onPhase: (phase: number) => void; onDone: () => void;
}) {
  const [phase, setPhase] = useState(reducedMotion || short ? 5 : 0);
  const fired = entry.outcome === 'fired';
  useEffect(() => {
    onPhase(phase);
    const timer = setTimeout(() => {
      if (phase >= 5) onDone();
      else setPhase(phase === 3 && !fired ? 5 : phase + 1);
    }, DURATION[phase]);
    return () => clearTimeout(timer);
  }, [phase, fired, onPhase, onDone]);

  const { title, sub } = okehazamaTitle(entry);
  const name = PHASES[phase];
  return (
    <div className={`stage phase-${phase} ${entry.outcome}`} data-phase={name} onClick={onDone}>
      {(phase === 1 || phase === 2 || phase === 3) && <div className="stage-cloud" aria-hidden="true" />}
      {(phase === 2 || phase === 3) && <div className="stage-rain" aria-hidden="true" />}
      {phase === 3 && <div className="stage-flash" aria-hidden="true" />}
      <div className="stage-caption" role="status">
        {phase < 4 && <p><b>{name}</b> {CAPTIONS[name]}</p>}
        {phase === 4 && (
          <div className="stage-death">
            <PortraitFrame id="imagawa-yoshimoto" person={{ ...yoshimoto, alive: false }} size={110} />
            <p><b>戦死</b> 今川義元 — 今川勢は東へ退く</p>
          </div>
        )}
        {phase === 5 && (
          <div className="stage-title">
            <h2>{title}</h2>
            <p>{sub}</p>
          </div>
        )}
      </div>
      <button type="button" className="stage-skip" onClick={onDone}>演出を飛ばす</button>
    </div>
  );
}
