/**
 * Issue #136: 層B（目標価値と費用）の単体テスト（V7）および三層統合の匿名対照（V8 / T12）。
 */
import { describe, expect, it } from 'vitest';
import { anonymizedWorld, restoreIds } from '../integration/transforms';
import {
  IncidentConfig, IncidentEngine, IncidentValueError, validateInvariants,
  type InvasionIntent, type Region, type State,
} from './index';
import * as probes from './probes';
import * as processes from './processes';
import {
  attritionCost, holdSupplyDelta, hostileBorderCount, marchSupplyDelta, positionIndex,
  refAppraisedKokudaka, resourceIndex, targetCostTerm, targetValueTerm,
} from './targetValue';

const START = 12;

const makeRegion = (controller: string | null, neighbors: string[], extra: Partial<Region> = {}): Region => ({
  controller, occupier: null, occupying_campaign_id: null, occupation_months: 0, neighbors, terrain: 'plain',
  population: 10000, kokudaka: 3000, devastation: 0, garrison: 200, mobilizable_troops: 800, supply_stock: 500, ...extra,
});

function baseWorld(regions: Record<string, Region>, relations: State['relations'] = [{ between: ['a', 'b'], kind: 'war' }]): State {
  return {
    period: { start: [1, 1], end: [2, 12] },
    factions: {
      a: {
        exists: true, status: 'active', head: 'head_a', heir_status: 'none',
        treasury_supply: 100, maintainable_troops: 10000, exhaustion: 0,
      },
      b: {
        exists: true, status: 'active', head: 'head_b', heir_status: 'none',
        treasury_supply: 100, maintainable_troops: 10000, exhaustion: 0,
      },
    },
    persons: {
      head_a: {
        alive: true, faction: 'a', role: 'head', active_campaign_id: null,
        stats: { ambition: 70, leadership: 70, valor: 70, intellect: 70, politics: 70, loyalty: 100 },
      },
      head_b: {
        alive: true, faction: 'b', role: 'head', active_campaign_id: null,
        stats: { ambition: 50, leadership: 50, valor: 50, intellect: 50, politics: 50, loyalty: 100 },
      },
    },
    regions,
    relations,
    campaigns: {},
  };
}

