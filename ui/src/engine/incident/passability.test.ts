/**
 * Issue #136: 検証道具（--parity / --golden-parity）の対照テスト、および層C・層A の単体テスト。
 */
import { describe, expect, it } from 'vitest';
import {
  checkGoldenParity,
  compareNormalized,
  normalizeStateForParity,
  normalizeTermsForParity,
  normalizeWorldRun,
  stripGoldenOutput,
  type WorldRunResult,
} from '../../../scripts/measure-passability';
import { digest, GROUPS } from '../golden/producers';
import { IncidentConfig, IncidentEngine, type State } from './index';

function tinyWorld(): State {
  return {
    period: { start: [1, 1], end: [1, 3] },
    factions: {
      a: {
        exists: true, status: 'active', head: 'head_a', heir_status: 'none',
        treasury_supply: 100, maintainable_troops: 5000, exhaustion: 0,
      },
      b: {
        exists: true, status: 'active', head: 'head_b', heir_status: 'none',
        treasury_supply: 100, maintainable_troops: 5000, exhaustion: 0,
      },
    },
    persons: {
      head_a: {
        alive: true, faction: 'a', role: 'head', active_campaign_id: null,
        stats: { ambition: 50, leadership: 50, valor: 50, intellect: 50, politics: 50, loyalty: 80 },
      },
      head_b: {
        alive: true, faction: 'b', role: 'head', active_campaign_id: null,
        stats: { ambition: 50, leadership: 50, valor: 50, intellect: 50, politics: 50, loyalty: 80 },
      },
      ret_a: {
        alive: true, faction: 'a', role: 'retainer', active_campaign_id: null,
        stats: { ambition: 40, leadership: 40, valor: 40, intellect: 40, politics: 40, loyalty: 80 },
      },
    },
    regions: {
      r1: {
        controller: 'a', occupier: null, occupying_campaign_id: null, occupation_months: 0,
        neighbors: ['r2'], terrain: 'plain', crossings: { r2: 'pass' },
        population: 4000, kokudaka: 1000, devastation: 0, garrison: 200, mobilizable_troops: 300, supply_stock: 200,
      },
      r2: {
        controller: 'b', occupier: null, occupying_campaign_id: null, occupation_months: 0,
        neighbors: ['r1'], terrain: 'plain', crossings: { r1: 'pass' },
        population: 4000, kokudaka: 1000, devastation: 0, garrison: 200, mobilizable_troops: 300, supply_stock: 200,
      },
    },
    relations: [{ between: ['a', 'b'], kind: 'war' }],
    campaigns: {},
  };
}

describe('--parity の正規化と対照テスト（V2）', () => {
  const sampleRun = (state: State): WorldRunResult => ({
    config: { ...new IncidentConfig() },
    chronicle: [],
    decision_log: [{ month_index: 12, factions: [{ faction: 'a', reason: 'no_candidate' }] }],
    rng_counters: {},
    state,
  });

  it('pass と {obstacle:"pass", route:...}、none と未記載、provisional・appraised_kokudaka の有無は一致する', () => {
    const base = tinyWorld();
    const cand = structuredClone(base) as any;
    cand.regions.r1.crossings = { r2: { obstacle: 'pass', route: 'mountain_road' } };
    cand.regions.r2.crossings = { r1: { obstacle: 'pass', route: 'mountain_road' } };
    cand.regions.r1.provisional = true;
    cand.regions.r2.appraised_kokudaka = 38000;
    expect(compareNormalized(normalizeStateForParity(base), normalizeStateForParity(cand))).toBe(true);

    const noCrossing = tinyWorld();
    delete noCrossing.regions.r1.crossings;
    delete noCrossing.regions.r2.crossings;
    const explicitNone = structuredClone(noCrossing) as any;
    explicitNone.regions.r1.crossings = { r2: 'none' };
    explicitNone.regions.r2.crossings = { r1: { obstacle: 'none', route: 'highway' } };
    expect(compareNormalized(normalizeStateForParity(noCrossing), normalizeStateForParity(explicitNone))).toBe(true);
  });

  it('障害だけ、勢力の当主だけ、人物だけを変えた入力はそれぞれ不一致になる', () => {
    const base = tinyWorld();

    const diffObstacle = structuredClone(base) as any;
    diffObstacle.regions.r1.crossings = { r2: { obstacle: 'river', route: 'mountain_road' } };
    diffObstacle.regions.r2.crossings = { r1: { obstacle: 'river', route: 'mountain_road' } };
    expect(compareNormalized(normalizeStateForParity(base), normalizeStateForParity(diffObstacle))).toBe(false);

    const diffHead = structuredClone(base);
    diffHead.factions.a.head = 'ret_a';
    expect(compareNormalized(
      normalizeWorldRun(sampleRun(base), {}, false),
      normalizeWorldRun(sampleRun(diffHead), {}, false),
    )).toBe(false);

    const diffPerson = structuredClone(base);
    diffPerson.persons.ret_a.stats.valor = 41;
    expect(compareNormalized(
      normalizeWorldRun(sampleRun(base), {}, false),
      normalizeWorldRun(sampleRun(diffPerson), {}, false),
    )).toBe(false);
  });

  it('無効時に route_unknown や resource_unknown が現れれば不一致になる', () => {
    const base = sampleRun(tinyWorld());
    const withRouteUnknown = structuredClone(base);
    (withRouteUnknown.decision_log[0] as any).factions[0].route_unknown = true;
    expect(compareNormalized(
      normalizeWorldRun(base, {}, false),
      normalizeWorldRun(withRouteUnknown, {}, false),
    )).toBe(false);

    const withResourceUnknown = structuredClone(base);
    (withResourceUnknown.decision_log[0] as any).factions[0].resource_unknown = true;
    expect(compareNormalized(
      normalizeWorldRun(base, {}, false),
      normalizeWorldRun(withResourceUnknown, {}, false),
    )).toBe(false);
  });

  it('terms の value・cost は +0 のときだけ除かれ、非0や -0 は失敗する', () => {
    expect(normalizeTermsForParity({ strength: 50, value: 0, cost: 0 })).toEqual({ strength: 50 });
    expect(() => normalizeTermsForParity({ strength: 50, value: 1, cost: 0 })).toThrow();
    expect(() => normalizeTermsForParity({ strength: 50, value: 0, cost: -1 })).toThrow();
    expect(() => normalizeTermsForParity({ strength: 50, value: -0, cost: 0 })).toThrow();
    expect(() => normalizeTermsForParity({ strength: 50, value: 0, cost: -0 })).toThrow();
  });
});

