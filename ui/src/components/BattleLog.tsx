import { useEffect, useRef } from 'react';
import type { SimulationRun } from '../engine/types';
import { describeStep } from './entryText';

/** 戦況ログ。同月は束ね、再生中だけ末尾へ追従する。 */
export function BattleLog({ run, stepIndex, playing, onJump }: {
  run: SimulationRun; stepIndex: number; playing: boolean; onJump: (step: number) => void;
}) {
  const ref = useRef<HTMLOListElement>(null);
  const steps = run.steps.slice(0, stepIndex + 1).filter((s) => s.entry);
  useEffect(() => {
    if (playing && ref.current) ref.current.scrollTop = ref.current.scrollHeight;
  }, [stepIndex, playing]);
  return (
    <section className="log" aria-label="戦況ログ">
      <h2>戦況ログ</h2>
      <ol ref={ref}>
        {steps.length === 0 && <li className="log-empty">再生すると出来事がここに積み上がります</li>}
        {steps.map((s, i) => {
          const d = describeStep(s);
          return (
            <li key={s.stepIndex}>
              {(!steps[i - 1] || describeStep(steps[i - 1]).date !== d.date) && <div className="log-month">{d.date}</div>}
              <button type="button" className={`log-row tone-${d.tone}`} onClick={() => onJump(s.stepIndex)}>
                <span className="log-meta">{d.date}｜{d.place}｜{d.actor}</span>
                <span><b>{d.title}</b> <em>{d.result}</em></span>
              </button>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
