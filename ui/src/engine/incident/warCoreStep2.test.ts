/** 戦争コア Step 2（§11-35、Issue #71）: 背後の脅威・名分差・秩序ある退却・脅威床の分配。 */
import { describe, expect, it } from 'vitest';
import { IncidentConfig, IncidentEngine, IncidentValueError, type State } from './index.ts';
import * as probes from './probes.ts';
import * as processes from './processes.ts';
import type { ResourceProbeEvent } from './probes.ts';
import { faction, person, region, START, twoSides } from '../../test-fixtures/twoSides.ts';

/**
 * a の出撃元 o（守備 200、出撃可能兵 400）に、目標 t（b）と、敵 e1（c）・e2（d）が接する。
 * relations は呼び出し側が決める。
 */
function rearWorld(relations: State['relations'], e1 = 800, e2 = 0): State {
  const s = twoSides();
  s.factions.c = faction('head_c'); s.factions.d = faction('head_d');
  s.persons.head_c = person('c'); s.persons.head_d = person('d');
  s.regions = {
    o: region('a', ['t', 'e1', 'e2'], { garrison: 200, mobilizable_troops: 400 }),
    t: region('b', ['o']),
    e1: region('c', ['o'], { mobilizable_troops: e1 }),
    e2: region('d', ['o'], { mobilizable_troops: e2 }),
  };
  s.relations = relations;
  return s;
}
const cfgOf = (o: Partial<IncidentConfig> = {}) => new IncidentConfig(o);

describe('背後の脅威 rear', () => {
  const rel = (kind: string, a: string, b: string) => ({ between: [a, b], kind });
  const rear = (s: State, pct: number, troops = 300) => processes.rearTerm(s, cfgOf({ REAR_THREAT_PERCENT: pct }), 'a', 'o', 't', troops);

  it('既定（0）では常に 0', () => {
    expect(processes.rearTerm(rearWorld([rel('war', 'a', 'c')]), cfgOf(), 'a', 'o', 't', 300)).toBe(0);
  });
  it('整数式どおり: 投入 300 → 留守 200+100=300、脅威 floor(800×75/100)=600、差 300、×100/(300+100)=75', () => {
    const s = rearWorld([rel('war', 'a', 'c'), rel('war', 'a', 'b')]);
    expect(rear(s, 100)).toBe(-75);
    expect(rear(s, 50)).toBe(-37);
    expect(rear(s, 200)).toBe(-150);
  });
  it('目標の地域は脅威に数えない', () => {
    const s = rearWorld([rel('war', 'a', 'b')]);
    s.regions.t.mobilizable_troops = 5000;
    expect(rear(s, 100)).toBe(0);
  });
  it('war と hostile だけを数える（関係なし・同盟は数えない）', () => {
    expect(rear(rearWorld([rel('hostile', 'a', 'c')]), 100)).toBe(-75);
    expect(rear(rearWorld([]), 100)).toBe(0);
    expect(rear(rearWorld([rel('alliance', 'a', 'c')]), 100)).toBe(0);
  });
  it('占領中の敵地域は数えない', () => {
    const s = rearWorld([rel('war', 'a', 'c')]);
    s.regions.e1.occupier = 'b';
    expect(rear(s, 100)).toBe(0);
  });
  it('複数の敵は max を取り、重ねない', () => {
    const one = rearWorld([rel('war', 'a', 'c')], 800, 0);
    const both = rearWorld([rel('war', 'a', 'c'), rel('war', 'a', 'd')], 800, 800);
    expect(rear(both, 100)).toBe(rear(one, 100));
    const bigger = rearWorld([rel('war', 'a', 'c'), rel('war', 'a', 'd')], 800, 1000);
    expect(rear(bigger, 100)).toBe(-floor((750 - 300) * 100 / 400));
  });
  it('留守が脅威以上なら 0（符号は 0 以下）', () => {
    const s = rearWorld([rel('war', 'a', 'c')], 100);
    expect(rear(s, 100)).toBe(0);
  });
  it('内訳の和が score と一致する（端数が出る入力でも）', () => {
    const s = rearWorld([rel('war', 'a', 'c'), rel('war', 'a', 'b')], 777);
    s.regions.t.mobilizable_troops = 300;
    s.factions.a.maintainable_troops = 10000;
    s.regions.o.supply_stock = 5000;
    const evals: probes.InvasionEvaluation[] = [];
    const engine = new IncidentEngine(s, { config: cfgOf({ REAR_THREAT_PERCENT: 77 }) });
    processes.evaluateDecisions(engine.state, engine.ctx.config, engine.ctx.rng, 0, START, undefined, (e) => evals.push(e));
    const ev = evals.find((e) => e.target === 't');
    expect(ev).toBeDefined();
    expect(ev!.terms.rear).toBeLessThan(0);
    expect(Object.values(ev!.terms).reduce((a, b) => a + b, 0)).toBe(ev!.score);
  });
});
const floor = Math.floor;

