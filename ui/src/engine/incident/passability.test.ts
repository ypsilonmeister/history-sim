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
  type Crossing, type InfiltrationIntent, type InvasionIntent, type Region, type RouteGrade, type ScheduledIntent, type State,
} from './index';
import * as processes from './processes';
import * as repertoire from './repertoire';
import { launchSupply, sizeInvasion } from './schedule';
import {
  crossingOf, crossingSupplyPercent, isClosedVacancy, normalizeCrossingValue, routeClosed, routeHoldPercent, routeOf, routeTroops,
} from './terrain';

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
    expect(normalizeTermsForParity({ value: 0, cost: 0 }, true)).toEqual({ value: 0, cost: 0 });
    expect(() => normalizeTermsForParity({ value: 0, cost: -0 }, true)).toThrow();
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

describe('層A の規則: 経路の格（V6(a)〜(h)）', () => {
  const START = 12;
  const routeWorld = (
    route: RouteGrade | null,
    obstacle: Crossing = 'none',
    extra: { origin?: Partial<Region>; target?: Partial<Region> } = {},
  ): State => {
    const edge = (to: string) => (route === null
      ? (obstacle === 'none' ? {} : { crossings: { [to]: obstacle } })
      : { crossings: { [to]: { obstacle, route } } });
    return {
      period: { start: [1, 1], end: [2, 12] },
      factions: {
        a: {
          exists: true, status: 'active', head: 'head_a', heir_status: 'none',
          treasury_supply: 200, maintainable_troops: 10000, exhaustion: 0,
        },
        b: {
          exists: true, status: 'active', head: 'head_b', heir_status: 'none',
          treasury_supply: 200, maintainable_troops: 10000, exhaustion: 0,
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
        ret_b: {
          alive: true, faction: 'b', role: 'retainer', active_campaign_id: null,
          stats: { ambition: 40, leadership: 40, valor: 40, intellect: 40, politics: 40, loyalty: 40 },
        },
      },
      regions: {
        r1: {
          controller: 'a', occupier: null, occupying_campaign_id: null, occupation_months: 0,
          neighbors: ['r2'], terrain: 'plain', ...edge('r2'),
          population: 20000, kokudaka: 3000, devastation: 0, garrison: 200, mobilizable_troops: 1334, supply_stock: 500,
          ...extra.origin,
        },
        r2: {
          controller: 'b', occupier: null, occupying_campaign_id: null, occupation_months: 0,
          neighbors: ['r1'], terrain: 'plain', ...edge('r1'),
          population: 10000, kokudaka: 3000, devastation: 0, garrison: 100, mobilizable_troops: 0, supply_stock: 500,
          ...extra.target,
        },
      },
      relations: [{ between: ['a', 'b'], kind: 'war' }],
      campaigns: {},
    };
  };

  const marchNeed = (cfg: IncidentConfig, troops: number, pct: number) =>
    Math.max(1, Math.floor(Math.floor(troops * cfg.SUPPLY_PER_100_TROOPS / 100) * pct / 100));

  it('V6(a1)(a2)(a3): 兵数上限の単調性、固定兵数での兵糧単調性、上限適用後の再計算値', () => {
    const cfg = new IncidentConfig({ ROUTE_PASSAGE_ENABLED: 1 });
    const grades: RouteGrade[] = ['highway', 'mountain_road', 'trail'];

    // (a1) 希望1000人・障害なし → 1000, 600, 250
    const capped = grades.map((g) => routeTroops(cfg, routeWorld(g).regions, 'r1', 'r2', 1000));
    expect(capped).toEqual([1000, 600, 250]);
    expect(capped[0]).toBeGreaterThanOrEqual(capped[1]);
    expect(capped[1]).toBeGreaterThanOrEqual(capped[2]);

    // (a2) 実際に通す兵数を 250 人・在庫 500・障害なしで固定 → 携行 37, 51, 74 / 初月消費 12, 16, 24
    const carriedFixed = grades.map((g) => launchSupply(cfg, 500, 250, crossingSupplyPercent(cfg, routeWorld(g).regions, 'r1', 'r2')));
    const marchFixed = grades.map((g) => marchNeed(cfg, 250, crossingSupplyPercent(cfg, routeWorld(g).regions, 'r1', 'r2')));
    expect(carriedFixed).toEqual([37, 51, 74]);
    expect(marchFixed).toEqual([12, 16, 24]);

    // (a3) 希望 1000 人で上限が効く場合 → 兵 1000, 600, 250 / 携行 150, 126, 74 / 初月消費 50, 42, 24
    const carriedCapped = grades.map((g, i) => launchSupply(cfg, 500, capped[i], crossingSupplyPercent(cfg, routeWorld(g).regions, 'r1', 'r2')));
    const marchCapped = grades.map((g, i) => marchNeed(cfg, capped[i], crossingSupplyPercent(cfg, routeWorld(g).regions, 'r1', 'r2')));
    expect(carriedCapped).toEqual([150, 126, 74]);
    expect(marchCapped).toEqual([50, 42, 24]);
  });

  it('V6(b): 閉鎖判定（no_route・上限0・上限<MIN_INVASION_TROOPS、最低兵数変更含む）が候補・予定・脅威・退路で揃い、作戦終了帰還は対象外', () => {
    const cases: { cfg: IncidentConfig; route: RouteGrade }[] = [
      { cfg: new IncidentConfig({ ROUTE_PASSAGE_ENABLED: 1 }), route: 'no_route' },
      {
        cfg: new IncidentConfig({
          ROUTE_PASSAGE_ENABLED: 1,
          ROUTE_TROOP_CAP: { highway: null, mountain_road: 600, trail: 0, no_route: 0, unknown: null },
        }),
        route: 'trail',
      },
      {
        cfg: new IncidentConfig({
          ROUTE_PASSAGE_ENABLED: 1,
          MIN_INVASION_TROOPS: 300,
        }),
        route: 'trail', // cap 250 < MIN_INVASION_TROOPS 300
      },
    ];

    for (const { cfg, route } of cases) {
      const w = routeWorld(route, 'none', { origin: { mobilizable_troops: 1000 }, target: { mobilizable_troops: 1000 } });
      expect(routeClosed(cfg, w.regions, 'r1', 'r2')).toBe(true);

      // 1. 候補の列挙から外れる
      const eEval = new IncidentEngine(structuredClone(w), { config: cfg });
      const [intents] = processes.evaluateDecisions(eEval.state, cfg, eEval.ctx.rng, 0, START);
      expect(intents.filter((i) => !('kind' in i) || i.kind === 'invasion')).toHaveLength(0);

      // 2. 予定の出兵は no_passable_route で拒否される
      const ws = structuredClone(w);
      ws.factions.a.stub = {
        replace_with: 'a',
        schedule: [{ id: 'sch-closed', month_index: START, action: 'invade', origin: 'r1', target: 'r2' }],
      };
      const eSched = new IncidentEngine(ws, { config: cfg });
      eSched.ctx.month_index = START;
      processes.resolveConflictsAndLaunch(eSched.ctx, [{ kind: 'scheduled', faction_id: 'a', entry: ws.factions.a.stub.schedule[0] }]);
      expect(eSched.chronicle.some((i) => i.kind === 'intent_rejected' && i.outcome.reason === 'no_passable_route')).toBe(true);

      // 3. 脅威（rearTerm）は閉鎖した辺越しで 0 になる
      const wr = structuredClone(w);
      wr.regions.r3 = {
        controller: 'b', occupier: null, occupying_campaign_id: null, occupation_months: 0,
        neighbors: ['r1'], terrain: 'plain',
        population: 10000, kokudaka: 3000, devastation: 0, garrison: 100, mobilizable_troops: 0, supply_stock: 500,
      };
      wr.regions.r1.neighbors = ['r2', 'r3'];
      const rearCfg = new IncidentConfig({
        ROUTE_PASSAGE_ENABLED: 1,
        MIN_INVASION_TROOPS: cfg.MIN_INVASION_TROOPS,
        ROUTE_TROOP_CAP: cfg.ROUTE_TROOP_CAP,
        REAR_THREAT_PERCENT: 100,
      });
      // r2 は閉鎖しているので、r3 を攻めても r2 からの背後脅威は 0
      expect(processes.rearTerm(wr, rearCfg, 'a', 'r1', 'r3', 800)).toBe(0);

      // 4. 退路: commanderDeathRisk は閉鎖した辺を退路に数えない（NO_ROUTE_RISK_PERCENT が効く）
      const wRisk = routeWorld(route, 'none', { origin: { controller: 'a' }, target: { controller: 'b' } });
      const wOpen = routeWorld('highway', 'none', { origin: { controller: 'a' }, target: { controller: 'b' } });
      const riskClosed = processes.commanderDeathRisk(
        wRisk, cfg, 'r2', 'a', { leadership: 50, intellect: 50 }, { leadership: 50, valor: 50 }, 200, 100, 'r1',
      );
      const riskOpen = processes.commanderDeathRisk(
        wOpen, cfg, 'r2', 'a', { leadership: 50, intellect: 50 }, { leadership: 50, valor: 50 }, 200, 100, 'r1',
      );
      expect(riskClosed).toBeGreaterThan(riskOpen);

      // 5. withdrawFrom は閉鎖した辺を退避先にしない（離散する）
      const wInd = routeWorld(route, 'none', { origin: { controller: 'a', garrison: 400 }, target: { controller: 'a', garrison: 400 } });
      wInd.factions.v = {
        exists: true, status: 'active', head: 'head_v', heir_status: 'none',
        treasury_supply: 100, maintainable_troops: 5000, exhaustion: 0, overlord: 'a', home_region: 'r2',
      };
      wInd.persons.head_v = {
        alive: true, faction: 'v', role: 'head', active_campaign_id: null,
        stats: { ambition: 90, leadership: 60, valor: 60, intellect: 60, politics: 60, loyalty: 80 },
      };
      wInd.factions.a.head_changed_month = START;
      wInd.factions.a.leadership_head_changed_month = START;
      wInd.relations = [{ between: ['a', 'v'], kind: 'subordinate' }];
      const eInd = new IncidentEngine(wInd, { config: cfg });
      eInd.ctx.month_index = START;
      repertoire.resolveVassalIndependence(eInd.ctx, [{
        kind: 'vassal_independence', faction_id: 'v', overlord_id: 'a', deciding_head_id: 'head_v', priority_score: 90,
      }]);
      // r1~r2 が閉鎖しているため r2 の守備隊は r1 へ退避できず r1.garrison は 400 のまま
      expect(eInd.state.regions.r1.garrison).toBe(400);
    }

    // 作戦終了時の帰還は閉鎖判定を通さない（出撃元 r1 へ戻る）
    const cfgNo = new IncidentConfig({ ROUTE_PASSAGE_ENABLED: 1 });
    const wRet = routeWorld('no_route');
    wRet.campaigns.c1 = {
      attacker: 'a', commander: 'head_a', origin: 'r1', target: 'r2',
      troops_active: 300, supply_carried: 50, supply_line_ok: true, phase: 'retreating',
      contested: false, objective_outcome: 'repulsed', launch_month: START - 1,
    };
    wRet.persons.head_a.active_campaign_id = 'c1';
    const eRet = new IncidentEngine(wRet, { config: cfgNo });
    eRet.ctx.month_index = START;
    const beforeMob = eRet.state.regions.r1.mobilizable_troops;
    processes.resolveCampaignsAndBattles(eRet.ctx);
    expect(eRet.state.regions.r1.mobilizable_troops).toBe(beforeMob + 300);
  });

  it('V6(c): 評価・予定・出陣で同じ兵数（上限600）になる', () => {
    const cfg = new IncidentConfig({ ROUTE_PASSAGE_ENABLED: 1, INVASION_THRESHOLD: -999 });
    const w = routeWorld('mountain_road', 'none', { origin: { mobilizable_troops: 1200 } });

    const eEval = new IncidentEngine(structuredClone(w), { config: cfg });
    const [intents] = processes.evaluateDecisions(eEval.state, cfg, eEval.ctx.rng, 0, START);
    const inv = intents.find((i) => !('kind' in i) || i.kind === 'invasion') as InvasionIntent;
    expect(inv.troops_requested).toBe(600);

    const eSize = new IncidentEngine(structuredClone(w), { config: cfg });
    const sized = sizeInvasion(eSize.ctx, {
      attacker_id: 'a', deciding_head_id: 'head_a', commander_id: 'head_a',
      origin_region: 'r1', target_region: 'r2', commit_percent: 75, priority_score: 120,
    });
    expect(sized.troops_requested).toBe(600);

    const eLaunch = new IncidentEngine(structuredClone(w), { config: cfg });
    eLaunch.ctx.month_index = START;
    processes.resolveConflictsAndLaunch(eLaunch.ctx, [{ ...inv, troops_requested: 900 }]);
    const launched = eLaunch.chronicle.find((i) => i.kind === 'invasion_launched')!;
    expect(launched.outcome.troops).toBe(600);
  });

  it('V6(d)(e): 欠測は兵を減らさず route_unknown が付く。峠障害と峠道格は二重計上せず140%のまま', () => {
    const cfg = new IncidentConfig({ ROUTE_PASSAGE_ENABLED: 1, INVASION_THRESHOLD: -999 });
    const wUnk = routeWorld(null, 'none', { origin: { mobilizable_troops: 1200 } });
    const eUnk = new IncidentEngine(wUnk, { config: cfg });
    const [intents, trace] = processes.evaluateDecisions(eUnk.state, cfg, eUnk.ctx.rng, 0, START);
    const inv = intents.find((i) => !('kind' in i) || i.kind === 'invasion') as InvasionIntent;
    expect(inv.troops_requested).toBe(900); // 1200 * 75% で減らない
    expect(trace.find((e) => e.faction === 'a')!.route_unknown).toBe(true);

    // 無効時は route_unknown を付けない
    const cfgOff = new IncidentConfig({ ROUTE_PASSAGE_ENABLED: 0, INVASION_THRESHOLD: -999 });
    const eOff = new IncidentEngine(routeWorld(null, 'none', { origin: { mobilizable_troops: 1200 } }), { config: cfgOff });
    const [, traceOff] = processes.evaluateDecisions(eOff.state, cfgOff, eOff.ctx.rng, 0, START);
    expect(traceOff.find((e) => e.faction === 'a')!).not.toHaveProperty('route_unknown');

    // (e) pass 障害 (140%) + mountain_road 格 (140%) → max(140, 140) = 140%
    const wBoth = routeWorld('mountain_road', 'pass');
    expect(crossingSupplyPercent(cfg, wBoth.regions, 'r1', 'r2')).toBe(140);
    // 占領維持倍率の反映
    const cfgHold = new IncidentConfig({
      ROUTE_PASSAGE_ENABLED: 1,
      ROUTE_HOLD_PERCENT: { highway: 100, mountain_road: 150, trail: 150, unknown: 100 },
    });
    expect(routeHoldPercent(cfgHold, wBoth.regions, 'r1', 'r2')).toBe(150);
    const wOcc = routeWorld('mountain_road', 'none');
    wOcc.regions.r2.occupier = 'a';
    wOcc.regions.r2.occupying_campaign_id = 'c1';
    wOcc.regions.r2.occupation_months = 1;
    wOcc.campaigns.c1 = {
      attacker: 'a', commander: 'head_a', origin: 'r1', target: 'r2',
      troops_active: 600, supply_carried: 100, supply_line_ok: true, phase: 'occupying',
      contested: false, objective_outcome: 'occupied', launch_month: START - 1,
    };
    wOcc.persons.head_a.active_campaign_id = 'c1';
    const eHold = new IncidentEngine(wOcc, { config: cfgHold });
    eHold.ctx.month_index = START;
    processes.settleOccupationUpkeep(eHold.ctx, 'c1');
    // baseNeed = 600*5/100 = 30, 150% = 45 → 100 - 45 = 55
    expect(eHold.state.campaigns.c1.supply_carried).toBe(55);
  });

  it('V6(f): 閉鎖した辺越しでも調略・同盟・浸透は成立する', () => {
    const cfg = new IncidentConfig({ ROUTE_PASSAGE_ENABLED: 1 });
    const w = routeWorld('no_route');
    w.relations = []; // 同盟打診用に中立
    // 共通の強敵 c を追加して同盟動機を作る
    w.factions.c = {
      exists: true, status: 'active', head: 'head_c', heir_status: 'none',
      treasury_supply: 200, maintainable_troops: 20000, exhaustion: 0,
    };
    w.persons.head_c = {
      alive: true, faction: 'c', role: 'head', active_campaign_id: null,
      stats: { ambition: 50, leadership: 50, valor: 50, intellect: 50, politics: 50, loyalty: 100 },
    };
    w.regions.r3 = {
      controller: 'c', occupier: null, occupying_campaign_id: null, occupation_months: 0,
      neighbors: [], terrain: 'plain',
      population: 30000, kokudaka: 5000, devastation: 0, garrison: 5000, mobilizable_troops: 0, supply_stock: 500,
    };
    w.relations = [
      { between: ['a', 'c'], kind: 'war' },
      { between: ['b', 'c'], kind: 'war' },
    ];
    w.persons.head_b.stats.politics = 90;

    // 1. 浸透
    const eInf = new IncidentEngine(structuredClone(w), { config: cfg });
    eInf.ctx.month_index = START;
    repertoire.resolveInfiltrations(eInf.ctx, [{
      kind: 'infiltration', actor_id: 'a', deciding_head_id: 'head_a', agent_id: 'agent_a',
      target_region: 'r2', priority_score: 200,
    }]);
    expect(eInf.chronicle.some((i) => i.kind === 'infiltration_started' && i.region_id === 'r2')).toBe(true);

    // 2. 調略（門=2 を満たすよう a-b 敵対を置く）
    const wInt = structuredClone(w);
    wInt.relations.push({ between: ['a', 'b'], kind: 'hostile' });
    const eInt = new IncidentEngine(wInt, { config: cfg });
    eInt.ctx.month_index = START;
    repertoire.resolveIntrigues(eInt.ctx, [{
      kind: 'intrigue', actor_id: 'a', deciding_head_id: 'head_a', target_kind: 'person',
      target_id: 'ret_b', priority_score: 200,
    }]);
    expect(eInt.chronicle.some((i) => i.kind === 'intrigue_succeeded')).toBe(true);

    // 3. 同盟
    const eAll = new IncidentEngine(structuredClone(w), { config: cfg });
    eAll.ctx.month_index = START;
    repertoire.resolveAlliances(eAll.ctx, [{
      kind: 'alliance', proposer_id: 'a', deciding_head_id: 'head_a', target_id: 'b', priority_score: 120,
    }], new Set());
    expect(eAll.chronicle.some((i) => i.kind === 'alliance_formed')).toBe(true);
  });

  it('V6(g): 閉鎖辺への予定の出兵と予定の同盟打診を両方の順序で入れても、打診単独と同じく同盟が成立する', () => {
    const cfg = new IncidentConfig({ ROUTE_PASSAGE_ENABLED: 1 });
    const buildSchedWorld = (order: 'invade_first' | 'alliance_first') => {
      const w = routeWorld('no_route');
      w.factions.c = {
        exists: true, status: 'active', head: 'head_c', heir_status: 'none',
        treasury_supply: 200, maintainable_troops: 20000, exhaustion: 0,
      };
      w.persons.head_c = {
        alive: true, faction: 'c', role: 'head', active_campaign_id: null,
        stats: { ambition: 50, leadership: 50, valor: 50, intellect: 50, politics: 50, loyalty: 100 },
      };
      w.regions.r3 = {
        controller: 'c', occupier: null, occupying_campaign_id: null, occupation_months: 0,
        neighbors: [], terrain: 'plain',
        population: 30000, kokudaka: 5000, devastation: 0, garrison: 5000, mobilizable_troops: 0, supply_stock: 500,
      };
      w.relations = [{ between: ['a', 'c'], kind: 'war' }, { between: ['b', 'c'], kind: 'war' }];
      w.persons.head_b.stats.politics = 90;
      const invId = order === 'invade_first' ? '01-invade' : '02-invade';
      const relId = order === 'invade_first' ? '02-ally' : '01-ally';
      w.factions.a.stub = {
        replace_with: 'a',
        schedule: [
          { id: invId, month_index: START, action: 'invade', origin: 'r1', target: 'r2' },
          { id: relId, month_index: START, action: 'relation', with: 'b', relation: 'alliance' },
        ],
      };
      return w;
    };

    for (const order of ['invade_first', 'alliance_first'] as const) {
      const w = buildSchedWorld(order);
      const engine = new IncidentEngine(w, { config: cfg });
      engine.ctx.month_index = START;
      const intents: ScheduledIntent[] = w.factions.a.stub!.schedule.map((entry) => ({
        kind: 'scheduled', faction_id: 'a', entry,
      }));
      processes.resolveConflictsAndLaunch(engine.ctx, intents);
      expect(engine.chronicle.map((i) => i.kind)).toEqual(
        order === 'invade_first' ? ['intent_rejected', 'alliance_formed'] : ['alliance_formed', 'intent_rejected'],
      );
      expect(engine.chronicle.find((i) => i.kind === 'intent_rejected')!.outcome.reason).toBe('no_passable_route');
    }
  });

  it('V6(h): 設定表の違反（unknown!=null, no_route!=0, キー過不足, 単調性違反, <100）は ROUTE_PASSAGE_ENABLED=0 でも拒否する', () => {
    expect(() => new IncidentConfig({ ROUTE_PASSAGE_ENABLED: 2 })).toThrow(IncidentValueError);
    expect(() => new IncidentConfig({
      ROUTE_TROOP_CAP: { highway: null, mountain_road: 600, trail: 250, no_route: 0, unknown: 0 },
    })).toThrow(IncidentValueError);
    expect(() => new IncidentConfig({
      ROUTE_TROOP_CAP: { highway: null, mountain_road: 600, trail: 250, no_route: null, unknown: null },
    })).toThrow(IncidentValueError);
    expect(() => new IncidentConfig({
      ROUTE_TROOP_CAP: { highway: 400, mountain_road: 600, trail: 250, no_route: 0, unknown: null },
    })).toThrow(IncidentValueError);
    expect(() => new IncidentConfig({
      ROUTE_TROOP_CAP: { highway: null, mountain_road: 200, trail: 300, no_route: 0, unknown: null },
    })).toThrow(IncidentValueError);
    expect(() => new IncidentConfig({
      ROUTE_TROOP_CAP: { highway: null, mountain_road: 600, trail: 250, no_route: 0 } as any,
    })).toThrow(IncidentValueError);
    expect(() => new IncidentConfig({
      ROUTE_SUPPLY_PERCENT: { highway: 100, mountain_road: 140, trail: 120, unknown: 115 },
    })).toThrow(IncidentValueError);
    expect(() => new IncidentConfig({
      ROUTE_SUPPLY_PERCENT: { highway: 100, mountain_road: 140, trail: 200, unknown: 150 },
    })).toThrow(IncidentValueError);
    expect(() => new IncidentConfig({
      ROUTE_SUPPLY_PERCENT: { highway: 90, mountain_road: 140, trail: 200, unknown: 115 },
    })).toThrow(IncidentValueError);
    expect(() => new IncidentConfig({
      ROUTE_SUPPLY_PERCENT: { highway: 100, mountain_road: 140, trail: 200, unknown: 115, no_route: 100 } as any,
    })).toThrow(IncidentValueError);
    expect(() => new IncidentConfig({
      ROUTE_HOLD_PERCENT: { highway: 120, mountain_road: 100, trail: 150, unknown: 100 },
    })).toThrow(IncidentValueError);
  });
});