describe('層B: 目標の価値と費用（V7）', () => {
  it('設定と appraised_kokudaka の検証', () => {
    expect(() => new IncidentConfig({ TARGET_RESOURCE_WEIGHT: -1 })).toThrow(IncidentValueError);
    expect(() => new IncidentConfig({ TARGET_POSITION_WEIGHT: 1.5 })).toThrow(IncidentValueError);
    expect(() => new IncidentConfig({ TARGET_COST_WEIGHT: -5 })).toThrow(IncidentValueError);
    expect(() => new IncidentConfig({ TARGET_VALUE_IN_THRESHOLD: 2 })).toThrow(IncidentValueError);

    const w = baseWorld({ r1: makeRegion('a', []), r2: makeRegion('b', []) });
    w.regions.r2.appraised_kokudaka = 0;
    expect(() => validateInvariants(w)).toThrow(IncidentValueError);
    w.regions.r2.appraised_kokudaka = -100;
    expect(() => validateInvariants(w)).toThrow(IncidentValueError);
    w.regions.r2.appraised_kokudaka = 123.4;
    expect(() => validateInvariants(w)).toThrow(IncidentValueError);
  });

  it('石高が高い候補の点が下がらず、中央値の国と欠測の目標は resource = 0 になる', () => {
    // 4地域: 38000, 200000, 400000, 600000 → 中央値（偶数なので下側）= 200000
    const w = baseWorld({
      r_home: makeRegion('a', ['r_low', 'r_mid', 'r_high', 'r_missing'], { appraised_kokudaka: 400000 }),
      r_low: makeRegion('b', ['r_home'], { appraised_kokudaka: 38000 }),
      r_mid: makeRegion('b', ['r_home'], { appraised_kokudaka: 200000 }),
      r_high: makeRegion('b', ['r_home'], { appraised_kokudaka: 600000 }),
      r_missing: makeRegion('b', ['r_home']),
    });
    const ref = refAppraisedKokudaka(w.regions);
    expect(ref).toBe(200000);

    const cfg = new IncidentConfig({ TARGET_RESOURCE_WEIGHT: 25, INVASION_THRESHOLD: -999 });
    const evals: probes.InvasionEvaluation[] = [];
    const engine = new IncidentEngine(w, { config: cfg });
    processes.evaluateDecisions(engine.state, cfg, engine.ctx.rng, 0, START, undefined, (ev) => evals.push(ev), undefined, ref);

    const byTarget = Object.fromEntries(evals.map((e) => [e.target, e]));
    expect(byTarget.r_high.score).toBeGreaterThanOrEqual(byTarget.r_mid.score);
    expect(byTarget.r_mid.score).toBeGreaterThanOrEqual(byTarget.r_low.score);
    expect(byTarget.r_mid.terms.value).toBe(0);
    expect(Object.is(byTarget.r_mid.terms.value, -0)).toBe(false);
    expect(byTarget.r_missing.terms.value).toBe(0);
    expect(byTarget.r_missing.resource_unknown).toBe(true);
    expect(byTarget.r_mid.resource_unknown).toBeUndefined();
    // 内訳の和が合計点と一致する
    for (const ev of evals) {
      const sum = Object.values(ev.terms).reduce((acc, v) => acc + v, 0);
      expect(ev.score).toBe(sum);
    }
  });

  it('参照値が1件も無い世界で例外が出ず resource = 0 になる', () => {
    const w = baseWorld({
      r1: makeRegion('a', ['r2']),
      r2: makeRegion('b', ['r1']),
    });
    expect(refAppraisedKokudaka(w.regions)).toBeNull();
    expect(resourceIndex(w, 'a', 'r2', null)).toEqual({ resource: 0, unknown: true });
    const cfg = new IncidentConfig({ TARGET_RESOURCE_WEIGHT: 50, INVASION_THRESHOLD: -999 });
    const engine = new IncidentEngine(w, { config: cfg });
    const [, trace] = processes.evaluateDecisions(engine.state, cfg, engine.ctx.rng, 0, START);
    expect(trace.find((e) => e.faction === 'a')!.resource_unknown).toBe(true);
  });

  it('march = 12, hold = 15/15/30 が仕様例・economyProbe の徴収回数と一致し、携行量の差(36)を含めず倍率に対し単調', () => {
    const w = baseWorld({
      r1: makeRegion('a', ['r2'], {
        supply_stock: 50,
        crossings: { r2: { obstacle: 'none', route: 'mountain_road' } },
      }),
      r2: makeRegion('b', ['r1'], {
        garrison: 0, mobilizable_troops: 0,
        crossings: { r1: { obstacle: 'none', route: 'mountain_road' } },
      }),
    });
    w.factions.a.treasury_supply = 50; // origin 50 + treasury 50 = 100

    const makeCfg = (consolidationMonths: number, holdPct = 150) => new IncidentConfig({
      ROUTE_PASSAGE_ENABLED: 1,
      ROUTE_HOLD_PERCENT: { highway: 100, mountain_road: holdPct, trail: holdPct, unknown: 100 },
      CONSOLIDATION_MONTHS: consolidationMonths,
      TARGET_COST_WEIGHT: 25,
    });

    // 600人・倍率140%・維持150%・定着月数2 → march = 42 - 30 = 12, hold = (45 - 30) * 1 = 15, burden = 27, cost = -6
    const cfg2 = makeCfg(2);
    expect(marchSupplyDelta(cfg2, w.regions, 'r1', 'r2', 600)).toBe(12);
    expect(holdSupplyDelta(cfg2, w.regions, 'r1', 'r2', 600)).toBe(15);
    expect(targetCostTerm(w, cfg2, 'a', 'r1', 'r2', 600)).toEqual({ cost: -6, march: 12, hold: 15, burden: 27 });

    // 定着月数 1・2・3 で hold = 15・15・30、かつ同じ合成世界の economyProbe の徴収回数 1・1・2 と一致
    const expectedHolds = [15, 15, 30];
    const expectedUpkeeps = [1, 1, 2];
    for (let i = 0; i < 3; i++) {
      const months = i + 1;
      const cfgM = makeCfg(months);
      expect(holdSupplyDelta(cfgM, w.regions, 'r1', 'r2', 600)).toBe(expectedHolds[i]);

      // 合成世界で占領から定着まで進めて economyProbe の upkeep 徴収回数を数える
      const simW = structuredClone(w);
      simW.regions.r1.supply_stock = 1000;
      simW.factions.a.treasury_supply = 1000;
      simW.campaigns.c1 = {
        attacker: 'a', commander: 'head_a', origin: 'r1', target: 'r2',
        troops_active: 600, supply_carried: 500, supply_line_ok: true, phase: 'marching',
        contested: false, objective_outcome: null, launch_month: START,
      };
      simW.persons.head_a.active_campaign_id = 'c1';
      const engine = new IncidentEngine(simW, { config: cfgM });
      let upkeepCount = 0;
      engine.ctx.economyProbe = (ev) => {
        if (ev.kind === 'upkeep' && ev.cid === 'c1') upkeepCount += 1;
      };
      for (let m = START; m < START + 5; m++) {
        engine.stepMonth(m);
        if (engine.state.regions.r2.controller === 'a') break;
      }
      expect(engine.state.regions.r2.controller).toBe('a');
      expect(upkeepCount).toBe(expectedUpkeeps[i]);
    }

    // 平地・倍率100%・維持100% では cost = +0
    const wFlat = baseWorld({
      r1: makeRegion('a', ['r2'], { crossings: { r2: { obstacle: 'none', route: 'highway' } } }),
      r2: makeRegion('b', ['r1'], { crossings: { r1: { obstacle: 'none', route: 'highway' } } }),
    });
    const flatCost = targetCostTerm(wFlat, makeCfg(2, 100), 'a', 'r1', 'r2', 600);
    expect(flatCost.cost).toBe(0);
    expect(Object.is(flatCost.cost, -0)).toBe(false);

    // 費用は倍率に対して単調（highway >= mountain_road >= trail の順に cost は単調非増加）
    const wTrail = baseWorld({
      r1: makeRegion('a', ['r2'], { supply_stock: 50, crossings: { r2: { obstacle: 'none', route: 'trail' } } }),
      r2: makeRegion('b', ['r1'], { crossings: { r1: { obstacle: 'none', route: 'trail' } } }),
    });
    wTrail.factions.a.treasury_supply = 50;
    const cHigh = targetCostTerm(wFlat, cfg2, 'a', 'r1', 'r2', 250).cost;
    const cMtn = targetCostTerm(w, cfg2, 'a', 'r1', 'r2', 250).cost;
    const cTrail = targetCostTerm(wTrail, cfg2, 'a', 'r1', 'r2', 250).cost;
    expect(cHigh).toBeGreaterThanOrEqual(cMtn);
    expect(cMtn).toBeGreaterThanOrEqual(cTrail);
  });

  it('位置の項: 敵対国境が減る例で正・増える例で負（中央値の国でも）、占領者優先の数え方に従う', () => {
    // 鎖 r1(a) - r2(b) - r3(b) - r4(b)
    // r2 は r1 だけ接する敵地（r2 を取ると (r1,r2) が消え (r2,r3) が増える→±0）
    // r_pocket(b) は r1(a) だけと接する → 取ると敵対国境 1→0、position = +10、重み25で value = +2
    // r_hub(b) は r1(a) と r_e1(b), r_e2(b) と接する → 取ると敵対国境 1→2、position = -10、重み25で value = -3
    const wPocket = baseWorld({
      r1: makeRegion('a', ['r_pocket'], { appraised_kokudaka: 200000 }),
      r_pocket: makeRegion('b', ['r1'], { appraised_kokudaka: 200000 }),
    });
    const cfgPos = new IncidentConfig({ TARGET_RESOURCE_WEIGHT: 25, TARGET_POSITION_WEIGHT: 25 });
    const refPocket = refAppraisedKokudaka(wPocket.regions);
    expect(positionIndex(wPocket, cfgPos, 'a', 'r_pocket')).toBe(10);
    // 中央値の国なので resource = 0 だが position が効き value = floor(250/100) = 2
    expect(targetValueTerm(wPocket, cfgPos, 'a', 'r_pocket', refPocket).value).toBe(2);

    const wHub = baseWorld({
      r1: makeRegion('a', ['r_hub'], { appraised_kokudaka: 200000 }),
      r_hub: makeRegion('b', ['r1', 'r_e1', 'r_e2'], { appraised_kokudaka: 200000 }),
      r_e1: makeRegion('b', ['r_hub'], { appraised_kokudaka: 200000 }),
      r_e2: makeRegion('b', ['r_hub'], { appraised_kokudaka: 200000 }),
    });
    expect(positionIndex(wHub, cfgPos, 'a', 'r_hub')).toBe(-10);
    expect(targetValueTerm(wHub, cfgPos, 'a', 'r_hub', 200000).value).toBe(-3);

    // 占領者優先の数え方: a が b の地域 r_occ_by_a を占領中なら自領に含め、a の地域 r_occ_by_b を b が占領中なら自領に含めない
    const wOcc = baseWorld({
      r_own: makeRegion('a', ['r_occ_by_b']),
      r_occ_by_b: makeRegion('a', ['r_own'], { occupier: 'b', occupying_campaign_id: 'c_b', occupation_months: 1 }),
      r_occ_by_a: makeRegion('b', ['r_b_plain'], { occupier: 'a', occupying_campaign_id: 'c_a', occupation_months: 1 }),
      r_b_plain: makeRegion('b', ['r_occ_by_a']),
    });
    // 敵対国境は (r_own, r_occ_by_b) と (r_occ_by_a, r_b_plain) の 2 組
    expect(hostileBorderCount(wOcc, cfgPos, 'a')).toBe(2);
    // 閉鎖辺は敵対国境に数えない
    wOcc.regions.r_occ_by_a.crossings = { r_b_plain: { obstacle: 'none', route: 'no_route' } };
    wOcc.regions.r_b_plain.crossings = { r_occ_by_a: { obstacle: 'none', route: 'no_route' } };
    const cfgClosed = new IncidentConfig({ ROUTE_PASSAGE_ENABLED: 1, TARGET_POSITION_WEIGHT: 25 });
    expect(hostileBorderCount(wOcc, cfgClosed, 'a')).toBe(1);
  });

  it('依頼の点が十分なら低価値の目標も選ばれ、順位だけモードで閾値の通過集合が変わらない', () => {
    // 依頼で低価値の目標を選べること
    const wReq = baseWorld({
      r1: makeRegion('a', ['r_poor'], { appraised_kokudaka: 500000 }),
      r_poor: makeRegion('b', ['r1'], { appraised_kokudaka: 10000, garrison: 200 }),
    });
    wReq.invasion_motives = [{
      kind: 'request', attacker: 'a', defender: 'b', requester: 'b', target: 'r_poor',
      start_month: START, expires_month: START + 12, points: 200, source: 'test',
    }];
    const cfgReq = new IncidentConfig({ TARGET_RESOURCE_WEIGHT: 50, INVASION_THRESHOLD: 120 });
    const eReq = new IncidentEngine(wReq, { config: cfgReq });
    const [intentsReq] = processes.evaluateDecisions(eReq.state, cfgReq, eReq.ctx.rng, 0, START);
    expect(intentsReq.some((i) => !('kind' in i) && i.target_region === 'r_poor')).toBe(true);

    // 順位だけモード（TARGET_VALUE_IN_THRESHOLD = 0）: 閾値の通過集合は重み 0 と完全に一致するが、選ばれる順は value で逆転する
    const wRank = baseWorld({
      r1: makeRegion('a', ['r_a_poor', 'r_b_rich'], { appraised_kokudaka: 200000, mobilizable_troops: 800 }),
      // r_a_poor は辞書順で先・守備も少し薄いが石高が低い。r_b_rich は石高が高い。どちらも素の点で閾値を通過させる
      r_a_poor: makeRegion('b', ['r1'], { appraised_kokudaka: 30000, garrison: 200 }),
      r_b_rich: makeRegion('b', ['r1'], { appraised_kokudaka: 600000, garrison: 210 }),
      // r_hard は素の点で閾値未満だが石高が非常に高く、THRESHOLD=1 なら通過し得る
      r_hard: makeRegion('b', ['r1'], { appraised_kokudaka: 1500000, garrison: 1500 }),
    });
    wRank.regions.r1.neighbors = ['r_a_poor', 'r_b_rich', 'r_hard'];

    const evalWith = (cfg: IncidentConfig) => {
      const evs: probes.InvasionEvaluation[] = [];
      const eng = new IncidentEngine(structuredClone(wRank), { config: cfg });
      const [intents] = processes.evaluateDecisions(eng.state, cfg, eng.ctx.rng, 0, START, undefined, (ev) => evs.push(ev));
      const passed = evs.filter((e) => e.attacker === 'a' && e.reason !== 'below_threshold').map((e) => e.target).sort();
      const chosen = (intents.find((i) => !('kind' in i) && i.attacker_id === 'a') as InvasionIntent | undefined)?.target_region ?? null;
      return { passed, chosen };
    };

    const baseCfg = new IncidentConfig({ TARGET_RESOURCE_WEIGHT: 0, TARGET_VALUE_IN_THRESHOLD: 0, INVASION_THRESHOLD: 120 });
    const rankOnlyCfg = new IncidentConfig({ TARGET_RESOURCE_WEIGHT: 80, TARGET_VALUE_IN_THRESHOLD: 0, INVASION_THRESHOLD: 120 });
    const baseRes = evalWith(baseCfg);
    const rankRes = evalWith(rankOnlyCfg);
    // 閾値の通過集合は完全に同じ
    expect(rankRes.passed).toEqual(baseRes.passed);
    expect(rankRes.passed).toEqual(['r_a_poor', 'r_b_rich']);
    // 重み0では r_a_poor、順位だけモード＋資源重みでは r_b_rich が選ばれる
    expect(baseRes.chosen).toBe('r_a_poor');
    expect(rankRes.chosen).toBe('r_b_rich');
  });
});

