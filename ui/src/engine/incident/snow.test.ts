/**
 * Issue #223: 豪雪の辺の季節閉鎖（一般則）の単体テスト。人工世界で機構だけを検証する。
 */
import { describe, expect, it } from 'vitest';
import { anonymizedWorld, restoreIds, timeShiftedWorld } from '../integration/transforms';
import {
  IncidentConfig, IncidentEngine, IncidentValueError, canonicalStateHash, validateInvariants,
  type InvasionIntent, type Region, type State,
} from './index';
import * as processes from './processes';
import { edgeClosed, monthOfIndex, routeClosed, snowClosed } from './terrain';
import { hostileBorderCount } from './targetValue';

const DEC = 12; // 旧暦12月（month_index % 12 === 0）
const OCT = 10;
const APR = 16; // 翌年4月

const reg = (controller: string, neighbors: string[], extra: Partial<Region> = {}): Region => ({
  controller, occupier: null, occupying_campaign_id: null, occupation_months: 0,
  neighbors, terrain: 'plain',
  population: 20000, kokudaka: 3000, devastation: 0, garrison: 200, mobilizable_troops: 1334, supply_stock: 500,
  ...extra,
});

/** r1(a) — r2(b)、r1 — r3(b) の3地域。r1~r2 を豪雪辺にできる。 */
function snowWorld(snow = true): State {
  const stats = { ambition: 90, leadership: 80, valor: 80, intellect: 85, politics: 85, loyalty: 100 };
  const faction = (head: string) => ({
    exists: true, status: 'active' as const, head, heir_status: 'none' as const,
    treasury_supply: 200, maintainable_troops: 10000, exhaustion: 0,
  });
  return {
    period: { start: [1, 1], end: [3, 12] },
    factions: { a: faction('head_a'), b: faction('head_b') },
    persons: {
      head_a: { alive: true, faction: 'a', role: 'head', active_campaign_id: null, stats },
      head_b: { alive: true, faction: 'b', role: 'head', active_campaign_id: null, stats: { ...stats, ambition: 50 } },
    },
    regions: {
      r1: reg('a', ['r2', 'r3'], snow ? { snow_edges: ['r2'] } : {}),
      r2: reg('b', ['r1'], snow ? { snow_edges: ['r1'] } : {}),
      r3: reg('b', ['r1']),
    },
    relations: [{ between: ['a', 'b'], kind: 'war' }],
    campaigns: {},
  };
}

const on = (extra: Record<string, unknown> = {}) => new IncidentConfig({ SNOW_CLOSURE_ENABLED: 1, ...extra });

describe('monthOfIndex', () => {
  it.each([[13, 1], [22, 10], [23, 11], [24, 12], [25, 1], [27, 3], [28, 4], [12, 12], [0, 12]])('%i → %i', (idx, m) => {
    expect(monthOfIndex(idx)).toBe(m);
  });
});

describe('snowClosed / edgeClosed', () => {
  const w = snowWorld();
  it('無効（既定）では snow_edges があっても閉じない', () => {
    const cfg = new IncidentConfig();
    expect(cfg.SNOW_CLOSURE_ENABLED).toBe(0);
    for (let m = 13; m < 25; m++) expect(snowClosed(cfg, w.regions, 'r1', 'r2', m)).toBe(false);
  });
  it('有効なら 11〜3月が閉じ、4〜10月は開く（年跨ぎ・12月の境界を含む）', () => {
    const cfg = on();
    const closed = [];
    for (let m = 13; m < 25; m++) if (snowClosed(cfg, w.regions, 'r1', 'r2', m)) closed.push(monthOfIndex(m));
    expect(closed).toEqual([1, 2, 3, 11, 12]);
    expect(snowClosed(cfg, w.regions, 'r2', 'r1', DEC)).toBe(true);
  });
  it('豪雪辺でない辺と、月の指定を変えた場合', () => {
    expect(snowClosed(on(), w.regions, 'r1', 'r3', DEC)).toBe(false);
    expect(snowClosed(on({ SNOW_CLOSURE_MONTHS: [] }), w.regions, 'r1', 'r2', DEC)).toBe(false);
    expect(snowClosed(on({ SNOW_CLOSURE_MONTHS: [12] }), w.regions, 'r1', 'r2', DEC)).toBe(true);
  });
  it('層A（ROUTE_PASSAGE_ENABLED）の ON/OFF と独立', () => {
    for (const layerA of [0, 1]) {
      const cfg = on({ ROUTE_PASSAGE_ENABLED: layerA });
      expect(edgeClosed(cfg, w.regions, 'r1', 'r2', DEC)).toBe(true);
      expect(edgeClosed(cfg, w.regions, 'r1', 'r2', OCT)).toBe(routeClosed(cfg, w.regions, 'r1', 'r2'));
    }
    expect(edgeClosed(on(), w.regions, 'r1', 'r2')).toBe(false); // 月未指定は雪を見ない
  });
});

