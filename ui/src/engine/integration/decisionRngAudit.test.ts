import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { IncidentValueError, PurposeRNG } from '../incident/index.ts';
import {
  createDecisionRngAuditHook,
  DECISION_MONTH_DOMAIN,
  decisionMonthValue,
} from './decisionRngAudit.ts';

describe('decisionRngAudit (Issue #380)', () => {
  it('decisionMonthValue は Issue #380 の SHA-256 定義と一致し決定的である', () => {
    const cases: [number, string, number][] = [
      [0, 'oda:mino', 18725],
      [7, 'mori:iwami', 18799],
      [19, 'takeda:suruga', 18824],
    ];
    for (const [seed, scope, month] of cases) {
      const [faction, target] = scope.split(':');
      const digest = createHash('sha256')
        .update(JSON.stringify([DECISION_MONTH_DOMAIN, seed, 'decision', faction, target, month]))
        .digest();
      const expected = Number(digest.readBigUInt64BE(0) % 1000n);
      expect(decisionMonthValue(seed, scope, month)).toBe(expected);
      expect(decisionMonthValue(seed, scope, month)).toBeGreaterThanOrEqual(0);
      expect(decisionMonthValue(seed, scope, month)).toBeLessThan(1000);
    }
  });

  it('不正な seed・monthIndex・scopeId を拒否する', () => {
    expect(() => decisionMonthValue(1.5, 'mori:iwami', 18725)).toThrow(IncidentValueError);
    expect(() => decisionMonthValue(0, 'mori:iwami', 18725.5)).toThrow(IncidentValueError);
    expect(() => decisionMonthValue(0, 'mori', 18725)).toThrow(IncidentValueError);
    expect(() => decisionMonthValue(0, ':iwami', 18725)).toThrow(IncidentValueError);
    expect(() => decisionMonthValue(0, 'mori:', 18725)).toThrow(IncidentValueError);
    expect(() => decisionMonthValue(0, 'a:b:c', 18725)).toThrow(IncidentValueError);
    expect(() => createDecisionRngAuditHook('baseline-replay', 0)).toThrow(IncidentValueError);
  });

  it('PurposeRNG.rollHook は元の counters を維持しつつ purpose=decision のみ差し替える', () => {
    const base = new PurposeRNG(7);
    const auditBase = createDecisionRngAuditHook('current', 7);
    base.rollHook = (p, s, orig) => auditBase.hook(p, s, 18799, orig);

    const [d0, dt0] = base.roll('decision', 'mori:iwami');
    const [b0, bt0] = base.roll('battle', 'mori:iwami:18799');
    expect(base.counters['decision:mori:iwami']).toBe(1);
    expect(base.counters['battle:mori:iwami:18799']).toBe(1);
    expect(auditBase.values.get('18799|mori:iwami')).toBe(d0);
    expect(auditBase.totalDecisionRolls).toBe(1);
    expect(dt0).toEqual({ purpose: 'decision', scope_id: 'mori:iwami', seq: 0, value: d0 });
    expect(bt0.value).toBe(b0);

    // 1回余計に消費して seq がずれた別インスタンスでも、baseline-replay は同じ値を返し、battle には触れない
    const drifted = new PurposeRNG(7, { 'decision:mori:iwami': 1 });
    const replay = createDecisionRngAuditHook('baseline-replay', 7, auditBase.values);
    drifted.rollHook = (p, s, orig) => replay.hook(p, s, 18799, orig);

    const [rd0, rdt0] = drifted.roll('decision', 'mori:iwami');
    const [rb0] = drifted.roll('battle', 'mori:iwami:18799');
    expect(rd0).toBe(d0);
    expect(rdt0).toEqual({ purpose: 'decision', scope_id: 'mori:iwami', seq: 1, value: d0 });
    expect(drifted.counters['decision:mori:iwami']).toBe(2);
    expect(rb0).toBe(b0);
    expect(replay.replayedKeys).toBe(1);
    expect(replay.fallbackKeys).toBe(0);

    // 基準に無いキーは月固定値で補完される
    const [fb, fbt] = drifted.roll('decision', 'oda:mino');
    const expectedFb = decisionMonthValue(7, 'oda:mino', 18799);
    expect(fb).toBe(expectedFb);
    expect(fbt.value).toBe(expectedFb);
    expect(replay.fallbackKeys).toBe(1);
  });
});