describe('三層統合の匿名対照（V8 / T12）', () => {
  it('山国・平地・低石高の要衝・豊かな遠隔地・別地方の峠の国を含む合成世界で、IDと年を替えても同型', () => {
    const buildSynthetic = (startYear: number): State => ({
      period: { start: [startYear, 5], end: [startYear + 1, 5] },
      factions: {
        north_clan: {
          exists: true, status: 'active', head: 'lord_north', heir_status: 'none',
          treasury_supply: 300, maintainable_troops: 12000, exhaustion: 0,
        },
        south_clan: {
          exists: true, status: 'active', head: 'lord_south', heir_status: 'none',
          treasury_supply: 300, maintainable_troops: 12000, exhaustion: 0,
        },
        west_clan: {
          exists: true, status: 'active', head: 'lord_west', heir_status: 'none',
          treasury_supply: 300, maintainable_troops: 12000, exhaustion: 0,
        },
      },
      persons: {
        lord_north: {
          alive: true, faction: 'north_clan', role: 'head', active_campaign_id: null,
          stats: { ambition: 85, leadership: 75, valor: 75, intellect: 75, politics: 70, loyalty: 100 },
        },
        lord_south: {
          alive: true, faction: 'south_clan', role: 'head', active_campaign_id: null,
          stats: { ambition: 75, leadership: 70, valor: 70, intellect: 70, politics: 70, loyalty: 100 },
        },
        lord_west: {
          alive: true, faction: 'west_clan', role: 'head', active_campaign_id: null,
          stats: { ambition: 80, leadership: 70, valor: 70, intellect: 70, politics: 70, loyalty: 100 },
        },
      },
      regions: {
        // 平地の本拠
        plain_home: makeRegion('north_clan', ['mountain_stub', 'rich_plain', 'key_choke'], {
          appraised_kokudaka: 350000, mobilizable_troops: 900,
          crossings: {
            mountain_stub: { obstacle: 'pass', route: 'trail' },
            rich_plain: { obstacle: 'none', route: 'highway' },
            key_choke: { obstacle: 'river', route: 'mountain_road' },
          },
        }),
        // 仮置きの山国（無主）
        mountain_stub: makeRegion(null, ['plain_home'], {
          terrain: 'mountain', provisional: true, appraised_kokudaka: 40000, garrison: 100, mobilizable_troops: 0,
          crossings: { plain_home: { obstacle: 'pass', route: 'trail' } },
        }),
        // 豊かな遠隔地（幹線）
        rich_plain: makeRegion('south_clan', ['plain_home', 'other_pass_land'], {
          terrain: 'plain', appraised_kokudaka: 620000, garrison: 250, mobilizable_troops: 500,
          crossings: {
            plain_home: { obstacle: 'none', route: 'highway' },
            other_pass_land: { obstacle: 'pass', route: 'mountain_road' },
          },
        }),
        // 低石高の要衝
        key_choke: makeRegion('south_clan', ['plain_home'], {
          terrain: 'hill', appraised_kokudaka: 90000, garrison: 150, mobilizable_troops: 200,
          crossings: { plain_home: { obstacle: 'river', route: 'mountain_road' } },
        }),
        // 別の地方の峠の国（西勢力の山国）
        other_pass_land: makeRegion('west_clan', ['rich_plain'], {
          terrain: 'mountain', appraised_kokudaka: 110000, garrison: 200, mobilizable_troops: 700,
          crossings: { rich_plain: { obstacle: 'pass', route: 'mountain_road' } },
        }),
      },
      relations: [
        { between: ['north_clan', 'south_clan'], kind: 'war' },
        { between: ['south_clan', 'west_clan'], kind: 'war' },
      ],
      campaigns: {},
    });

    const cfg = new IncidentConfig({
      PROVISIONAL_VACANCY_CLOSED: 1,
      ROUTE_PASSAGE_ENABLED: 1,
      TARGET_RESOURCE_WEIGHT: 25,
      TARGET_POSITION_WEIGHT: 25,
      TARGET_COST_WEIGHT: 25,
      ROUTE_HOLD_PERCENT: { highway: 100, mountain_road: 120, trail: 150, unknown: 100 },
    });

    const base = buildSynthetic(1560);
    const engBase = new IncidentEngine(structuredClone(base), { config: cfg, amplitude: 0 });
    engBase.run();
    expect(engBase.chronicle.length).toBeGreaterThan(0);

    // ID 匿名化
    const anon = anonymizedWorld(structuredClone(base), []);
    const engAnon = new IncidentEngine(anon.world, { config: cfg, amplitude: 0 });
    engAnon.run();
    expect(restoreIds(engAnon.chronicle, anon.maps)).toStrictEqual(engBase.chronicle);

    // 年ずらし（1560 → 1660 = +1200か月）
    const shifted = buildSynthetic(1660);
    const engShifted = new IncidentEngine(shifted, { config: cfg, amplitude: 0 });
    engShifted.run();
    const offset = 100 * 12;
    const shiftStr = (v: unknown, delta: number): unknown => {
      if (typeof v === 'string') return v.replace(/cmp-(\d+)-/g, (_m, n) => `cmp-${Number(n) - delta}-`);
      if (Array.isArray(v)) return v.map((x) => shiftStr(x, delta));
      if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, val]) => [k, shiftStr(val, delta)]));
      return v;
    };
    const normalizeMonths = (chron: typeof engBase.chronicle, delta: number) =>
      chron.map((inc) => ({
        kind: inc.kind,
        month: inc.month_index - delta,
        region_id: inc.region_id,
        roles: inc.roles,
        outcome: shiftStr(inc.outcome, delta),
      }));
    expect(normalizeMonths(engShifted.chronicle, offset)).toStrictEqual(normalizeMonths(engBase.chronicle, 0));
  });
});