describe('検証', () => {
  it.each([[2], [-1], [0.5]])('SNOW_CLOSURE_ENABLED=%s は拒否', (v) => {
    expect(() => new IncidentConfig({ SNOW_CLOSURE_ENABLED: v })).toThrow(IncidentValueError);
  });
  it.each([[[0]], [[13]], [[1.5]], [[1, 1]], [[11, 12, 'x']]])('SNOW_CLOSURE_MONTHS=%j は拒否（無効時も）', (v) => {
    expect(() => new IncidentConfig({ SNOW_CLOSURE_MONTHS: v as number[] })).toThrow(IncidentValueError);
  });
  it('空配列は許可', () => {
    expect(() => new IncidentConfig({ SNOW_CLOSURE_MONTHS: [] })).not.toThrow();
  });
  it('snow_edges の非対称・非隣接・重複は拒否', () => {
    const asym = snowWorld(); delete asym.regions.r2.snow_edges;
    expect(() => validateInvariants(asym)).toThrow(IncidentValueError);
    const nonNb = snowWorld(); nonNb.regions.r1.snow_edges = ['r2', 'r9'];
    expect(() => validateInvariants(nonNb)).toThrow(IncidentValueError);
    const dup = snowWorld(); dup.regions.r1.snow_edges = ['r2', 'r2'];
    expect(() => validateInvariants(dup)).toThrow(IncidentValueError);
    expect(() => validateInvariants(snowWorld())).not.toThrow();
  });
});

