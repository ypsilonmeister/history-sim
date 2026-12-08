import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { sha256 } from './sha256';

describe('sha256', () => {
  it('node:crypto と一致する（複数ブロック・日本語を含む）', () => {
    for (const s of ['', 'abc', '0:evt-1560-okehazama:0', '織田'.repeat(40), 'x'.repeat(55), 'x'.repeat(64)]) {
      expect(Buffer.from(sha256(s)).toString('hex')).toBe(createHash('sha256').update(s).digest('hex'));
    }
  });
});
