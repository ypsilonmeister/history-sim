/** 支配獲得時の余り兵帰還・攻囲中浸透の守備残置・上洛要請の目的地継続と浸透適用（e4-0.55、#448 #280 #384）。 */
import { describe, expect, it } from 'vitest';
import {
  IncidentConfig, IncidentEngine, IncidentValueError, monthIndex, validateInvariants,
  type ConfigValues, type State,
} from './index.ts';
import { transferControl } from './succession.ts';
import { factionTotalTroops } from './state.ts';
import { activePassageRequests } from './relations.ts';
import { infiltrationMotive } from './repertoire.ts';
import { anonymizedWorld, restoreIds, restoreMonths, stripDisplay, timeShiftedWorld } from '../integration/transforms.ts';

const STATS = { leadership: 75, valor: 70, intellect: 80, politics: 75, loyalty: 85, ambition: 70 };
const M = monthIndex(1568, 1);

function makeState(overrides: Partial<State> = {}): State {
  return {
    period: { start: [1568, 1], end: [1569, 12] },
    factions: {
      a: { exists: true, status: 'active', head: 'pa', heir_status: 'known', heirs: [], treasury_supply: 500, maintainable_troops: 2000, exhaustion: 0 },
      b: { exists: true, status: 'active', head: 'pb', heir_status: 'known', heirs: [], treasury_supply: 500, maintainable_troops: 2000, exhaustion: 0 },
      c: { exists: true, status: 'active', head: 'pc', heir_status: 'known', heirs: [], treasury_supply: 500, maintainable_troops: 2000, exhaustion: 0 },
    },
    persons: {
      pa: { alive: true, faction: 'a', role: 'head', active_campaign_id: null, stats: { ...STATS } },
      pa2: { alive: true, faction: 'a', role: 'retainer', active_campaign_id: null, stats: { ...STATS } },
      pa3: { alive: true, faction: 'a', role: 'retainer', active_campaign_id: null, stats: { ...STATS } },
      pb: { alive: true, faction: 'b', role: 'head', active_campaign_id: null, stats: { ...STATS } },
      pc: { alive: true, faction: 'c', role: 'head', active_campaign_id: null, stats: { ...STATS } },
    },
    regions: {
      r1: { controller: 'a', occupier: null, occupying_campaign_id: null, occupation_months: 0, neighbors: ['r2', 'r4'], terrain: 'plain', population: 10000, kokudaka: 3000, devastation: 0, garrison: 400, mobilizable_troops: 300, supply_stock: 300 },
      r2: { controller: 'b', occupier: null, occupying_campaign_id: null, occupation_months: 0, neighbors: ['r1', 'r3'], terrain: 'plain', population: 1000, kokudaka: 300, devastation: 0, garrison: 50, mobilizable_troops: 20, supply_stock: 100 },
      r3: { controller: 'c', occupier: null, occupying_campaign_id: null, occupation_months: 0, neighbors: ['r2'], terrain: 'plain', population: 10000, kokudaka: 3000, devastation: 0, garrison: 500, mobilizable_troops: 400, supply_stock: 300 },
      r4: { controller: 'a', occupier: null, occupying_campaign_id: null, occupation_months: 0, neighbors: ['r1'], terrain: 'plain', population: 10000, kokudaka: 3000, devastation: 0, garrison: 400, mobilizable_troops: 200, supply_stock: 300 },
    },
    relations: [{ between: ['a', 'b'], kind: 'war' }],
    campaigns: {},
    flags: {},
    ...overrides,
  };
}

describe('e4-0.55 の設定既定値と検証', () => {
  it('4つの設定キーは既定1で、0/1以外を拒否する', () => {
    const cfg = new IncidentConfig();
    expect([
      cfg.CONQUEST_RETURN_EXCESS,
      cfg.SIEGE_INFILTRATION_GARRISON,
      cfg.PASSAGE_REQUEST_DESTINATION,
      cfg.PASSAGE_REQUEST_INFILTRATION,
    ]).toEqual([1, 1, 1, 1]);
    for (const key of [
      'CONQUEST_RETURN_EXCESS', 'SIEGE_INFILTRATION_GARRISON',
      'PASSAGE_REQUEST_DESTINATION', 'PASSAGE_REQUEST_INFILTRATION',
    ] as const) {
      for (const bad of [-1, 2, 1.5]) {
        expect(() => new IncidentConfig({ [key]: bad }), `${key}=${bad}`).toThrow(IncidentValueError);
      }
    }
  });
});

