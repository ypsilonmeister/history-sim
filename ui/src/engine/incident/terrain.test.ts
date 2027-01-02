/** 地形と経路の障害（§11-21）。人工世界で、共有関数・合戦・戦死・侵攻評価・兵糧を調べる（固有名・史実の年は使わない）。 */
import { describe, expect, it } from 'vitest';
import { anonymizedWorld, restoreIds } from '../integration/transforms';
import {
  IncidentConfig, IncidentEngine, IncidentValueError, validateInvariants, type Crossing, type InvasionIntent, type Region, type State,
} from './index';
import { launchSupply } from './schedule';
import * as processes from './processes';
import { battlefieldDefense, crossingOf, crossingSupplyPercent } from './terrain';

const START = 12;

const region = (controller: string, neighbors: string[], extra: Partial<Region> = {}): Region => ({
  controller, occupier: null, occupying_campaign_id: null, occupation_months: 0, neighbors, terrain: 'plain',
  population: 4000, kokudaka: 1000, devastation: 0, garrison: 200, mobilizable_troops: 0, supply_stock: 400, ...extra,
});
const faction = (head: string) => ({
  exists: true, status: 'active', head, heir_status: 'none', treasury_supply: 100, maintainable_troops: 5000, exhaustion: 0,
});
const person = (fid: string, stats: Record<string, number> = {}) => ({
  alive: true, faction: fid, role: 'head', active_campaign_id: null,
  stats: { ambition: 50, leadership: 50, valor: 50, intellect: 50, politics: 50, loyalty: 80, ...stats },
});

/** 出撃元 r1（a）と目標 r2（b）。障害 crossing は r1~r2 の辺。 */
function world(crossing: Crossing | null, target: Partial<Region> = {}, origin: Partial<Region> = {}): State {
  const edge = (to: string) => (crossing === null ? {} : { crossings: { [to]: crossing } });
  return {
    period: { start: [1, 1], end: [3, 12] },
    factions: { a: faction('head_a'), b: faction('head_b') },
    persons: { head_a: person('a'), head_b: person('b') },
    regions: {
      r1: region('a', ['r2'], { garrison: 600, mobilizable_troops: 1000, ...edge('r2'), ...origin }),
      r2: region('b', ['r1'], { ...edge('r1'), ...target }),
    },
    relations: [{ between: ['a', 'b'], kind: 'war' }],
    campaigns: {},
  };
}

const marching = (state: State, supply = 999, launch = START): State => {
  state.campaigns.c1 = {
    attacker: 'a', commander: 'head_a', origin: 'r1', target: 'r2', troops_active: 300, supply_carried: supply,
    supply_line_ok: true, phase: 'marching', contested: false, objective_outcome: null, launch_month: launch,
  };
  state.persons.head_a.active_campaign_id = 'c1';
  return state;
};

const fight = (state: State, cfg = new IncidentConfig(), month = START) => {
  const engine = new IncidentEngine(state, { config: cfg });
  engine.ctx.month_index = month;
  processes.resolveCampaignsAndBattles(engine.ctx);
  validateInvariants(engine.state);
  return engine;
};
const outcomeOf = (engine: IncidentEngine) =>
  engine.chronicle.find((i) => i.kind === 'battle')!.outcome.battle_outcome;

describe('共有する関数', () => {
  const regions = world('pass').regions;
  const cfg = new IncidentConfig();

  it('crossings が無い・origin が無い辺は none', () => {
    expect(crossingOf(regions, 'r1', 'r2')).toBe('pass');
    expect(crossingOf(world(null).regions, 'r1', 'r2')).toBe('none');
    expect(crossingOf(regions, null, 'r2')).toBe('none');
  });

  it('battlefieldDefense は面の地形と辺の障害の和', () => {
    const r = world('pass', { terrain: 'mountain' }).regions;
    expect(battlefieldDefense(cfg, r, 'r1', 'r2')).toBe(20 + 20);
    expect(battlefieldDefense(cfg, r, null, 'r2')).toBe(20);
    expect(crossingSupplyPercent(cfg, r, 'r1', 'r2')).toBe(140);
  });

  it('CROSSING_DEFENSE.pass を上書きすると、合戦の守備修正も戦死の危険も同じ定義で変わる', () => {
    const state = world('pass', { terrain: 'hill' });
    const risk = (pass: number) => processes.commanderDeathRisk(
      state, new IncidentConfig({ CROSSING_DEFENSE: { none: 0, river: 10, pass } }),
      'r2', 'a', { leadership: 50, intellect: 50 }, { leadership: 50, valor: 50 }, 100, 50, 'r1',
    );
    const cut = risk(0);
    const full = risk(20);
    expect(cut).toBeLessThan(full);
    // 辺を使わない（null）ときは pass を 0 にしたときと同じ（地形だけ）
    expect(processes.commanderDeathRisk(
      state, cfg, 'r2', 'a', { leadership: 50, intellect: 50 }, { leadership: 50, valor: 50 }, 100, 50, null,
    )).toBe(cut);
  });

  it('戦死: 本領の守備側は障害を見ない', () => {
    const state = world('pass', { terrain: 'hill' });
    const home = (route: string | null) => processes.commanderDeathRisk(
      state, cfg, 'r2', 'b', { leadership: 50, intellect: 50 }, { leadership: 50, valor: 50 }, 100, 50, route,
    );
    expect(home('r1')).toBe(home(null));
  });
});