describe('行動契約', () => {
  const invasions = (cfg: IncidentConfig, month: number, w = snowWorld()) => {
    const e = new IncidentEngine(w, { config: cfg });
    const [intents] = processes.evaluateDecisions(e.state, cfg, e.ctx.rng, 0, month);
    return (intents.filter((i) => !('kind' in i) || i.kind === 'invasion') as InvasionIntent[]).map((i) => i.target_region);
  };
  const base = { INVASION_THRESHOLD: -999 };

  it('閉鎖月は豪雪辺越えの侵攻候補が外れ、他の辺は残る（地域全体の禁止ではない）', () => {
    expect(invasions(new IncidentConfig(base), DEC)).toEqual(expect.arrayContaining(['r2']));
    expect(invasions(on(base), DEC)).not.toContain('r2');
    expect(invasions(on(base), DEC)).toContain('r3');
    expect(invasions(on(base), OCT)).toContain('r2');
    expect(invasions(on(base), APR)).toContain('r2');
  });

  it('予定の出兵は閉鎖月に snow_closed で却下、開く月は通る', () => {
    const run = (month: number) => {
      const w = snowWorld();
      w.factions.a.stub = {
        replace_with: 'a',
        schedule: [{ id: 'sch', month_index: month, action: 'invade', origin: 'r1', target: 'r2' }],
      };
      const e = new IncidentEngine(w, { config: on() });
      e.ctx.month_index = month;
      processes.resolveConflictsAndLaunch(e.ctx, [{ kind: 'scheduled', faction_id: 'a', entry: w.factions.a.stub.schedule[0] }]);
      return e;
    };
    expect(run(DEC).chronicle.some((i) => i.kind === 'intent_rejected' && i.outcome.reason === 'snow_closed')).toBe(true);
    expect(run(OCT).chronicle.some((i) => i.kind === 'intent_rejected' && i.outcome.reason === 'snow_closed')).toBe(false);
  });

  it('出兵の起動も閉鎖月は snow_closed で却下（評価後の二重保証）', () => {
    const e = new IncidentEngine(snowWorld(), { config: on() });
    e.ctx.month_index = DEC;
    const intent: InvasionIntent = {
      attacker_id: 'a', deciding_head_id: 'head_a', commander_id: 'head_a', origin_region: 'r1', target_region: 'r2',
      troops_requested: 300, supply_requested: 100, priority_score: 0,
    } as InvasionIntent;
    processes.resolveConflictsAndLaunch(e.ctx, [intent]);
    expect(e.chronicle.some((i) => i.kind === 'intent_rejected' && i.outcome.reason === 'snow_closed')).toBe(true);
    expect(Object.keys(e.state.campaigns)).toEqual([]);
  });

  const occupied = (cfg: IncidentConfig, month: number, extra: Partial<State['campaigns'][string]> = {}) => {
    const w = snowWorld();
    w.regions.r2.occupier = 'a'; w.regions.r2.occupying_campaign_id = 'c1'; w.regions.r2.occupation_months = 1;
    w.campaigns.c1 = {
      attacker: 'a', commander: 'head_a', origin: 'r1', target: 'r2', troops_active: 600, supply_carried: 100,
      supply_line_ok: true, phase: 'occupying', contested: false, objective_outcome: 'occupied', launch_month: month - 1,
      ...extra,
    };
    w.persons.head_a.active_campaign_id = 'c1';
    const e = new IncidentEngine(w, { config: cfg });
    e.ctx.month_index = month;
    processes.settleOccupationUpkeep(e.ctx, 'c1');
    return e;
  };

  it('補給線: 閉鎖月は supply_line_ok=false で本国から補充されず、開く月は補充される', () => {
    // need = 600*5/100 = 30。携行100から引かれ、補充が止まっても維持できる（越冬）
    const winter = occupied(on(), DEC);
    expect(winter.state.campaigns.c1.supply_line_ok).toBe(false);
    expect(winter.state.campaigns.c1.supply_carried).toBe(70);
    expect(winter.state.regions.r1.supply_stock).toBe(500);
    const autumn = occupied(on(), OCT, { supply_carried: 0 });
    expect(autumn.state.campaigns.c1.supply_line_ok).toBe(true);
    expect(autumn.state.regions.r1.supply_stock).toBeLessThan(500);
    const off = occupied(new IncidentConfig(), DEC, { supply_carried: 0 });
    expect(off.state.campaigns.c1.supply_line_ok).toBe(true);
  });

  it('補給線: 携行が尽きれば閉鎖月は supply_exhausted、現地調達（FORAGE）併用なら越冬できる', () => {
    const dry = occupied(on(), DEC, { supply_carried: 0 });
    expect(dry.chronicle.some((i) => i.kind === 'supply_exhausted')).toBe(true);
    const forage = occupied(on({ FORAGE_ENABLED: 1 }), DEC, { supply_carried: 0 });
    expect(forage.chronicle.some((i) => i.kind === 'supply_exhausted')).toBe(false);
  });

  it('非隣接の origin と target では雪の閉鎖は発火しない', () => {
    const w = snowWorld();
    w.regions.r4 = reg('a', ['r2']); w.regions.r2.neighbors.push('r4');
    expect(snowClosed(on(), w.regions, 'r4', 'r2', DEC)).toBe(false);
    expect(snowClosed(on(), w.regions, 'r1', 'r9', DEC)).toBe(false);
  });

  it('調略・浸透は閉鎖月でも止まらない', () => {
    const w = snowWorld();
    const cfg = on({ INFILTRATION_THRESHOLD: -999 });
    const e = new IncidentEngine(w, { config: cfg });
    const [intents] = processes.evaluateDecisions(e.state, cfg, e.ctx.rng, 0, DEC);
    const off = new IncidentEngine(snowWorld(), { config: new IncidentConfig({ INFILTRATION_THRESHOLD: -999 }) });
    const [intentsOff] = processes.evaluateDecisions(off.state, off.config, off.ctx.rng, 0, DEC);
    const infil = (xs: typeof intents) => xs.filter((i) => 'kind' in i && i.kind === 'infiltration').length;
    expect(infil(intents)).toBe(infil(intentsOff));
  });

  it('CONCENTRATION=1: 閉鎖辺越えの寄せ兵は合流しない', () => {
    const w = snowWorld();
    w.regions.r2.controller = 'a'; w.regions.r3.controller = 'a';
    const cfg = on({ CONCENTRATION: 1 });
    const names = (m: number) => processes.concentrationShares(w, cfg, 'a', 'r1', m).map(([id]) => id);
    expect(names(DEC)).toEqual(['r1', 'r3']);
    expect(names(OCT)).toEqual(['r1', 'r2', 'r3']);
    expect(processes.concentrationShares(w, new IncidentConfig({ CONCENTRATION: 1 }), 'a', 'r1', DEC).map(([id]) => id))
      .toEqual(['r1', 'r2', 'r3']);
  });

  it('rearTerm は閉鎖月に豪雪辺の脅威を外す（月未指定＝reserveFloor の経路では雪を見ない）', () => {
    const w = snowWorld(); // 目標 r3 に対して r2(b) が r1 の背後の脅威
    w.regions.r1.mobilizable_troops = 300; w.regions.r2.mobilizable_troops = 3000;
    const cfg = on({ REAR_THREAT_PERCENT: 100 });
    const open = processes.rearTerm(w, cfg, 'a', 'r1', 'r3', 300, OCT);
    const closed = processes.rearTerm(w, cfg, 'a', 'r1', 'r3', 300, DEC);
    expect(open).toBeLessThan(0);
    expect(closed).toBe(0);
    expect(processes.rearTerm(w, cfg, 'a', 'r1', 'r3', 300)).toBe(open); // 月未指定は雪を見ない
  });

  it('hostileBorderCount は閉鎖月に豪雪辺を数えない', () => {
    const w = snowWorld();
    const cfg = on();
    expect(hostileBorderCount(w, cfg, 'a', undefined, OCT)).toBe(2);
    expect(hostileBorderCount(w, cfg, 'a', undefined, DEC)).toBe(1);
  });

  it('既定 OFF では月に依らず現行どおり（snow_edges があっても結果が同一）', () => {
    const run = (w: State) => {
      const e = new IncidentEngine(w, { config: new IncidentConfig({ INVASION_THRESHOLD: -999 }) });
      for (let m = 12; m < 16; m++) e.stepMonth(m);
      return JSON.stringify([e.chronicle, e.state.campaigns, e.state.regions.r1.garrison]);
    };
    expect(run(snowWorld(true))).toBe(run(snowWorld(false)));
  });
});

