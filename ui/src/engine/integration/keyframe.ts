/**
 * 節目の月のスナップショットと局所再実行による月末状態の復元。
 * state_diffs は部分差分（経済更新などを含まない）なので、順適用では復元しない。
 */
import { IncidentEngine, type Snapshot, type State } from '../incident/index.ts';

export const KEYFRAME_INTERVAL = 6;
const CACHE_SIZE = 4;

export class KeyframeTimeline {
  /** キー first - 1 は開始前の状態。 */
  readonly keyframes = new Map<number, Snapshot>();
  private readonly cache = new Map<number, State>();
  readonly first: number;
  readonly last: number;

  constructor(initial: IncidentEngine, first: number, last: number) {
    this.first = first;
    this.last = last;
    this.keyframes.set(first - 1, this.snapshot(initial));
  }

  /** 年代記と判断ログは状態の復元に要らないので、キーフレームには持たせない。 */
  private snapshot(engine: IncidentEngine): Snapshot {
    return structuredClone({
      ...engine.toSnapshot(), chronicle: [], decision_log: [],
    });
  }

  /** stepMonth の直後に呼ぶ。 */
  capture(engine: IncidentEngine): void {
    const month = engine.currentMonth!;
    if ((month - this.first + 1) % KEYFRAME_INTERVAL === 0 || month === this.last) {
      this.keyframes.set(month, this.snapshot(engine));
    }
  }

  /** monthIndex の月末状態の写し。first - 1 は開始前。 */
  getStateAtMonth(monthIndex: number): State {
    if (!Number.isInteger(monthIndex) || monthIndex < this.first - 1 || monthIndex > this.last) {
      throw new RangeError(`month out of range: ${monthIndex}`);
    }
    let state = this.cache.get(monthIndex);
    if (state) this.cache.delete(monthIndex);
    else {
      const from = Math.max(...[...this.keyframes.keys()].filter((m) => m <= monthIndex));
      const frame = this.keyframes.get(from)!;
      if (from === monthIndex) state = frame.state;
      else {
        const engine = IncidentEngine.fromSnapshot(frame);
        state = engine.run(from + 1, monthIndex);
      }
    }
    this.cache.set(monthIndex, state);
    if (this.cache.size > CACHE_SIZE) this.cache.delete(this.cache.keys().next().value!);
    return structuredClone(state);
  }
}