describe('検証', () => {
  const check = (mutate: (s: State) => void) => {
    const s = world('pass');
    mutate(s);
    return () => validateInvariants(s);
  };
  it('対称な crossings は通り、省略も通る', () => {
    expect(check(() => undefined)).not.toThrow();
    expect(() => validateInvariants(world(null))).not.toThrow();
  });
  it('未知の値・neighbors に無いキー・非対称は IncidentValueError', () => {
    expect(check((s) => { s.regions.r1.crossings = { r2: 'ford' as Crossing }; s.regions.r2.crossings = { r1: 'ford' as Crossing }; }))
      .toThrow(IncidentValueError);
    expect(check((s) => { s.regions.r1.crossings = { r9: 'pass' }; })).toThrow(IncidentValueError);
    expect(check((s) => { s.regions.r2.crossings = { r1: 'river' }; })).toThrow(IncidentValueError);
    expect(check((s) => { delete s.regions.r2.crossings; })).toThrow(IncidentValueError);
  });
  it('手入れ（set_resource）で terrain・crossings は変えられない', () => {
    for (const field of ['terrain', 'crossings']) {
      const engine = new IncidentEngine(world('pass'), {
        interventions: [{ month_index: START, kind: 'set_resource', target_type: 'region', target_id: 'r2', field, value: 1 }],
      });
      expect(() => engine.run(START, START)).toThrow(IncidentValueError);
    }
  });
});

describe('合戦', () => {
  it('障害なしなら攻撃側が勝ち、pass を越えると守備側が有利になる', () => {
    const outcomes = [null, 'pass'].map((c) => outcomeOf(fight(marching(world(c as Crossing | null, { garrison: 260 })))));
    expect(outcomes[0]).toBe('attacker_victory');
    expect(outcomes[1]).not.toBe('attacker_victory');
  });
});

describe('侵攻評価', () => {
  const cfgWith = (extra: Record<string, unknown> = {}) => new IncidentConfig({ INVASION_THRESHOLD: -999, TERRAIN_EVAL_PERCENT: 100, REGION_SCALE_INCOME: 0, ...extra });
  const scores = (state: State, cfg = cfgWith()) => {
    const engine = new IncidentEngine(state, { config: cfg });
    const [intents, entries] = processes.evaluateDecisions(engine.state, cfg, engine.ctx.rng, 0, START);
    return { intents, entry: entries.find((e) => e.faction === 'a')! };
  };
  const duel = (target: Partial<Region>, crossing: Crossing | null, origin: Partial<Region> = {}) =>
    scores(world(crossing, { garrison: 300, ...target }, origin)).entry.score!;

  it('TERRAIN_EVAL_PERCENT = 0 では、地形があっても従来の評価に一致する', () => {
    const cfg = cfgWith({ TERRAIN_EVAL_PERCENT: 0 });
    expect(scores(world('pass', { garrison: 300, terrain: 'mountain' }), cfg).entry.score)
      .toBe(scores(world(null, { garrison: 300 }), cfg).entry.score);
  });

  it('守備兵を、想定守将の指揮官補正に守備修正を加算した比で換算する', () => {
    // 想定守将 30/30/30 の補正 M = 160。mountain+pass の守備修正 40。出兵 750
    const effVisible = Math.floor(300 * (160 + 40) / 160);
    const plain = duel({}, null);
    expect(plain - duel({ terrain: 'mountain' }, 'pass'))
      .toBe(Math.floor(75000 / 400) - Math.floor(75000 / (effVisible + 100)));
  });

  it('守備兵が同じなら、平野・障害なしの目標が山地・峠の目標より選ばれる', () => {
    const state = world(null, { garrison: 300 });
    state.regions.r3 = region('b', ['r1'], { garrison: 300, terrain: 'mountain', crossings: { r1: 'pass' } });
    state.regions.r1.neighbors = ['r2', 'r3'];
    state.regions.r1.crossings = { r3: 'pass' };
    const { intents, entry } = scores(state);
    expect((intents as InvasionIntent[]).map((i) => i.target_region)).toStrictEqual(['r2']);
    expect(entry.target).toBe('r2');
  });

  it('非対称: 山地から平野へ出るほうが、平野から山地へ入るより評価が高い', () => {
    const down = duel({ terrain: 'plain' }, 'pass', { terrain: 'mountain' });
    const up = duel({ terrain: 'mountain' }, 'pass', { terrain: 'plain' });
    expect(down).toBeGreaterThan(up);
  });
});