describe('計測フック snowClosureProbe', () => {
  it('候補除外・起動却下・補給線遮断を判定時点で区別して数える（層A閉鎖は候補除外に数えない）', () => {
    const counts = { candidate: 0, scheduled: 0, launch: 0, supply_cut: 0 };
    const cfg = on({ INVASION_THRESHOLD: -999 });
    const e = new IncidentEngine(snowWorld(), { config: cfg });
    e.ctx.snowClosureProbe = (kind) => { counts[kind]++; };
    e.ctx.month_index = DEC;
    processes.evaluateDecisions(e.state, cfg, e.ctx.rng, 0, DEC, undefined, undefined, undefined, undefined, undefined, e.ctx.snowClosureProbe);
    expect(counts.candidate).toBe(2); // a の r1→r2 と b の r2→r1（r1→r3 は雪辺でない）
    processes.resolveConflictsAndLaunch(e.ctx, [{
      attacker_id: 'a', deciding_head_id: 'head_a', commander_id: 'head_a', origin_region: 'r1', target_region: 'r2',
      troops_requested: 300, supply_requested: 100, priority_score: 0,
    } as InvasionIntent]);
    expect(counts.launch).toBe(1);
    // 出発地が健在なら雪の遮断に数える
    const held = snowWorld();
    held.regions.r2.occupier = 'a'; held.regions.r2.occupying_campaign_id = 'c1'; held.regions.r2.occupation_months = 1;
    held.campaigns.c1 = {
      attacker: 'a', commander: 'head_a', origin: 'r1', target: 'r2', troops_active: 600, supply_carried: 100,
      supply_line_ok: true, phase: 'occupying', contested: false, objective_outcome: 'occupied', launch_month: DEC - 1,
    };
    held.persons.head_a.active_campaign_id = 'c1';
    const e1 = new IncidentEngine(held, { config: cfg });
    e1.ctx.snowClosureProbe = (kind) => { counts[kind]++; };
    e1.ctx.month_index = DEC;
    processes.settleOccupationUpkeep(e1.ctx, 'c1');
    expect(counts.supply_cut).toBe(1);
    // 出発地を失った作戦は雪の遮断に数えない
    const w = snowWorld();
    w.regions.r2.occupier = 'a'; w.regions.r2.occupying_campaign_id = 'c1'; w.regions.r2.occupation_months = 1;
    w.regions.r1.controller = 'b';
    w.campaigns.c1 = {
      attacker: 'a', commander: 'head_a', origin: 'r1', target: 'r2', troops_active: 600, supply_carried: 100,
      supply_line_ok: true, phase: 'occupying', contested: false, objective_outcome: 'occupied', launch_month: DEC - 1,
    };
    w.persons.head_a.active_campaign_id = 'c1';
    const e2 = new IncidentEngine(w, { config: cfg });
    e2.ctx.snowClosureProbe = (kind) => { counts[kind]++; };
    e2.ctx.month_index = DEC;
    processes.settleOccupationUpkeep(e2.ctx, 'c1');
    expect(counts.supply_cut).toBe(1);
  });
});

