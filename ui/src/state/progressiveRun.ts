/** 開始前の地図を先に出し、残りの月を画面の合間に計算するための区切り方。 */
import type { RunSteps } from '../engine/integration/runner.ts';

/** 1回の呼び出しで使う時間の目安（ms）。超えたら画面へ制御を返す。 */
export const CHUNK_BUDGET_MS = 40;

/** 画面へ進み具合を知らせる月: 暦の12月（monthIndex は year * 12 + month）と、期間の最後。 */
export const isNotifyMonth = (month: number, last: number): boolean => month % 12 === 0 || month === last;

/** 時間の目安か知らせる月まで進める。 */
export function runChunk(steps: RunSteps, budgetMs = CHUNK_BUDGET_MS, now: () => number = () => performance.now()):
  { through: number; notify: boolean } {
  const started = now();
  while (steps.step()) {
    const through = steps.through();
    if (isNotifyMonth(through, steps.last)) return { through, notify: true };
    if (now() - started >= budgetMs) break;
  }
  return { through: steps.through(), notify: false };
}
