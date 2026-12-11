import { describe, expect, it } from 'vitest';
import { scoringState, type Reference } from './referenceFacts.ts';
import type { SeriesState } from './runner.ts';

const st = (tag: string) => ({ tag }) as unknown as SeriesState;
const ref = (month?: [number, number]) => ({ final_state: month ? { month } : {} }) as unknown as Reference;
const run = { state: st('final'), seriesStates: { 24001: st('a'), 24002: st('b') }, first: 24001, last: 24002 };

describe('scoringState（final_state.month）', () => {
  it('month が無ければ最終状態', () => expect(scoringState(run, ref())).toBe(run.state));
  it('month があればその月の状態', () => expect(scoringState(run, ref([2000, 1]))).toBe(run.seriesStates[24001]));
  it('実行範囲外はエラー（最終状態へ黙って代替しない）', () => {
    expect(() => scoringState(run, ref([2000, 3]))).toThrow(/outside the run range/);
    expect(() => scoringState(run, ref([1999, 12]))).toThrow(/outside the run range/);
  });
});
