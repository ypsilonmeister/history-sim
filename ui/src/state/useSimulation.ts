/** 再生ループ・世界線履歴・演出の待ち合わせ・観察モードの自動遷移。 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { baselineRun, DEFAULT_CONFIG, runSimulation } from '../engine/timeline';
import type { SimulationRun, TimelineStep, WorldConfig } from '../engine/types';
import { rankOf } from '../data/metadata';
import { commitWorld, createHistory, undoWorld, type WorldBranch } from './worlds';

export type Speed = '0.5x' | '1x' | '2x' | '4x' | 'watch';
export const SPEEDS: Speed[] = ['0.5x', '1x', '2x', '4x', 'watch'];
const FACTOR: Record<Speed, number> = { '0.5x': 2, '1x': 1, '2x': 0.5, '4x': 0.25, watch: 1.25 };
const BASE_DELAY: Record<TimelineStep['stepKind'], number> = {
  initial: 1400, intervention: 1400, event: 1400, generic: 900, month_tick: 450,
};
export const IDLE_OBSERVE_MS = 20000;

export const hasCutIn = (step: TimelineStep) =>
  step.entry?.kind === 'event' && step.entry.outcome !== 'vanished' && rankOf(step.entry.event_id!) !== 'B';

export function useSimulation() {
  const [history, setHistory] = useState(() => createHistory(DEFAULT_CONFIG));
  const [stepIndex, setStepIndex] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeedState] = useState<Speed>('1x');
  const [mode, setMode] = useState<'strategy' | 'observe'>('strategy');
  const [cutIn, setCutIn] = useState<number | null>(null);
  const [ending, setEnding] = useState(false);
  const [activity, setActivity] = useState(0);

  const run: SimulationRun = useMemo(() => runSimulation(history.config), [history.config]);
  const baseline = baselineRun();
  const last = run.steps.length - 1;
  const index = Math.min(stepIndex, last);
  const step = run.steps[index];

  /** animate=false はスライダーや月送りのジャンプ（演出を飛ばす） */
  const goTo = useCallback((to: number, animate = false) => {
    const next = Math.max(0, Math.min(to, run.steps.length - 1));
    setStepIndex(next);
    setCutIn(animate && hasCutIn(run.steps[next]) ? next : null);
    if (!animate) setPlaying(false);
    if (next === run.steps.length - 1) {
      setPlaying(false);
      setEnding(true);
    } else setEnding(false);
  }, [run]);

  useEffect(() => {
    if (!playing || cutIn !== null || index >= last) return;
    const next = run.steps[index + 1];
    const timer = setTimeout(() => goTo(index + 1, true), BASE_DELAY[next.stepKind] * FACTOR[speed]);
    return () => clearTimeout(timer);
  }, [playing, cutIn, index, last, speed, run, goTo]);

  useEffect(() => {
    if (!playing || mode === 'observe') return;
    const timer = setTimeout(() => setMode('observe'), IDLE_OBSERVE_MS);
    return () => clearTimeout(timer);
  }, [playing, mode, activity]);

  const togglePlay = () => {
    if (!playing && index >= last) {
      setStepIndex(0);
      setEnding(false);
    }
    setPlaying(!playing);
  };

  const setSpeed = (s: Speed) => {
    setSpeedState(s);
    if (s === 'watch') {
      setMode('observe');
      setPlaying(true);
    }
  };

  const stop = () => {
    setPlaying(false);
    setCutIn(null);
    setEnding(false);
  };

  const monthEnd = (monthPos: number) => (monthPos < 0 ? 0 : run.monthEndStepIndex[monthPos]);

  /** 新しい世界を確定する。position は移動先の月（-1 は開始前） */
  const commit = (next: WorldConfig, label: string, position: number = step.monthPos) => {
    const nextRun = runSimulation(next);
    setHistory((h) => commitWorld(h, next, index, step.monthPos, label));
    setStepIndex(position < 0 ? 0 : nextRun.monthEndStepIndex[position]);
    stop();
  };

  const undo = () => {
    const result = undoWorld(history);
    if (!result) return;
    setHistory(result.history);
    setStepIndex(result.stepIndex);
    stop();
  };

  const restore = (branch: WorldBranch) => {
    setHistory((h) => commitWorld(h, branch.config, index, step.monthPos, '分岐履歴から復帰する前'));
    setStepIndex(branch.stepIndex);
    stop();
  };

  return {
    run, baseline, step, index, last, config: history.config, branches: history.branches,
    playing, speed, mode, cutIn, ending,
    goTo, togglePlay, setSpeed, setPlaying, commit, undo, restore, monthEnd,
    setMode,
    touch: useCallback(() => setActivity((n) => n + 1), []),
    endCutIn: useCallback(() => setCutIn(null), []),
    closeEnding: useCallback(() => setEnding(false), []),
    stepMonth: (delta: 1 | -1) => goTo(monthEnd(Math.max(-1, Math.min(31, step.monthPos + delta)))),
  };
}

export type Simulation = ReturnType<typeof useSimulation>;
