import { describe, it } from 'vitest';
import { CHECKS } from '../../scripts/measure-action-permission.ts';

describe('行動の権限判定の合成盤面 (#102)', () => {
  for (const check of CHECKS) it(`${check.id} ${check.title}`, check.run);
});