describe('名分差 pretext', () => {
  const state = (kind: string) => {
    const s = twoSides();
    s.relations = [{ between: ['a', 'b'], kind }];
    return s;
  };
  const pretext = (s: State, p: number, holder: string | null = 'b', month = START) =>
    processes.pretextTerm(s, cfgOf({ HOSTILE_PRETEXT_PENALTY: p }), month, 'a', holder);

  it('P = 0 では 0、既定（§11-51 で 8）では hostile に −8', () => {
    expect(pretext(state('hostile'), 0)).toBe(0);
    expect(processes.pretextTerm(state('hostile'), cfgOf(), START, 'a', 'b')).toBe(-8);
  });
  it('hostile だけに −P。war・関係なし・無主は 0', () => {
    expect(pretext(state('hostile'), 20)).toBe(-20);
    expect(pretext(state('war'), 20)).toBe(0);
    expect(pretext(twoSides({}), 20, 'zz')).toBe(0);
    expect(pretext(state('hostile'), 20, null)).toBe(0);
  });
  it('遺恨で連続的に減り、0 で止まる', () => {
    const s = state('hostile');
    const cfg = cfgOf({ HOSTILE_PRETEXT_PENALTY: 20 });
    for (const [points, expected] of [[0, -20], [5, -15], [20, 0], [30, 0]] as const) {
      s.war_grievances = points ? [{ actor: 'a', opponent: 'b', month_index: START, points }] : [];
      expect(processes.pretextTerm(s, cfg, START, 'a', 'b')).toBe(expected);
    }
  });
  it('justification を変えても減点は変わらない（名分は加点にだけ効く）', () => {
    const run = (points: number) => {
      const s = state('hostile');
      s.invasion_motives = points ? [{
        source: 'test', kind: 'justification', attacker: 'a', defender: 'b', points, start_month: START - 1, expires_month: START + 12,
      } as never] : [];
      return processes.pretextTerm(s, cfgOf({ HOSTILE_PRETEXT_PENALTY: 20 }), START, 'a', 'b');
    };
    expect(run(0)).toBe(-20);
    expect(run(10)).toBe(-20);
  });
});

describe('秩序ある退却 ORDERLY_RETREAT_PERCENT', () => {
  // 攻撃側（領外の戦場 r2 は b の本領）。base risk を固定して share を変える
  const risk = (pct: number, leadership: number, initial: number, isDefender = false) => {
    const s = twoSides();
    return processes.commanderDeathRisk(
      s, cfgOf({ ORDERLY_RETREAT_PERCENT: pct }), 'r2', isDefender ? 'b' : 'a',
      { leadership, intellect: 50 }, { leadership: 50, valor: 50 }, initial, Math.floor(initial / 2), 'r1', isDefender);
  };
  it('100 は補正なし', () => {
    expect(risk(100, 90, 100)).toBe(441); // floor(500 × 150 / 170)
  });
  it('share 100 / 40 / 0 で危険度が式どおり', () => {
    const base = risk(100, 90, 1000); // limit 1080 ≥ 1000 → share 100
    expect(risk(90, 90, 1000)).toBe(floor(base * 90 / 100));
    const base40 = risk(100, 40, 1200); // limit 480 → share 40
    expect(risk(90, 40, 1200)).toBe(floor(base40 * (100 - floor(10 * 40 / 100)) / 100));
    expect(risk(50, 40, 1200)).toBe(floor(base40 * (100 - floor(50 * 40 / 100)) / 100));
    const base0 = risk(100, 0, 1000); // limit 0 → share 0
    expect(risk(1, 0, 1000)).toBe(base0);
  });
  it('守備側は COMMAND_DEFENDER_PERCENT 倍の掌握限度を使う', () => {
    const atk = risk(50, 40, 800, false); // limit 480 → share 60
    const def = risk(50, 40, 800, true); // limit 960 → share 100
    expect(def).toBeLessThan(atk);
  });
  it('閾値をまたぐ入力で戦死の有無が変わる（勝者・全滅の扱いは変わらない）', () => {
    const run = (pct: number) => {
      const s = twoSides();
      const engine = new IncidentEngine(s, { config: cfgOf({ ORDERLY_RETREAT_PERCENT: pct, COMMANDER_DEATH_RISK: 300 }) });
      const traces: never[] = [];
      const args = [engine.ctx, 'c1', 'r2', 'head_a', 'a', { leadership: 90, intellect: 50 }, { leadership: 50, valor: 50 }] as const;
      return [
        processes.evaluateCommanderCasualty(...args, 1000, 600, true, traces, 'r1'),
        processes.evaluateCommanderCasualty(...args, 1000, 600, false, traces, 'r1'),
        processes.evaluateCommanderCasualty(...args, 1000, 1000, true, traces, 'r1'),
      ];
    };
    expect(run(100)).toStrictEqual(['battle', null, 'wipeout']);
    expect(run(50)).toStrictEqual([null, null, 'wipeout']);
  });
});

