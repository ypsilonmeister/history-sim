import { describe, it, expect, beforeAll } from 'vitest';
import { initial, owariRunner } from './owariRun.ts';
import { evaluate, exchangeResources } from '../engine/integration/projection.ts';
import {
  anonymizedWorld,
  timeShiftedWorld,
  restoreMonths,
  restoreIds,
  stripDisplay,
} from '../engine/integration/transforms.ts';

const run = owariRunner();
describe('尾張掌握 S-1', () => {
  const base = run();
  const result = evaluate(base.state, base.events);
  beforeAll(() => {
    for (let seed = 1; seed < 20; seed++) {
      const { state, events } = run(initial, seed);
      expect(evaluate(state, events)).toEqual(result);
    }
  }, 120000);
  for (const [id, value] of Object.entries(result.checks)) it(id, () => expect(value).toBe(true));
  it('C1', () => {
    const { state, events } = run(initial, 0, 0);
    const later = evaluate(state, events).kiyosu;
    expect(result.kiyosu).toBeDefined();
    expect(later ?? Infinity).toBeGreaterThan(result.kiyosu!);
  });
  it.each([0, 10, 20, 40])(
    'C1 振幅 %i の対照分布',
    (amplitude) => {
      let comparable = 0;
      for (let seed = 0; seed < 20; seed++) {
        const baseline = run(initial, seed, 1, amplitude);
        const control = run(initial, seed, 0, amplitude);
        const first = evaluate(baseline.state, baseline.events).kiyosu;
        const later = evaluate(control.state, control.events).kiyosu;
        if (first == null) expect(later).toBeUndefined();
        else {
          comparable++;
          expect(later ?? Infinity).toBeGreaterThan(first);
        }
      }
      // e4-0.26（§11-60 の 1a 採用、2026-12-18）で比較可能数は amp20: 20→15、amp40: 19→9 に減った。
      // e4-0.37（PR #359、2026-12-29 裁定）で amp20 は 15→17 に回復。
      // e4-0.41（§11-112 敵対の冷却期間既定化）で amp20 は 17→19、amp40 は 9→16 にさらに回復。比較可能な run では対照の向きは全件保たれる
      // e4-0.44（Issue #291、2026-12-30 裁定）で amp20 は 19→18、amp40 は 16→14。1559〜60年に遅れて取っていた run だけが期間内に取れなくなる
      // e4-0.46（Issue #313・#384、攻囲比・正室非戦闘化の既定化）で amp40 は 14→15 に回復（amp20 は 18 を維持）
      // e4-0.54（Issue #448、攻め返してこない交戦相手への調略）で amp40 は 15→17 に回復（amp20 は 18 を維持）
      expect(comparable).toBe(amplitude === 40 ? 17 : amplitude === 20 ? 18 : 20);
    },
    120000,
  );
  it('C2', () => {
    const absorbed = ({ events }: typeof base) =>
      events.some(
        (i) => i.kind === 'house_absorbed' && i.roles.attacker === 'oda' && i.roles.defender === 'oda_yamato',
      );
    const swapped = run(exchangeResources(initial));
    expect(absorbed(base)).toBe(true);
    expect(absorbed(swapped)).toBe(false);
    expect(result.projected.controller).toBe('oda');
    expect(evaluate(swapped.state, swapped.events).projected.controller).toBe('oda_yamato');
  });
  it('C3', () => {
    const anon = anonymizedWorld(initial);
    const restored = restoreIds(run(anon.world), anon.maps);
    expect(stripDisplay(restored.events)).toStrictEqual(stripDisplay(base.events));
    // The anonymizer replaces metadata and strips display fields before simulation.
    const { meta: _a, ...actual } = stripDisplay(restored.state);
    const { meta: _b, ...expected } = stripDisplay(base.state);
    expect(actual).toStrictEqual(expected);
    expect(restoreMonths(run(timeShiftedWorld(initial).world))).toEqual(base);
  });
});