describe('--golden-parity の対照テスト（V2）', () => {
  it('設定キーの追加だけなら一致し、スイープ1件の判断ログ変更と追加キーの既定逸脱は失敗する', () => {
    // RUNS に無いスイープの1件（amplitude=100 のケース）を使う
    const sweepCase = GROUPS.incident_sweep.find(([name]) => name.includes('amplitude=100'))!;
    expect(sweepCase).toBeDefined();
    const [caseName, produce] = sweepCase;
    const baseOut = produce();
    const expectedDigest = digest(baseOut);
    const expectedGroups = { incident_sweep: { [caseName]: expectedDigest } };

    // 1. 新設キーを既定値で追加しただけの出力は一致する
    const addedDefaults = { SYNTHETIC_NEW_KEY: 0 };
    const withAddedKey = () => {
      const out = structuredClone(baseOut) as any;
      out.snapshot.config.SYNTHETIC_NEW_KEY = 0;
      return out;
    };
    const passRes = checkGoldenParity({ incident_sweep: [[caseName, withAddedKey]] }, expectedGroups, addedDefaults);
    expect(passRes.ok).toBe(true);

    // 2. スイープ1件の判断ログを変えると不一致になる
    const withChangedLog = () => {
      const out = withAddedKey();
      out.decision_log = [...out.decision_log, { month_index: 99999, factions: [] }];
      return out;
    };
    const logRes = checkGoldenParity({ incident_sweep: [[caseName, withChangedLog]] }, expectedGroups, addedDefaults);
    expect(logRes.ok).toBe(false);
    expect(logRes.groups.incident_sweep.mismatches).toHaveLength(1);

    // 3. 追加キーの値を既定と変えると失敗する
    const withWrongDefault = () => {
      const out = structuredClone(baseOut) as any;
      out.snapshot.config.SYNTHETIC_NEW_KEY = 1;
      return out;
    };
    expect(() => stripGoldenOutput(withWrongDefault(), addedDefaults)).toThrow(/not at default/);
    const defRes = checkGoldenParity({ incident_sweep: [[caseName, withWrongDefault]] }, expectedGroups, addedDefaults);
    expect(defRes.ok).toBe(false);
    expect(defRes.groups.incident_sweep.mismatches).toHaveLength(1);
  });

  it('snapshot の無い出力（エラーの走行）は何も除かずにそのまま扱う', () => {
    const errOut = { months: [], error: { kind: 'ValueError', month: null } };
    expect(stripGoldenOutput(errOut, { SYNTHETIC_NEW_KEY: 0 })).toEqual(errOut);
    const engine = new IncidentEngine(tinyWorld());
    expect(engine.state.regions.r1.controller).toBe('a');
  });
});
