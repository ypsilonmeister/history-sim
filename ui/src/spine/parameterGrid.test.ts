import { describe, expect, it } from 'vitest';
import { parameterGrid } from './parameterGrid.ts';

describe('一般設定の探索グリッド', () => {
  const defaults = { A: 10, B: 2 };

  it('既定を補い、入力の順序と重複によらず既定・単独・組み合わせを一度ずつ返す', () => {
    const grid = parameterGrid(['B=7,7', 'A=100,10,-2,100'], defaults, 6);
    expect(grid).toStrictEqual(parameterGrid(['A=-2,100', 'B=2,7'], defaults, 6));
    expect(grid.keys).toEqual(['A', 'B']);
    expect(grid.points.map((p) => p.settings)).toEqual([
      {}, { A: -2 }, { A: 100 }, { B: 7 }, { A: -2, B: 7 }, { A: 100, B: 7 },
    ]);
    // 既定の10を飛び越す -2 ⇔ 100 や斜めの点は含めない。
    expect(grid.points.map((p) => p.neighbors)).toEqual([[1, 2, 3], [0, 4], [0, 5], [0, 4, 5], [1, 3], [2, 3]]);
  });

  it('既定だけのときは近傍のない1点にする', () => {
    expect(parameterGrid(['A=10,10'], defaults, 1).points).toEqual([{ settings: {}, neighbors: [] }]);
  });

  it('既定を含む直積が上限を超えたら展開前に止める', () => {
    const keys = Array.from({ length: 32 }, (_, i) => `K${i}`);
    const base = Object.fromEntries(keys.map((k) => [k, 0]));
    expect(() => parameterGrid(keys.map((k) => `${k}=1`), base, 100)).toThrow(/100/);
  });

  it('空・重複軸・未知キー・整数以外の設定・書式違反・安全整数の範囲外を拒む', () => {
    const base = { ...defaults, TABLE: { x: 1 }, STR: '1', FRACTION: 1.5 };
    for (const axes of [[], ['A=1', 'A=2'], ['UNKNOWN=1'], ['TABLE=1'], ['STR=1'], ['FRACTION=1'],
      ['A'], ['A='], ['A=1,'], ['A=1,,2'], ['A=1.5'], ['A=1e2'], ['A=NaN'], ['A=9007199254740992']]) {
      expect(() => parameterGrid(axes, base, 10)).toThrow();
    }
    for (const limit of [0, 1.5, Infinity, NaN]) expect(() => parameterGrid(['A=1'], base, limit)).toThrow();
  });
});
