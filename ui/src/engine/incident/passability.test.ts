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
import { stripMixedEdges } from '../../../scripts/measure-stubs127-edges';
import { digest, GROUPS } from '../golden/producers';
import { anonymizedWorld, restoreIds } from '../integration/transforms';
import {
  IncidentConfig, IncidentEngine, IncidentValueError, validateInvariants,
  type InfiltrationIntent, type InvasionIntent, type Region, type ScheduledIntent, type State,
} from './index';
import * as processes from './processes';
import * as repertoire from './repertoire';
import { crossingOf, isClosedVacancy, normalizeCrossingValue, routeOf } from './terrain';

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

describe('層C: 仮置きの無支配地域（V5）', () => {
  const START = 12;
  const makeRegion = (controller: string | null, neighbors: string[], extra: Partial<Region> = {}): Region => ({
    controller, occupier: null, occupying_campaign_id: null, occupation_months: 0, neighbors, terrain: 'plain',
    population: 6000, kokudaka: 2000, devastation: 0, garrison: 100, mobilizable_troops: 400, supply_stock: 400, ...extra,
  });

  function layerCWorld(): State {
    return {
      period: { start: [1, 1], end: [1, 6] },
      factions: {
        a: {
          exists: true, status: 'active', head: 'head_a', heir_status: 'none',
          treasury_supply: 200, maintainable_troops: 5000, exhaustion: 0,
        },
        b: {
          exists: true, status: 'active', head: 'head_b', heir_status: 'none',
          treasury_supply: 200, maintainable_troops: 5000, exhaustion: 0,
        },
      },
      persons: {
        head_a: {
          alive: true, faction: 'a', role: 'head', active_campaign_id: null,
          stats: { ambition: 90, leadership: 80, valor: 80, intellect: 85, politics: 85, loyalty: 100 },
        },
        agent_a: {
          alive: true, faction: 'a', role: 'retainer', active_campaign_id: null,
          stats: { ambition: 50, leadership: 50, valor: 50, intellect: 90, politics: 80, loyalty: 90 },
        },
        head_b: {
          alive: true, faction: 'b', role: 'head', active_campaign_id: null,
          stats: { ambition: 50, leadership: 50, valor: 50, intellect: 50, politics: 50, loyalty: 100 },
        },
      },
      regions: {
        home: makeRegion('a', ['prov_vac', 'prov_owned', 'prov_occ', 'real_vac'], { garrison: 300, mobilizable_troops: 800 }),
        prov_vac: makeRegion(null, ['home'], { provisional: true, garrison: 0, mobilizable_troops: 0 }),
        prov_owned: makeRegion('b', ['home'], { provisional: true, garrison: 100 }),
        prov_occ: makeRegion(null, ['home'], {
          provisional: true, occupier: 'b', occupying_campaign_id: 'cmp-occ', occupation_months: 1, garrison: 0, mobilizable_troops: 0,
        }),
        real_vac: makeRegion(null, ['home'], { garrison: 0, mobilizable_troops: 0 }),
      },
      relations: [{ between: ['a', 'b'], kind: 'war' }],
      campaigns: {
        'cmp-occ': {
          attacker: 'b', commander: 'head_b', origin: 'prov_owned', target: 'prov_occ',
          troops_active: 150, supply_carried: 50, supply_line_ok: true, phase: 'occupying',
          contested: false, objective_outcome: null, launch_month: START - 1,
        },
      },
    };
  }

  it('述語 isClosedVacancy とデータ・設定の検証', () => {
    const w = layerCWorld();
    const off = new IncidentConfig({ PROVISIONAL_VACANCY_CLOSED: 0 });
    const on = new IncidentConfig({ PROVISIONAL_VACANCY_CLOSED: 1 });
    expect(isClosedVacancy(off, w.regions.prov_vac)).toBe(false);
    expect(isClosedVacancy(on, w.regions.prov_vac)).toBe(true);
    expect(isClosedVacancy(on, w.regions.prov_owned)).toBe(false);
    expect(isClosedVacancy(on, w.regions.prov_occ)).toBe(false);
    expect(isClosedVacancy(on, w.regions.real_vac)).toBe(false);

    expect(() => new IncidentConfig({ PROVISIONAL_VACANCY_CLOSED: 2 })).toThrow(IncidentValueError);
    expect(() => new IncidentConfig({ PROVISIONAL_VACANCY_CLOSED: -1 })).toThrow(IncidentValueError);
    for (const bad of [false, 'true', 1, null]) {
      const s = layerCWorld();
      (s.regions.prov_vac as any).provisional = bad;
      expect(() => validateInvariants(s)).toThrow(IncidentValueError);
    }
  });

  it('侵攻評価: 印あり無主だけ外れ、支配あり・占領中・印なしは候補に残る。乱数も他候補に影響しない', () => {
    const w = layerCWorld();
    w.persons.head_b.active_campaign_id = 'cmp-occ';
    const on = new IncidentConfig({ PROVISIONAL_VACANCY_CLOSED: 1, INVASION_THRESHOLD: -999 });
    const off = new IncidentConfig({ PROVISIONAL_VACANCY_CLOSED: 0, INVASION_THRESHOLD: -999 });

    const runEval = (cfg: IncidentConfig) => {
      const engine = new IncidentEngine(structuredClone(w), { worldSeed: 7, amplitude: 20, config: cfg });
      const seen: string[] = [];
      const [, trace] = processes.evaluateDecisions(engine.state, cfg, engine.ctx.rng, 20, START, undefined, (ev) => {
        if (ev.attacker === 'a') seen.push(ev.target);
      });
      const entry = trace.find((e) => e.faction === 'a')!;
      return { seen, traces: entry.rng_traces ?? [] };
    };

    const resOn = runEval(on);
    const resOff = runEval(off);
    expect(resOff.seen.sort()).toEqual(['prov_occ', 'prov_owned', 'prov_vac', 'real_vac']);
    expect(resOn.seen.sort()).toEqual(['prov_occ', 'prov_owned', 'real_vac']);
    // 除外しても他の候補の乱数ロール（scope_id と value）は一切変わらない
    const byScope = (arr: typeof resOn.traces) => Object.fromEntries(arr.map((t) => [t.scope_id, t.value]));
    expect(byScope(resOn.traces)['a:prov_vac']).toBeUndefined();
    for (const target of ['prov_owned', 'prov_occ', 'real_vac']) {
      expect(byScope(resOn.traces)[`a:${target}`]).toBe(byScope(resOff.traces)[`a:${target}`]);
    }
  });

  it('出陣（通常・予定）と浸透は provisional_vacancy で拒否される', () => {
    const w = layerCWorld();
    w.persons.head_b.active_campaign_id = 'cmp-occ';
    // 予定の出兵用に仮勢力へ変更した別世界も試す
    const cfg = new IncidentConfig({ PROVISIONAL_VACANCY_CLOSED: 1 });

    // 1. 通常出兵の直接投入
    const e1 = new IncidentEngine(structuredClone(w), { config: cfg });
    e1.ctx.month_index = START;
    const inv: InvasionIntent = {
      attacker_id: 'a', deciding_head_id: 'head_a', commander_id: 'head_a',
      origin_region: 'home', target_region: 'prov_vac',
      troops_requested: 300, supply_requested: 50, priority_score: 200,
    };
    processes.resolveConflictsAndLaunch(e1.ctx, [inv]);
    expect(e1.chronicle.some((i) => i.kind === 'intent_rejected' && i.region_id === 'prov_vac'
      && i.outcome.reason === 'provisional_vacancy')).toBe(true);

    // 2. 予定の出兵
    const ws = structuredClone(w);
    ws.factions.a.stub = {
      replace_with: 'a',
      schedule: [{ id: 'sch-1', month_index: START, action: 'invade', origin: 'home', target: 'prov_vac' }],
    };
    const e2 = new IncidentEngine(ws, { config: cfg });
    e2.ctx.month_index = START;
    const sched: ScheduledIntent = { kind: 'scheduled', faction_id: 'a', entry: ws.factions.a.stub.schedule[0] };
    processes.resolveConflictsAndLaunch(e2.ctx, [sched]);
    expect(e2.chronicle.some((i) => i.kind === 'intent_rejected' && i.region_id === 'prov_vac'
      && i.outcome.reason === 'provisional_vacancy' && i.outcome.scheduled === 'sch-1')).toBe(true);

    // 3. 浸透（計画と開始の両方）
    const wi = structuredClone(w);
    wi.persons.head_b.active_campaign_id = 'cmp-occ';
    wi.regions.home.neighbors = ['prov_vac'];
    wi.regions.prov_owned.neighbors = [];
    wi.regions.prov_occ.neighbors = [];
    wi.regions.real_vac.neighbors = [];
    const e3 = new IncidentEngine(wi, { config: cfg });
    e3.ctx.month_index = START;
    const planned = repertoire.evaluateIntents(e3.state, cfg, e3.ctx.rng, 0, START)
      .filter((i) => i.kind === 'infiltration');
    expect(planned).toHaveLength(0);
    const infIntent: InfiltrationIntent = {
      kind: 'infiltration', actor_id: 'a', deciding_head_id: 'head_a', agent_id: 'agent_a',
      target_region: 'prov_vac', priority_score: 200,
    };
    repertoire.resolveInfiltrations(e3.ctx, [infIntent]);
    expect(e3.chronicle.some((i) => i.kind === 'intent_rejected' && i.region_id === 'prov_vac'
      && i.outcome.kind === 'infiltration' && i.outcome.reason === 'provisional_vacancy')).toBe(true);
  });

  it('進行中の作戦と浸透は中断されず、匿名化しても結果が一致する', () => {
    const w = layerCWorld();
    w.persons.head_b.active_campaign_id = 'cmp-occ';
    // 進行中の浸透を prov_vac に置く
    w.infiltrations = {
      'inf-0': {
        actor: 'a', target_region: 'prov_vac', target_faction: null, agent: 'agent_a',
        progress: 50, phase: 'active', start_month: START - 1, months_active: 1,
      },
    };
    const cfg = new IncidentConfig({ PROVISIONAL_VACANCY_CLOSED: 1 });
    const e1 = new IncidentEngine(structuredClone(w), { config: cfg });
    e1.stepMonth(START);
    expect(e1.state.infiltrations!['inf-0'].phase).not.toBe('aborted');

    // 匿名対照: ID を替えても同型
    const w2 = layerCWorld();
    w2.persons.head_b.active_campaign_id = 'cmp-occ';
    const whole = new IncidentEngine(structuredClone(w2), { config: cfg });
    whole.run(START, START + 2);
    const anon = anonymizedWorld(structuredClone(w2), []);
    const hidden = new IncidentEngine(anon.world, { config: cfg });
    hidden.run(START, START + 2);
    expect(restoreIds(hidden.chronicle, anon.maps)).toStrictEqual(whole.chronicle);
  });
});

