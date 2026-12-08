/** E2 統合の回帰検出（golden）。 */
import { describe, expect, it } from 'vitest';
import golden from '../golden/golden.json';
import { digest, INTEGRATION, integrationOutput } from '../golden/producers.ts';

const expected = golden.groups.integration as Record<string, string>;

describe('E2 統合の golden', () => {
  it.each(INTEGRATION.map((c) => [c.name, c] as const))('%s', (name, c) => {
    expect(digest(integrationOutput(c))).toBe(expected[name]);
  });
});
