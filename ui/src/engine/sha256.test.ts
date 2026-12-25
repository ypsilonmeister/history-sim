import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { sha256 } from './sha256';

describe('sha256', () => {
  it('node:crypto と一致する（複数ブロック・日本語を含む）', () => {
    for (const s of ['', 'abc', '0:evt-1560-okehazama:0', '織田'.repeat(40), 'x'.repeat(55), 'x'.repeat(64)]) {
      expect(Buffer.from(sha256(s)).toString('hex')).toBe(createHash('sha256').update(s).digest('hex'));
    }
  });

  it('長さ 0〜200 と、状態ハッシュ並みに長い入力でも一致する', () => {
    const hex = (text: string) => createHash('sha256').update(text).digest('hex');
    const inputs = Array.from({ length: 201 }, (_, n) => Array.from({ length: n }, (_v, i) => ['~', '\u007f', '\u00ff', '織', '\u{1F600}'][(n + i * i) % 5]).join(''));
    inputs.push('{"兵":12345}'.repeat(20_000));
    for (const s of inputs) expect(Buffer.from(sha256(s)).toString('hex')).toBe(hex(s));
  });
});
