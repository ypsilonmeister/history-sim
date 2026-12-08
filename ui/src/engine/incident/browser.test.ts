/**
 * incident エンジンが node:* や Python なしで期間末まで走ることの確認。
 * `npm run test:browser` で headless Chromium 上でも実行する。pilot の地域・経済値は人工の仮値で、史実の再現ではない。
 */
import { describe, expect, it } from 'vitest';
import fixtures from './fixtures.json';
import {
  canonicalStateHash, IncidentConfig, IncidentEngine, monthIndex, validateInvariants,
  type ConfigValues, type Intervention, type State,
} from './index';

describe('pilot の期間末までの実行', () => {
  it('32 か月を実行し、最終ハッシュが fixture と一致する', () => {
    const spec = fixtures.runs.find((c) => c.name === fixtures.browser.case)!;
    const engine = new IncidentEngine(spec.state as unknown as State, {
      worldSeed: spec.seed,
      amplitude: spec.amplitude,
      interventions: spec.interventions as Intervention[],
      config: new IncidentConfig(spec.config as Partial<ConfigValues>),
    });
    engine.run();
    expect(engine.currentMonth).toBe(monthIndex(1562, 12));
    expect(engine.decisionLog).toHaveLength(32);
    validateInvariants(engine.state);
    expect(canonicalStateHash(engine.state)).toBe(fixtures.browser.final_hash);
  });
});
