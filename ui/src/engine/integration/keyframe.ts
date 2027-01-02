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
  /** 取り込み済みの最後の月。まだなら first - 1。分割実行の途中では last より前。 */
  through: number;

  constructor(initial: IncidentEngine, first: number, last: number, private readonly interval = KEYFRAME_INTERVAL) {
    this.first = first;
    this.last = last;
    this.through = first - 1;
    this.keyframes.set(first - 1, this.snapshot(initial));
  }

  /** 年代記と判断ログは状態の復元に要らないので、キーフレームには持たせない。 */
  private snapshot(engine: IncidentEngine): Snapshot {
    return engine.toSnapshot(false);
  }

  /** stepMonth の直後に呼ぶ。 */
  capture(engine: IncidentEngine): void {
    const month = engine.currentMonth!;
    this.through = month;
    if ((month - this.first + 1) % this.interval === 0 || month === this.last) {
      this.keyframes.set(month, this.snapshot(engine));
    }
  }

  /** monthIndex の月末状態の写し。first - 1 は開始前。 */
  getStateAtMonth(monthIndex: number): State {
    // 全月保存モードではドライバーを通さない再実行を禁止する。
    if (!Number.isInteger(monthIndex) || monthIndex < this.first - 1 || monthIndex > this.last
        || (this.interval === 1 && !this.keyframes.has(monthIndex))) {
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
