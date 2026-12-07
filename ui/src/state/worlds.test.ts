import { describe, expect, it } from 'vitest';
import { DEFAULT_CONFIG } from '../engine/timeline';
import { commitWorld, createHistory, undoWorld } from './worlds';

describe('世界線の分岐履歴', () => {
  it('確定のたびに直前の世界を退避し、取り消しで順に戻る', () => {
    let h = createHistory(DEFAULT_CONFIG);
    h = commitWorld(h, { ...DEFAULT_CONFIG, amplitude: 300 }, 5, 1, 'ゆらぎ');
    h = commitWorld(h, { ...h.config, worldSeed: 2 }, 8, 2, 'シード');
    const once = undoWorld(h)!;
    expect(h.branches.map((b) => b.monthPos)).toEqual([1, 2]);
    expect(once.stepIndex).toBe(8);
    expect(once.history.config).toMatchObject({ amplitude: 300, worldSeed: 0 });
    const twice = undoWorld(once.history)!;
    expect(twice.history.config).toEqual(DEFAULT_CONFIG);
    expect(undoWorld(twice.history)).toBeNull();
  });
});