describe('CONQUEST_RETURN_EXCESS（支配獲得時の余り兵帰還）', () => {
  it('小さな城を占領定着したとき、popCeiling（と脅威床）を超える余り兵を出撃元と合力元へ返す', () => {
    const s = makeState();
    s.regions.r2.occupier = 'a';
    s.regions.r2.occupying_campaign_id = 'cmp1';
    s.regions.r2.occupation_months = 2;
    s.persons.pa2.active_campaign_id = 'cmp1';
    s.campaigns.cmp1 = {
      attacker: 'a', origin: 'r1', target: 'r2', commander: 'pa2',
      troops_active: 500, supply_carried: 100,
      supply_line_ok: true, phase: 'occupying', contested: false, objective_outcome: null, launch_month: M - 2,
      last_incident_id: 'inc-0', rear_levy: { sources: [['r4', 100]], total: 500 },
    };

    const engOn = new IncidentEngine(structuredClone(s), { config: new IncidentConfig({ CONQUEST_RETURN_EXCESS: 1 }) });
    engOn.ctx.month_index = M;
    transferControl(engOn.ctx, 'cmp1', 'inc-0');
    validateInvariants(engOn.state);
    // r2 の popCeiling = 1000 * 100 / 1000 = 100（隣接 c とは非交戦なので threatFloor = 0）
    expect(engOn.state.regions.r2.garrison).toBe(100);
    // 余り400は r1:320, r4:80 に比例帰還し、総兵数を保存する
    expect(engOn.state.regions.r1.mobilizable_troops).toBe(300 + 320);
    expect(engOn.state.regions.r4.mobilizable_troops).toBe(200 + 80);

    // 切れば従来どおり500全員が r2 に残る
    const engOff = new IncidentEngine(structuredClone(s), { config: new IncidentConfig({ CONQUEST_RETURN_EXCESS: 0 }) });
    engOff.ctx.month_index = M;
    transferControl(engOff.ctx, 'cmp1', 'inc-0');
    expect(engOff.state.regions.r2.garrison).toBe(500);
    expect(engOff.state.regions.r1.mobilizable_troops).toBe(300);
  });

  it('他に帰還できる自領がなければ余り兵もそのまま城に残し、兵を失わない', () => {
    const s = makeState();
    s.regions.r1.controller = 'c';
    s.regions.r4.controller = 'c';
    s.regions.r2.occupier = 'a';
    s.regions.r2.occupying_campaign_id = 'cmp1';
    s.regions.r2.occupation_months = 2;
    s.persons.pa2.active_campaign_id = 'cmp1';
    s.campaigns.cmp1 = {
      attacker: 'a', origin: 'r1', target: 'r2', commander: 'pa2',
      troops_active: 500, supply_carried: 50,
      supply_line_ok: false, phase: 'occupying', contested: false, objective_outcome: null, launch_month: M - 2,
      last_incident_id: 'inc-0',
    };
    const eng = new IncidentEngine(s, { config: new IncidentConfig({ CONQUEST_RETURN_EXCESS: 1 }) });
    eng.ctx.month_index = M;
    transferControl(eng.ctx, 'cmp1', 'inc-0');
    validateInvariants(eng.state);
    expect(eng.state.regions.r2.garrison).toBe(500);
  });
});

describe('SIEGE_INFILTRATION_GARRISON（自軍攻囲中の浸透奪取時の守備残置）', () => {
  it('自軍が囲む城を浸透で取ったとき、popCeiling/2 までの不足分を攻囲軍から残し、残りを帰還させる', () => {
    const s = makeState();
    // r2 を人口10000・荒廃40（popCeiling=600、守備目標300）、守備100（寝返り30）に設定
    s.regions.r2.population = 10000;
    s.regions.r2.kokudaka = 3000;
    s.regions.r2.devastation = 40;
    s.regions.r2.garrison = 100;
    s.persons.pa2.active_campaign_id = 'cmp-s';
    s.campaigns['cmp-s'] = {
      attacker: 'a', origin: 'r1', target: 'r2', commander: 'pa2',
      troops_active: 500, supply_carried: 80,
      supply_line_ok: true, phase: 'besieging', contested: false, objective_outcome: null, launch_month: M - 1,
      last_incident_id: 'inc-s', siege_months: 1,
    };
    s.infiltrations = {
      'inf-1': {
        actor: 'a', agent: 'pa3', target_region: 'r2', target_faction: 'b', progress: 90,
        start_month: M - 3, months_active: 3, phase: 'active', last_incident_id: 'inc-i',
      },
    };
    const eng = new IncidentEngine(structuredClone(s), {
      config: new IncidentConfig({ SIEGE_INFILTRATION_GARRISON: 1, SEAT_RESIST_ENABLED: 0 }),
      amplitude: 0, worldSeed: 0,
    });
    eng.stepMonth(M);
    validateInvariants(eng.state);
    expect(eng.state.regions.r2.controller).toBe('a');
    expect(eng.state.campaigns['cmp-s'].phase).toBe('completed');
    // 月初の荒廃回復なし（r2 が作戦目標のため devastation=40、popCeiling=498、目標249）。
    // 浸透完了時に寝返り30 + 攻囲軍から219 = 249 が城に残り、残り281が出撃元 r1 へ戻る。
    expect(eng.state.regions.r2.garrison).toBe(249);

    // 切れば攻囲軍が丸ごと帰還して守備30前後に留まり、勢力総兵数は ON/OFF で完全一致（兵数保存）
    const engOff = new IncidentEngine(structuredClone(s), {
      config: new IncidentConfig({ SIEGE_INFILTRATION_GARRISON: 0, SEAT_RESIST_ENABLED: 0 }),
      amplitude: 0, worldSeed: 0,
    });
    engOff.stepMonth(M);
    expect(engOff.state.regions.r2.controller).toBe('a');
    expect(engOff.state.campaigns['cmp-s'].phase).toBe('aborted');
    expect(engOff.state.regions.r2.garrison).toBeLessThan(100);
    expect(factionTotalTroops(eng.state, 'a')).toBe(factionTotalTroops(engOff.state, 'a'));
  });
});

