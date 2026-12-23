import { describe, expect, it } from 'vitest';
import { cutInsSuppressed } from './useIncidentSimulation.ts';

describe('カットイン抑制（#246）', () => {
  it('超速いでは自動で抑制する', () => {
    expect(cutInsSuppressed('超速い', false)).toBe(true);
  });
  it('手動の無効化はどの速度でも効く', () => {
    expect(cutInsSuppressed('標準', true)).toBe(true);
    expect(cutInsSuppressed('ゆっくり', true)).toBe(true);
  });
  it('通常は抑制しない', () => {
    expect(cutInsSuppressed('標準', false)).toBe(false);
    expect(cutInsSuppressed('速い', false)).toBe(false);
    expect(cutInsSuppressed('ゆっくり', false)).toBe(false);
  });
});
