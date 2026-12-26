import { describe, expect, it } from 'vitest';
import { addedLines, headingNumbers, renumber } from '../../scripts/design-section.ts';

describe('節番号の道具', () => {
  it('見出しの番号を読む', () => {
    expect(headingNumbers('### 11-1. a\n### §11-112 b\n本文の §11-200\n')).toEqual([1, 112]);
  });

  it('diff から追加行を取る', () => {
    const diff = ['diff --git a/x b/x', '--- a/x', '+++ b/x', '@@ -1 +1 @@', '@@ -5,0 +6,2 @@ f', '@@ -9,2 +11,0 @@',
      '+++ /dev/null', '@@ -1 +0,0 @@'].join('\n');
    expect(addedLines(diff)).toEqual(new Map([['x', [1, 6, 7]]]));
  });

  it('指定した行の番号だけを付け替える', () => {
    const mark = (n: number) => `§11-${n}`;
    const text = `### ${mark(11)} 見出し\n${mark(11)} と ${mark(111)}\n${mark(11)} は残す\n日付 2026-11-11`;
    expect(renumber(text, [1, 2, 4], 11, 20)).toEqual({
      text: `### ${mark(20)} 見出し\n${mark(20)} と ${mark(111)}\n${mark(11)} は残す\n日付 2026-11-11`, count: 2,
    });
  });
});