describe('脅威床の分配 RESERVE_THREAT_SHARED', () => {
  const floors = (shared: number) => {
    const s = twoSides();
    s.regions = {
      r1: region('a', ['e'], { garrison: 700, mobilizable_troops: 100, population: 7000 }),
      r3: region('a', ['e'], { garrison: 700, mobilizable_troops: 100, population: 7000 }),
      e: region('b', ['r1', 'r3'], { mobilizable_troops: 800 }),
    };
    const probe: ResourceProbeEvent[] = [];
    const engine = new IncidentEngine(s, { config: cfgOf({ RESERVE_THREAT_SHARED: shared }) });
    engine.ctx.month_index = START;
    engine.ctx.resourceProbe = (e) => { probe.push(e); };
    processes.mobilizeReserves(engine.ctx);
    return ['r1', 'r3'].map((rid) => probe.find((e) => e.kind === 'reserve_release' && e.rid === rid));
  };
  it('0 は各地域が全量（600）、1 は接する自領の数（2）で割って半分（300）', () => {
    for (const f of floors(0)) expect(f).toMatchObject({ threatFloor: 600 });
    for (const f of floors(1)) expect(f).toMatchObject({ threatFloor: 300 });
  });
});

describe('設定の検証と既定値（§11-35・§11-38）', () => {
  it.each([
    { REAR_THREAT_PERCENT: -1 }, { REAR_THREAT_PERCENT: 201 }, { REAR_THREAT_PERCENT: 1.5 },
    { ORDERLY_RETREAT_PERCENT: 0 }, { ORDERLY_RETREAT_PERCENT: 101 },
    { RESERVE_THREAT_SHARED: 2 }, { HOSTILE_PRETEXT_PENALTY: -1 }, { HOSTILE_PRETEXT_PENALTY: 1.5 },
  ])('範囲外 %j は例外', (bad) => {
    expect(() => new IncidentConfig(bad)).toThrow(IncidentValueError);
  });
  it('§11-38 で C を、§11-51 で名分差と遺恨を既定にする', () => {
    expect(new IncidentConfig()).toMatchObject({
      DEFENDER_LEVY_RETURN_PERCENT: 50, ORDERLY_RETREAT_PERCENT: 90,
      INVASION_MEMORY_MONTHS: 0, REAR_THREAT_PERCENT: 0, HOSTILE_PRETEXT_PENALTY: 8, WAR_GRIEVANCE_EVENT_POINTS: 8,
      INVASION_INTELLECT_NOISE: false, INVASION_FIRST_CONTACT_PERCENT: 0, RESERVE_THREAT_SHARED: 0,
    });
  });
  it('C を含む5キーを明示的に既定値にしても、状態・年代記・判断ログ・乱数カウンターが一致する', () => {
    const run = (cfg: Partial<IncidentConfig>) => {
      const engine = new IncidentEngine(twoSides({ r2: { mobilizable_troops: 800 } }),
        { worldSeed: 3, amplitude: 20, config: new IncidentConfig(cfg) });
      for (let m = START; m < START + 12; m++) engine.stepMonth(m);
      return engine;
    };
    const x = run({});
    const y = run({
      DEFENDER_LEVY_RETURN_PERCENT: 50, ORDERLY_RETREAT_PERCENT: 90,
      REAR_THREAT_PERCENT: 0, HOSTILE_PRETEXT_PENALTY: 8, WAR_GRIEVANCE_EVENT_POINTS: 8, RESERVE_THREAT_SHARED: 0,
    });
    expect(y.state).toStrictEqual(x.state);
    expect(y.chronicle).toStrictEqual(x.chronicle);
    expect(y.decisionLog ?? null).toStrictEqual(x.decisionLog ?? null);
    expect(y.rngCounters).toStrictEqual(x.rngCounters);
  });
});
