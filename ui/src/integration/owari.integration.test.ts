import { describe, it, expect, beforeAll } from 'vitest';
import { IncidentEngine, IncidentConfig, type State } from '../engine/incident/index.ts';
import { evaluate, exchangeResources } from '../engine/integration/projection.ts';
import {
  anonymizedWorld,
  timeShiftedWorld,
  restoreMonths,
  restoreIds,
  stripDisplay,
} from '../engine/integration/transforms.ts';
import world from '@data/owari/world_1552.json';

const initial = world as unknown as State;
function run(s = initial, worldSeed = 0, enabled = 1, amplitude = 0) {
  const e = new IncidentEngine(s, { worldSeed, amplitude, config: new IncidentConfig({ LORD_KILL_ENABLED: enabled }) });
  return { state: e.run(), events: e.chronicle };
}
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
      // 減らしたのは交戦の関係化のみ（調略除外だけでは不変）。比較可能な run では対照の向きは全件保たれる
      expect(comparable).toBe(amplitude === 40 ? 9 : amplitude === 20 ? 15 : 20);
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