describe('層B 守備比の費用（#222）', () => {
  it('整数の守備比を先に切り捨て、守備が厚いほど減点する', () => {
    for (const weight of [-1, 1.5, Number.MAX_SAFE_INTEGER + 1])
      expect(() => new IncidentConfig({ TARGET_ATTRITION_WEIGHT: weight })).toThrow(IncidentValueError);
    expect(new IncidentConfig().TARGET_ATTRITION_WEIGHT).toBe(0);
    expect(attritionCost(0, 0, 25)).toBe(0);
    expect(attritionCost(1, 1000, 25)).toBe(0);
    expect(attritionCost(1, 2, 30)).toBe(-9);
    expect(attritionCost(600, 0, 0)).toBe(0);
    expect([0, 100, 300, 600].map(d => attritionCost(d, 600, 25))).toEqual([0, -3, -8, -12]);
  });

  const world = baseWorld({
    home: makeRegion('a', ['hub', 'pocket'], {
      supply_stock: 50, crossings: { hub: { obstacle: 'none', route: 'mountain_road' } },
    }),
    hub: makeRegion('b', ['home', 'east', 'west'], {
      garrison: 200, crossings: { home: { obstacle: 'none', route: 'mountain_road' } },
    }),
    east: makeRegion('b', ['hub']),
    west: makeRegion('b', ['hub']),
    pocket: makeRegion('b', ['home'], { garrison: 0 }),
  });

  world.factions.a.treasury_supply = 50;

  it.each([0, 1])('閾値設定 %i で負の価値・兵糧・損耗を一度ずつ加算する', mode => {
    const evaluate = (position: number, weight: number, threshold: number, rival = 100, supply = 0) => {
      const config = new IncidentConfig({ ROUTE_PASSAGE_ENABLED: 1, TARGET_COST_WEIGHT: supply,
        TARGET_POSITION_WEIGHT: position, TARGET_ATTRITION_WEIGHT: weight,
        TARGET_VALUE_IN_THRESHOLD: mode, INVASION_THRESHOLD: threshold });
      const e = new IncidentEngine(world, { config });
      const rows: probes.InvasionEvaluation[] = [];
      processes.evaluateDecisions(e.state, config, e.ctx.rng, 0, START,
        c => c.target === 'pocket' ? rival - c.score + Math.floor(position / 10) : 0,
        row => { if (row.attacker === 'a') rows.push(row); });
      return rows.find(row => row.target === 'hub')!;
    };
    const base = evaluate(0, 0, 0);
    expect(base.estimate.strength).toBeGreaterThanOrEqual(100);
    expect(base).not.toHaveProperty('net');
    for (const [position, weight, value, cost] of [[25, 0, -3, 0], [0, 16, 0, -4], [25, 16, -3, -4]]) {
      const ev = evaluate(position, weight, base.score);
      expect(ev.terms).toMatchObject({ value, cost });
      expect(ev.terms).not.toHaveProperty('net');
      expect(ev.score).toBe(base.score + value + cost);
      expect(ev.score).toBe(Object.values(ev.terms).reduce((a, b) => a + b));
      if (weight) expect(ev.net).toBe(value + cost);
      expect(ev.reason).toBe(mode ? 'below_threshold' : 'selected');
      // 両者通過時には、素点で1点下の無守備の候補が逆転する。
      expect(evaluate(position, weight, 0, base.score - 1).reason).toBe('lower_priority');
    }
    // 兵糧 −3 と損耗 −1。順位が逆転する境界で二重加算も検出する。
    const combined = evaluate(25, 4, 0, base.score - 10, 25);
    expect(combined.terms).toMatchObject({ value: -3, cost: -4 });
    expect(combined).toMatchObject({ score: base.score - 7, net: -7, reason: 'selected' });
  });

  it('probe の有無で候補・選択・状態・乱数が変わらない', () => {
    function run(probe: boolean) {
      const e = new IncidentEngine(world, { config: new IncidentConfig({ TARGET_ATTRITION_WEIGHT: 25 }), amplitude: 20 });
      const candidates: unknown[] = [];
      e.ctx.invasionScore = c => { candidates.push(c); return 0; };
      if (probe) e.ctx.invasionDecisionProbe = ev => expect(ev.net).toBe(ev.terms.value + ev.terms.cost);
      e.run();
      expect(candidates.length).toBeGreaterThan(0);
      return { candidates, snapshot: e.toSnapshot() };
    }
    expect(run(true)).toStrictEqual(run(false));
  });
});
