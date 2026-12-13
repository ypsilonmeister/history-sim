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
function run(s = initial, worldSeed = 0, enabled = 1) {
  const e = new IncidentEngine(s, { worldSeed, config: new IncidentConfig({ LORD_KILL_ENABLED: enabled }) });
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
  it('C2', () =>
    expect(
      run(exchangeResources(initial)).events.some(
        (i) => i.kind === 'house_absorbed' && i.roles.attacker === 'oda' && i.roles.defender === 'oda_yamato',
      ),
    ).toBe(false));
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
