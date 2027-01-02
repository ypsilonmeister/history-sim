/** 月ごとの方面軍の控え（Issue #32）。編成や軍団長の交代は出来事に残らないので、年代記は前の月と比べて拾う。 */
import type { State } from '../engine/incident/index.ts';
import type { IntegrationResult, RunSteps } from '../engine/integration/runner.ts';

/** 月末の方面軍。計算済みの月まで入り、計算が進むと増える。 */
export type CorpsLog = ReadonlyMap<number, NonNullable<State['theater_corps']>>;
export type ViewerRun = IntegrationResult & { corpsLog?: CorpsLog };
export interface ViewerSteps extends RunSteps {
  partial(options?: { naming?: boolean }): ViewerRun;
  finish(): ViewerRun;
}

/** 1か月進めるたびに控える。エンジンは方面軍の表を毎月作り直すので、写しを取らなくてよい。計算の結果は変えない。 */
export function withCorpsLog(steps: RunSteps): ViewerSteps {
  const corpsLog = new Map<number, NonNullable<State['theater_corps']>>();
  const step = () => {
    const moved = steps.step();
    if (moved) corpsLog.set(steps.through(), steps.partial().state.theater_corps ?? {});
    return moved;
  };
  return {
    ...steps,
    step,
    partial: (options) => ({ ...steps.partial(options), corpsLog }),
    finish: () => {
      while (step());
      return { ...steps.finish(), corpsLog };
    },
  };
}