describe('PASSAGE_REQUEST_DESTINATION / PASSAGE_REQUEST_INFILTRATION（要請の目的地継続・完了・浸透適用）', () => {
  it('目的地の持ち主本人にも総兵力差を問わず要請を続け、浸透動機にも加点し、目的地が落ちたら要請を終える', () => {
    const s = makeState({
      relations: [],
      passage_requests: [{ requester: 'exile', destination: 'r3', start_month: M, source: 'TEST' }],
    });
    // a が r2（r3 の隣）まで進出しており、c（r3 の持ち主）は a より総兵力が多い
    s.regions.r2.controller = 'a';
    s.regions.r3.garrison = 2500;
    s.regions.r3.mobilizable_troops = 2500;

    const cfgOn = new IncidentConfig({ PASSAGE_REQUEST_DESTINATION: 1, PASSAGE_REQUEST_INFILTRATION: 1 });
    const cfgOff = new IncidentConfig({ PASSAGE_REQUEST_DESTINATION: 0, PASSAGE_REQUEST_INFILTRATION: 0 });

    const reqOn = activePassageRequests(s, cfgOn, M);
    expect(reqOn).toEqual([
      { requester: 'exile', destination: 'r3', acceptor: 'a', target: 'r3', blocker: 'c', holder: 'c' },
    ]);
    expect(activePassageRequests(s, cfgOff, M)).toEqual([]);
    expect(infiltrationMotive(s, cfgOn, M, 'a', 'c', 'r3')).toBe(cfgOn.MOTIVE_REQUEST_POINTS);
    expect(infiltrationMotive(s, cfgOff, M, 'a', 'c', 'r3')).toBe(0);

    // a が r3 を奪取して支配交代月が記録されると、要請は完了し、旧持ち主 c へは渡らない
    s.regions.r3.controller = 'a';
    s.passage_requests![0].fulfilled_month = M;
    expect(activePassageRequests(s, cfgOn, M + 1)).toEqual([]);
    expect(infiltrationMotive(s, cfgOn, M + 1, 'c', 'a', 'r3')).toBe(0);
  });

  it('匿名化と100年時間移動で結果が一致する', () => {
    const s = makeState({
      relations: [{ between: ['a', 'b'], kind: 'war' }],
      passage_requests: [{ requester: 'exile', destination: 'r3', start_month: M, source: 'TEST' }],
    });
    s.regions.r2.controller = 'a';
    const opts: Partial<ConfigValues> = {
      CONQUEST_RETURN_EXCESS: 1, SIEGE_INFILTRATION_GARRISON: 1,
      PASSAGE_REQUEST_DESTINATION: 1, PASSAGE_REQUEST_INFILTRATION: 1,
      INFILTRATION_THRESHOLD: 1, SEAT_RESIST_ENABLED: 0,
    };
    const run = (w: State) => {
      const e = new IncidentEngine(structuredClone(w), { config: new IncidentConfig(opts), worldSeed: 0, amplitude: 0 });
      e.run();
      return { events: e.chronicle, state: e.state };
    };
    const orig = run(s);
    const anon = anonymizedWorld(s);
    const restoredAnon = restoreIds(run(anon.world), anon.maps);
    expect(stripDisplay(restoredAnon.events)).toStrictEqual(stripDisplay(orig.events));
    const { meta: _a, ...anonState } = stripDisplay(restoredAnon.state);
    const { meta: _b, ...origState } = stripDisplay(orig.state);
    expect(anonState).toStrictEqual(origState);

    const shifted = timeShiftedWorld(s, 100);
    const restoredShift = restoreMonths(run(shifted.world), 100);
    expect(restoredShift.events).toStrictEqual(orig.events);
    expect(restoredShift.state).toStrictEqual(orig.state);
  });
});