describe('兵糧', () => {
  it('launchSupply の3引数は従来の値、倍率は出陣の兵糧に掛かる', () => {
    const cfg = new IncidentConfig();
    expect(launchSupply(cfg, 400, 750)).toBe(112);
    expect(launchSupply(cfg, 400, 750, 140)).toBe(156);
    expect(launchSupply(cfg, 100, 750, 140)).toBe(100);
  });

  it('侵攻評価の supply_requested は、辺を越える目標ごとに増える', () => {
    const run = (crossing: Crossing | null) => {
      const cfg = new IncidentConfig({ INVASION_THRESHOLD: -999 });
      const engine = new IncidentEngine(world(crossing, { garrison: 300 }), { config: cfg });
      return (processes.evaluateDecisions(engine.state, cfg, engine.ctx.rng, 0, START)[0][0] as InvasionIntent).supply_requested;
    };
    expect([run(null), run('river'), run('pass')]).toStrictEqual([112, 128, 156]);
  });

  it('予定の出兵（sizeInvasion）にも倍率がかかる', async () => {
    const { sizeInvasion } = await import('./schedule');
    const size = (crossing: Crossing | null) => {
      const engine = new IncidentEngine(world(crossing));
      return sizeInvasion(engine.ctx, {
        attacker_id: 'a', deciding_head_id: 'head_a', commander_id: 'head_a', origin_region: 'r1',
        target_region: 'r2', priority_score: 0, commit_percent: 75,
      } as never).supply_requested;
    };
    expect([size(null), size('pass')]).toStrictEqual([112, 156]);
  });

  it('行軍の初月だけ辺の倍率がかかり、2月目以降は倍率なし', () => {
    const carried = (crossing: Crossing | null, launch: number) => {
      const engine = fight(marching(world(crossing, { garrison: 0 }), 100, launch));
      return engine.state.campaigns.c1.supply_carried;
    };
    // 兵 300・1月の消費 15。pass は 15*140/100 = 21
    expect([carried(null, START), carried('pass', START)]).toStrictEqual([85, 79]);
    expect(carried('pass', START - 1)).toBe(85);
  });
});

describe('固有名に依存しない', () => {
  it('地域・勢力・人物の id を別名にしても、出来事の列が（id の写像を通して）一致する', () => {
    const state = marching(world('pass', { garrison: 260, terrain: 'hill' }), 100);
    const whole = fight(structuredClone(state));
    const anon = anonymizedWorld(structuredClone(state), []);
    expect(anon.world.regions[anon.maps.regions.r1].crossings).toStrictEqual({ [anon.maps.regions.r2]: 'pass' });
    const hidden = fight(anon.world);
    expect(restoreIds(hidden.chronicle, anon.maps)).toStrictEqual(whole.chronicle);
  });

  it('オブジェクト形式の crossings でも匿名化でキーだけが写像され結果が一致する', () => {
    const state = marching(world(null, { garrison: 260, terrain: 'hill' }), 100);
    state.regions.r1.crossings = { r2: { obstacle: 'pass', route: 'mountain_road' } };
    state.regions.r2.crossings = { r1: { obstacle: 'pass', route: 'mountain_road' } };
    const whole = fight(structuredClone(state));
    const anon = anonymizedWorld(structuredClone(state), []);
    expect(anon.world.regions[anon.maps.regions.r1].crossings).toStrictEqual({
      [anon.maps.regions.r2]: { obstacle: 'pass', route: 'mountain_road' },
    });
    const hidden = fight(anon.world);
    expect(restoreIds(hidden.chronicle, anon.maps)).toStrictEqual(whole.chronicle);
  });
});
