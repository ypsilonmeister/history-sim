/** 地形と経路の障害（§11-21）。人工世界で、共有関数・合戦・戦死・侵攻評価・兵糧を調べる（固有名・史実の年は使わない）。 */
import { describe, expect, it } from 'vitest';
import { anonymizedWorld, restoreIds, restoreMonths, timeShiftedWorld } from '../integration/transforms';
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
    expect(battlefieldDefense(cfg, r, 'r1', 'r2')).toBe(30 + 20);
    expect(battlefieldDefense(cfg, r, null, 'r2')).toBe(30);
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
  const cfgWith = (extra: Record<string, unknown> = {}) => new IncidentConfig({ INVASION_THRESHOLD: -999, PRIOR_DEFENSE_PERCENT: 25, ...extra });
  const scores = (state: State, cfg = cfgWith()) => {
    const engine = new IncidentEngine(state, { config: cfg });
    const [intents, entries] = processes.evaluateDecisions(engine.state, cfg, engine.ctx.rng, 0, START);
    return { intents, entry: entries.find((e) => e.faction === 'a')! };
  };
  const duel = (target: Partial<Region>, crossing: Crossing | null, origin: Partial<Region> = {}) =>
    scores(world(crossing, { garrison: 300, ...target }, origin)).entry.score!;

  it('初接触でも動員・守将・地形がそれぞれ勝算に効く', () => {
    const odds = (state: State) => scores(state).entry.motives!.odds;
    const plain = () => world(null, { garrison: 300 });
    const strongCommander = plain();
    strongCommander.persons.head_b.stats.leadership = 90;
    expect(odds(plain())).toBeGreaterThan(odds(strongCommander));
    expect(odds(plain())).toBeGreaterThan(odds(world(null, { garrison: 300, mobilizable_troops: 800 })));
    expect(odds(plain())).toBeGreaterThan(odds(world('pass', { garrison: 300, terrain: 'mountain' })));
  });

  it('勝算・野心は項ごとに整数化し、名分と疲弊を内訳に残す', () => {
    const state = world(null, { garrison: 300 });
    state.persons.head_a.stats.ambition = 93;
    state.relations = [];
    state.factions.a.exhaustion = 7;
    const { entry, intents } = scores(state, cfgWith({ ODDS_WEIGHT_PERCENT: 75, NO_CAUSE_PENALTY: 20 }));
    expect(entry.motives).toMatchObject({ boldness: 37, cause: -20, exhaustion: 7, noise: 0 });
    const m = entry.motives!;
    expect(m.odds_term).toBe(Math.floor(m.odds * 75 / 100));
    expect(entry.score).toBe(m.odds_term + 37 - 20 - 7);
    expect(intents[0]).toMatchObject({ motives: m, priority_score: entry.score });
    expect(scores(state, cfgWith({ ODDS_WEIGHT_PERCENT: 75, NO_CAUSE_PENALTY: 20, INVASION_THRESHOLD: entry.score }))
      .entry.reason).toBe('invade');
    expect(scores(state, cfgWith({ ODDS_WEIGHT_PERCENT: 75, NO_CAUSE_PENALTY: 20, INVASION_THRESHOLD: entry.score! + 1 }))
      .entry.reason).toBe('below_threshold');
  });

  it.each(['war', 'hostile'])('関係 %s なら名分の減点がない', (kind) => {
    const state = world(null);
    state.relations[0].kind = kind;
    expect(scores(state).entry.motives?.cause).toBe(0);
  });

  it('無主かつ無守備なら分母1の有限な勝算になり名分の減点もない', () => {
    const { entry } = scores(world(null, { controller: null, garrison: 0, mobilizable_troops: 800 }));
    expect(entry.motives).toMatchObject({ odds: 123000, cause: 0, intel: 'first_contact' });
  });

  it('知略によって同じ出目の誤差が縮み、符号と振幅0を保つ', () => {
    expect([0, 50, 100].map((intellect) => processes.estimateNoise(0, 40, intellect, 50)))
      .toEqual([-6, -4, -2]);
    expect(processes.estimateNoise(0, 0, 0, 50)).toBe(0);
    expect(processes.estimateNoise(999, 40, 100, 50)).toBe(1);
  });

  it('実戦の観測が保存され、対照変換・同版の復元が守備勢力と経過月を保つ', () => {
    const base = world('pass', { garrison: 300, mobilizable_troops: 800, terrain: 'mountain' });
    const resolved = fight(marching(structuredClone(base)));
    const observation = resolved.state.campaigns.c1.lastDefenderObservation;
    expect(observation).toEqual({ faction: 'b', battleMonth: START });
    base.campaigns.c1 = { ...resolved.state.campaigns.c1 };
    const cfg = cfgWith({ INTEL_MEMORY_MONTHS: 12 });
    const evaluate = (state: State, month: number, faction: string) => {
      const engine = new IncidentEngine(state, { config: cfg });
      return processes.evaluateDecisions(engine.state, cfg, engine.ctx.rng, 0, month)[1]
        .find((e) => e.faction === faction)!;
    };
    const anon = anonymizedWorld(base);
    const shifted = timeShiftedWorld(base);
    for (const [age, intel] of [[12, 'observed'], [13, 'first_contact']] as const) {
      const entry = evaluate(base, START + age, 'a');
      expect(entry.motives?.intel).toBe(intel);
      expect(restoreIds(evaluate(anon.world, START + age, anon.maps.factions.a), anon.maps)).toEqual(entry);
      expect(evaluate(shifted.world, START + age + 1200, 'a')).toEqual(entry);
      expect(restoreMonths(shifted.world).campaigns.c1.lastDefenderObservation).toEqual(observation);
    }
    const withHistory = new IncidentEngine(base, { config: cfg }).toSnapshot();
    expect(scores(IncidentEngine.fromSnapshot(withHistory).state, cfg).entry.motives?.intel).toBe('observed');
    const withoutHistory = structuredClone(withHistory);
    delete withoutHistory.state.campaigns.c1.lastDefenderObservation;
    expect(scores(IncidentEngine.fromSnapshot(withoutHistory).state, cfg).entry.motives?.intel).toBe('first_contact');
    expect(() => IncidentEngine.fromSnapshot({ ...withHistory, rule_version: 'e4-0.12' })).toThrow(IncidentValueError);

    const changedHolder = structuredClone(base);
    changedHolder.factions.c = faction('head_c');
    changedHolder.persons.head_c = person('c');
    changedHolder.regions.r2.controller = 'c';
    expect(scores(changedHolder, cfg).entry.motives?.intel).toBe('first_contact');
  });

  it('振幅0でも同じ守備に初接触では出兵し、観測後は見送る場合がある', () => {
    const state = world('pass', { garrison: 300, mobilizable_troops: 800, terrain: 'mountain' });
    const oldBattle = fight(marching(structuredClone(state))).state.campaigns.c1;
    const first = scores(state).entry.score!;
    state.campaigns.c1 = oldBattle;
    expect(scores(state).entry.score).toBeLessThan(first);
    const cfg = cfgWith({ INVASION_THRESHOLD: first });
    expect(scores(state, cfg).entry.reason).toBe('below_threshold');
    delete state.campaigns.c1.lastDefenderObservation;
    expect(scores(state, cfg).entry.reason).toBe('invade');
  });

  it.each(['ally', 'empty'])('守備兵との実戦が無ければ観測しない（%s）', (type) => {
    const state = marching(world(null, { garrison: type === 'empty' ? 0 : 300 }));
    if (type === 'ally') state.relations[0].kind = 'alliance';
    expect(fight(state).state.campaigns.c1.lastDefenderObservation).toBeUndefined();
  });

  it('振幅が正のときも同じ目標への複数経路で decision の出目を共有する', () => {
    const state = world(null);
    state.regions.r3 = region('a', ['r2'], { mobilizable_troops: 900 });
    state.regions.r2.neighbors.push('r3');
    for (const amplitude of [0, 40]) {
      const engine = new IncidentEngine(state);
      const [, entries] = processes.evaluateDecisions(engine.state, engine.config, engine.ctx.rng, amplitude, START);
      const traces = entries.find((r) => r.faction === 'a')!.rng_traces;
      expect(traces?.map(({ purpose, scope_id, seq }) => [purpose, scope_id, seq])).toEqual(
        amplitude ? [['decision', 'a:r2', 0]] : [],
      );
    }
  });

  it.each([false, true])('観測時の見積もりは同じ入力の戦闘と一致する（占領軍=%s）', (occupied) => {
    const cfg = cfgWith({ MIN_LAUNCH_SUPPLY: 1 });
    const state = world('pass', { garrison: 300, mobilizable_troops: 800, supply_stock: 1 }, { supply_stock: 45 });
    if (occupied) {
      state.factions.c = faction('head_c');
      state.persons.head_c = person('c');
      state.persons.head_c.active_campaign_id = 'occ';
      state.regions.r3 = region('c', ['r2']);
      state.regions.r2.neighbors.push('r3');
      Object.assign(state.regions.r2, { occupier: 'c', occupying_campaign_id: 'occ', occupation_months: 1 });
      state.campaigns.occ = {
        attacker: 'c', commander: 'head_c', origin: 'r3', target: 'r2',
        phase: 'occupying', troops_active: 350, supply_carried: 0,
        contested: false, objective_outcome: 'occupied', supply_line_ok: true, launch_month: START - 1,
      };
    }
    state.campaigns.memory = {
      attacker: 'a', commander: 'head_a', origin: 'r1', target: 'r2',
      phase: 'retreated', troops_active: 0, supply_carried: 0,
      contested: false, objective_outcome: 'repulsed', supply_line_ok: false, launch_month: START - 1,
      lastDefenderObservation: { faction: occupied ? 'c' : 'b', battleMonth: START - 1 },
    };
    const engine = new IncidentEngine(state, { config: cfg });
    engine.ctx.month_index = START;
    const [intents, entries] = processes.evaluateDecisions(engine.state, cfg, engine.ctx.rng, 0, START);
    const entry = entries.find((r) => r.faction === 'a')!;
    let actual: number | undefined;
    engine.ctx.invasionProbe = (event) => {
      if (event.kind === 'battle_power' && event.record.roles.attacker === 'a') {
        actual = Math.floor(event.atkPower * 100 / event.defEff);
        expect(engine.state.regions.r2.supply_stock).toBe(occupied ? 1 : 0);
      }
    };
    processes.resolveConflictsAndLaunch(engine.ctx, intents.filter((intent) => (intent as InvasionIntent).attacker_id === 'a'));
    processes.resolveCampaignsAndBattles(engine.ctx);
    expect(entry.motives?.intel).toBe('observed');
    expect(actual).toBe(entry.motives?.odds);
    const launch = engine.chronicle.find((i) => i.kind === 'invasion_launched' && i.roles.attacker === 'a')!;
    expect(launch.outcome.motives).toEqual(entry.motives);
    expect(engine.state.campaigns[launch.campaign_id!].lastDefenderObservation)
      .toEqual({ faction: occupied ? 'c' : 'b', battleMonth: START });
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
});
