import { describe, expect, it } from 'vitest';
import pages from '../../../.github/workflows/pages.yml?raw';
import test from '../../../.github/workflows/test.yml?raw';

describe('公開版の配信条件', () => {
  it('配信は push で直接始まらず、test.yml の4ジョブが通った main の push だけが呼ぶ', () => {
    expect(pages).not.toMatch(/^ {2}push:/m);
    const job = /^ {2}pages:\r?\n(?: {4}.*\r?\n)+/m.exec(test)?.[0] ?? '';
    expect(job).toContain('needs: [fast, ui, integration, worldline]');
    expect(job).toContain("if: github.event_name == 'push' && github.ref == 'refs/heads/main'");
    expect(job).toContain('uses: ./.github/workflows/pages.yml');
  });
});