describe('正規化・変換', () => {
  it('snow_edges 未設定の世界ではキーがハッシュ入力に混入しない', () => {
    const w = snowWorld(false);
    const a = canonicalStateHash(w);
    const w2 = structuredClone(w);
    for (const r of Object.values(w2.regions)) expect('snow_edges' in r).toBe(false);
    expect(canonicalStateHash(w2)).toBe(a);
  });
  it('snow_edges の記述順に依らず canonicalStateHash が一致する', () => {
    const w = snowWorld(); w.regions.r3.snow_edges = ['r1']; w.regions.r1.snow_edges = ['r3', 'r2'];
    w.regions.r1.neighbors = ['r2', 'r3'];
    const v = structuredClone(w); v.regions.r1.snow_edges = ['r2', 'r3'];
    expect(canonicalStateHash(w)).toBe(canonicalStateHash(v));
  });
  it('anonymizedWorld / restoreIds が snow_edges を含めて往復する', () => {
    const w = snowWorld();
    const anon = anonymizedWorld(w);
    for (const r of Object.values<any>(anon.world.regions)) {
      for (const n of r.snow_edges ?? []) expect(anon.world.regions[n]).toBeDefined();
    }
    expect(Object.values<any>(anon.world.regions).some((r) => r.snow_edges?.length)).toBe(true);
    const back = restoreIds(anon.world, anon.maps);
    expect(back.regions.r1.snow_edges).toEqual(['r2']);
    expect(back.regions.r2.snow_edges).toEqual(['r1']);
    expect(back.regions.r3.snow_edges).toBeUndefined();
  });
  it('+100年（1200か月）の時間移動で季節閉鎖の結果が変わらない', () => {
    const cfg = on();
    const w = snowWorld();
    const shifted = timeShiftedWorld(w, 100).world;
    for (const m of [10, 11, 12, 13, 15, 16]) {
      expect(snowClosed(cfg, shifted.regions, 'r1', 'r2', m + 1200)).toBe(snowClosed(cfg, w.regions, 'r1', 'r2', m));
    }
  });
});