describe('層A の土台: crossings の拡張と正規化（V6(h)/(i)/(j)）', () => {
  it('crossingOf と routeOf は文字列とオブジェクトで障害が同じで、格だけを読み分ける（V6(i)）', () => {
    const w = tinyWorld();
    w.regions.r1.crossings = { r2: 'pass' };
    w.regions.r2.crossings = { r1: 'pass' };
    expect(crossingOf(w.regions, 'r1', 'r2')).toBe('pass');
    expect(routeOf(w.regions, 'r1', 'r2')).toBe('unknown');

    w.regions.r1.crossings = { r2: { obstacle: 'pass', route: 'mountain_road' } };
    w.regions.r2.crossings = { r1: { obstacle: 'pass', route: 'mountain_road' } };
    expect(crossingOf(w.regions, 'r1', 'r2')).toBe('pass');
    expect(routeOf(w.regions, 'r1', 'r2')).toBe('mountain_road');
    expect(crossingOf(w.regions, null, 'r2')).toBe('none');
    expect(routeOf(w.regions, null, 'r2')).toBe('unknown');
    expect(() => validateInvariants(w)).not.toThrow();
  });

  it('未知の格・unknown の記述・余分なキー・非対称・neighbors 外の辺を拒否する（V6(h)）', () => {
    expect(() => normalizeCrossingValue({ obstacle: 'none', route: 'unknown' })).toThrow(IncidentValueError);
    expect(() => normalizeCrossingValue({ obstacle: 'none', route: 'freeway' })).toThrow(IncidentValueError);
    expect(() => normalizeCrossingValue({ obstacle: 'none', route: 'highway', extra: 1 })).toThrow(IncidentValueError);
    expect(() => normalizeCrossingValue({ obstacle: 'none' })).toThrow(IncidentValueError);
    expect(() => normalizeCrossingValue({ route: 'highway' })).toThrow(IncidentValueError);

    // 文字列とオブジェクトの片側非対称
    const w1 = tinyWorld();
    w1.regions.r1.crossings = { r2: { obstacle: 'pass', route: 'mountain_road' } };
    w1.regions.r2.crossings = { r1: 'pass' };
    expect(() => validateInvariants(w1)).toThrow(IncidentValueError);

    // obstacle=none + route の片側省略は非対称
    const w2 = tinyWorld();
    w2.regions.r1.crossings = { r2: { obstacle: 'none', route: 'highway' } };
    delete w2.regions.r2.crossings;
    expect(() => validateInvariants(w2)).toThrow(IncidentValueError);

    // 文字列 none と未記載は正規化後に一致する
    const w3 = tinyWorld();
    w3.regions.r1.crossings = { r2: 'none' };
    delete w3.regions.r2.crossings;
    expect(() => validateInvariants(w3)).not.toThrow();
  });

  it('stripMixedEdges は格の付いた混合辺を外した世界・1辺だけ残した世界の両方で検証を通す（V6(j)）', () => {
    const w = tinyWorld();
    w.regions.r3 = {
      controller: null, occupier: null, occupying_campaign_id: null, occupation_months: 0,
      neighbors: ['r1', 'r2'], terrain: 'plain', provisional: true,
      crossings: {
        r1: { obstacle: 'none', route: 'mountain_road' },
        r2: { obstacle: 'pass', route: 'trail' },
      },
      population: 4000, kokudaka: 1000, devastation: 0, garrison: 200, mobilizable_troops: 0, supply_stock: 200,
    };
    w.regions.r1.neighbors = ['r2', 'r3'];
    w.regions.r1.crossings = { r2: 'pass', r3: { obstacle: 'none', route: 'mountain_road' } };
    w.regions.r2.neighbors = ['r1', 'r3'];
    w.regions.r2.crossings = { r1: 'pass', r3: { obstacle: 'pass', route: 'trail' } };
    expect(() => validateInvariants(w)).not.toThrow();

    const oldIds = new Set(['r1', 'r2']);
    const newIds = ['r3'];
    const noneKept = stripMixedEdges(w, oldIds, newIds, []);
    expect(() => validateInvariants(noneKept)).not.toThrow();
    expect(noneKept.regions.r3.crossings).toBeUndefined();
    expect(noneKept.regions.r1.crossings).toEqual({ r2: 'pass' });

    const oneKept = stripMixedEdges(w, oldIds, newIds, ['r1~r3']);
    expect(() => validateInvariants(oneKept)).not.toThrow();
    expect(oneKept.regions.r3.crossings).toEqual({ r1: { obstacle: 'none', route: 'mountain_road' } });
    expect(oneKept.regions.r2.crossings).toEqual({ r1: 'pass' });
  });
});
