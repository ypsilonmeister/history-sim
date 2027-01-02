/** 仮勢力（§11-18）。人工世界だけを使う（固有名・史実の年は使わない）。 */
import { describe, expect, it } from 'vitest';
import { diffLabel, factionFullLabel, factionLabel, incidentTitle, KIND_LABELS } from '../integration/text';
import { anonymizedWorld, restoreIds, restoreMonths, stripDisplay, timeShiftedWorld } from '../integration/transforms';
import {
  canonicalStateHash, IncidentConfig, IncidentEngine, IncidentValueError, validateInvariants,
  type Incident, type Intervention, type Person, type Region, type ScheduleEntry, type State,
} from './index';
import * as reconcile from './reconcile';
import * as relations from './relations';
import * as repertoire from './repertoire';
import * as processes from './processes';
import { PurposeRNG } from './rng';
import { launchSupply } from './schedule';
import { hasMarchedOn, heldByStubFront } from './state';

const START = 12; // 1年1月

const region = (controller: string, neighbors: string[], extra: Partial<Region> = {}): Region => ({
  controller, occupier: null, occupying_campaign_id: null, occupation_months: 0, neighbors, terrain: 'plain',
  population: 20000, kokudaka: 1000, devastation: 0, garrison: 1000, mobilizable_troops: 800, supply_stock: 100, ...extra,
});

/** 守りが薄く、徴募もしない地域。 */
const weak = (controller: string, neighbors: string[]) => region(controller, neighbors,
  { population: 1000, kokudaka: 0, garrison: 20, mobilizable_troops: 0, supply_stock: 0 });

const faction = (head: string) => ({
  exists: true, status: 'active', head, heir_status: 'unknown', treasury_supply: 200, maintainable_troops: 0,
  exhaustion: 0,
});

const person = (fid: string, stats: Record<string, number> = {}, role = 'head'): Person => ({
  alive: true, faction: fid, role, active_campaign_id: null,
  stats: { ambition: 50, leadership: 50, valor: 50, intellect: 50, politics: 50, loyalty: 80, ...stats },
});

const invade = (month: number, origin: string, target: string, extra: object = {}, id = `${origin}-${target}-${month}`) =>
  ({ id, month_index: month, action: 'invade', origin, target, ...extra }) as ScheduleEntry;
const withdraw = (month: number, target: string, id = `back-${target}-${month}`) =>
  ({ id, month_index: month, action: 'withdraw', target }) as ScheduleEntry;
const relation = (month: number, other: string, kind: string | null, id = `rel-${other}-${month}`) =>
  ({ id, month_index: month, action: 'relation', with: other, relation: kind }) as ScheduleEntry;

const stubOf = (schedule: ScheduleEntry[]) => ({ replace_with: '本データのバッチ', schedule });

/** 仮勢力 s（s1・s2）— 実勢力 a（a1）— 実勢力 b（b1）。a は自分からは攻めない。 */
function world(schedule: ScheduleEntry[] = [], overrides: Record<string, Partial<Region>> = {}): State {
  return {
    period: { start: [1, 1], end: [3, 12] },
    factions: {
      a: faction('head_a'), b: faction('head_b'),
      s: { ...faction('head_s'), name: '試験', stub: stubOf(schedule) },
    },
    persons: {
      head_a: person('a', { ambition: 0, leadership: 0, intellect: 0 }),
      head_b: person('b', { ambition: 0, leadership: 0, intellect: 0 }),
      head_s: person('s'), aide_s: person('s', {}, 'retainer'),
    },
    regions: {
      s1: region('s', ['a1', 's2'], overrides.s1),
      s2: region('s', ['s1'], overrides.s2),
      a1: region('a', ['s1', 'b1'], overrides.a1),
      b1: region('b', ['a1'], overrides.b1),
    },
    relations: [{ between: ['a', 's'], kind: 'hostile' }],
    campaigns: {},
  };
}

const play = (state: State, months: number, options: { interventions?: Intervention[]; amplitude?: number; config?: IncidentConfig } = {}) => {
  const engine = new IncidentEngine(state, { ...options, worldSeed: 7 });
  for (let m = START; m < START + months; m++) engine.stepMonth(m);
  return engine;
};
const ofKind = (engine: IncidentEngine, kind: string) => engine.chronicle.filter((i) => i.kind === kind);
const outcomes = (records: Incident[]) => records.map((i) => i.outcome);
const withoutSchedule = (state: State): State => {
  const copy = structuredClone(state);
  for (const f of Object.values(copy.factions)) if (f.stub) f.stub.schedule = [];
  return copy;
};

describe('S1: 予定の無い仮勢力は自分から動かない', () => {
  /** 野望・資源・不満がそろい、実勢力なら侵攻・外交・謀反が起きる世界。 */
  const restless = (): State => {
    const state = world([], { a1: { garrison: 100, mobilizable_troops: 0 } });
    state.persons.head_s = person('s', { ambition: 100, leadership: 100, intellect: 100, politics: 100 });
    state.persons.aide_s = person('s', { intellect: 90 }, 'retainer');
    state.persons.rebel = person('s', { ambition: 100, loyalty: 5 }, 'retainer');
    state.persons.fav = person('s', {}, 'retainer');
    state.factions.s = { ...state.factions.s, heirs: ['rebel', 'fav'], favored_heir: 'fav' };
    state.persons.target = person('b', { loyalty: 20 }, 'retainer');
    return state;
  };
  const OWN = ['invasion_launched', 'alliance_formed', 'alliance_rejected', 'loyalty_wavered', 'vassal_independence'];
  const byStub = (i: Incident) => Object.values(i.roles).flat().some((v) => ['s', 'head_s', 'aide_s', 'rebel', 'fav'].includes(v!))
    && (OWN.includes(i.kind) || /^(intrigue|infiltration|rebellion|defection)/.test(i.kind));

  it('行動も忠誠の変化も乱数の消費も無い', () => {
    const engine = play(restless(), 6, { amplitude: 40 });
    expect(engine.chronicle.filter(byStub)).toStrictEqual([]);
    expect(engine.state.persons.rebel.stats.loyalty).toBe(5);
    expect(engine.state.persons.fav.stats.loyalty).toBe(80);
    for (const log of engine.decisionLog) {
      expect(log.factions.find((f) => f.faction === 's')).toStrictEqual({ faction: 's', reason: 'stub' });
    }
    expect(Object.keys(engine.rngCounters).filter((k) => /:(s:|s$|rebel|fav|aide_s)/.test(k))).toStrictEqual([]);
  });

  it('対照: 仮勢力の印が無ければ同じ世界で行動する', () => {
    const state = restless();
    delete state.factions.s.stub;
    expect(play(state, 6).chronicle.filter(byStub).length).toBeGreaterThan(0);
  });
});

describe('S2: 予定の出兵', () => {
  it('指定月に予定 ID 付きで出陣し、合戦は因果リンクで辿れる', () => {
    const engine = play(world([invade(START + 2, 's1', 'a1', {}, 'march')]), 3);
    const [launch, ...rest] = ofKind(engine, 'invasion_launched');
    expect(rest).toStrictEqual([]);
    expect(launch).toMatchObject({
      month_index: START + 2, region_id: 'a1', roles: { attacker: 's', attacker_commander: 'head_s' },
      outcome: { scheduled: 'march' },
    });
    const [battle] = ofKind(engine, 'battle');
    expect(battle.causal_links).toContain(launch.incident_id);
    expect(battle.outcome).not.toHaveProperty('scheduled');
  });

  it('兵力は出撃時点の出撃可能兵に割合を掛ける', () => {
    const engine = play(world([invade(START, 's1', 'a1', { commit_percent: 50 })]), 1);
    const [launch] = ofKind(engine, 'invasion_launched');
    expect(launch.outcome.troops).toBe(Math.floor((launch.pre_state_ref.mobilizable_troops as number) / 2));
  });
});

describe('S3: 実行できない予定', () => {
  const cases: [string, (s: State) => void, ScheduleEntry, string][] = [
    ['非隣接', () => {}, invade(START, 's1', 'b1'), 'not_adjacent'],
    ['兵不足', () => {}, invade(START, 's1', 'a1', { commit_percent: 1 }), 'insufficient_resources'],
    ['摂政', (s) => { Object.assign(s.factions.s, { head: null, status: 'regency' }); },
      invade(START, 's1', 'a1'), 'faction_incapacitated'],
    ['幼少の当主（成人の指揮官を指定）', (s) => { s.persons.head_s.birth_month = START - 60; },
      invade(START, 's1', 'a1', { commander: 'aide_s' }), 'faction_incapacitated'],
    ['友好勢力の地域', (s) => { s.relations = [{ between: ['a', 's'], kind: 'alliance' }]; },
      invade(START, 's1', 'a1'), 'target_already_friendly_or_owned'],
  ];
  it.each(cases)('%s は理由を残して状態を変えない', (_name, arrange, entry, reason) => {
    const state = world([entry]);
    arrange(state);
    const engine = play(state, 1);
    expect(outcomes(ofKind(engine, 'intent_rejected'))).toStrictEqual([{ reason, origin: 's1', scheduled: entry.id }]);
    const control = play(withoutSchedule(state), 1);
    for (const key of ['factions', 'persons', 'regions', 'campaigns'] as const) {
      expect(stripDisplay(key === 'factions' ? withoutSchedule(engine.state)[key] : engine.state[key]))
        .toStrictEqual(stripDisplay(control.state[key]));
    }
  });

  it.each<[string, (s: State) => void]>([
    ['死亡', (s) => { Object.assign(s.persons.aide_s, { alive: false, role: 'deceased' }); }],
    ['離籍', (s) => { s.persons.aide_s.faction = 'b'; }],
    ['幼少', (s) => { s.persons.aide_s.birth_month = START - 60; }],
    ['未出生', (s) => {
      delete (s.persons as Record<string, Person>).aide_s;
      s.births = { aide_s: { status: 'pending', father: 'head_s', mother: 'head_s', house: 'h', window: [900, 901], stats: {} } };
    }],
  ])('指定の指揮官が%sなら当主が率いる', (_name, arrange) => {
    const state = world([invade(START, 's1', 'a1', { commander: 'aide_s' })]);
    arrange(state);
    expect(ofKind(play(state, 1), 'invasion_launched')[0].roles.attacker_commander).toBe('head_s');
  });

  it('指定の指揮官が成人の家臣なら、その人物が率いる', () => {
    const engine = play(world([invade(START, 's1', 'a1', { commander: 'aide_s' })]), 1);
    expect(ofKind(engine, 'invasion_launched')[0].roles.attacker_commander).toBe('aide_s');
  });

  const aboutSchedule = (engine: IncidentEngine) =>
    engine.chronicle.filter((i) => i.kind === 'intent_rejected' || i.outcome.scheduled !== undefined);

  it('断絶した仮勢力は何も出さない（当月の病死で断絶した場合も）', () => {
    const gone = world([invade(START, 's1', 'a1')]);
    Object.assign(gone.factions.s, { exists: false, status: 'extinct', head: null });
    gone.relations = [];
    for (const p of [gone.persons.head_s, gone.persons.aide_s]) p.faction = null;
    for (const r of [gone.regions.s1, gone.regions.s2]) r.controller = null;
    expect(aboutSchedule(play(gone, 1))).toStrictEqual([]);

    const dying = world([invade(START, 's1', 'a1'), withdraw(START, 'a1'), relation(START, 'b', 'war')]);
    dying.factions.s.heir_status = 'none';
    Object.assign(dying.persons.head_s, { birth_month: START - 400, health: 'frail', mortality_load: 15200 });
    const engine = play(dying, 1);
    expect(engine.state.factions.s.exists).toBe(false);
    expect(aboutSchedule(engine)).toStrictEqual([]);
  });
});

describe('S3: 出陣の順序', () => {
  it.each([['b1', 'a1'], ['a1', 'b1']])('同じ出撃元の兵は、目標地域ではなく予定 ID 順で取る（先 %s・後 %s）', (first, second) => {
    const state = world([
      invade(START, 's1', second, { commit_percent: 100 }, 'march-2'),
      invade(START, 's1', first, { commit_percent: 100 }, 'march-1'),
    ]);
    state.regions.s1.neighbors = ['a1', 'b1', 's2'];
    const engine = play(state, 1);
    expect(ofKind(engine, 'invasion_launched').map((i) => [i.outcome.scheduled, i.region_id]))
      .toStrictEqual([['march-1', first]]);
    expect(outcomes(ofKind(engine, 'intent_rejected')).map((o) => [o.scheduled, o.reason]))
      .toStrictEqual([['march-2', 'insufficient_resources']]);
  });

  it('同じ出撃元の2件目の兵力と兵糧は、1件目が出た後の残りから計算する', () => {
    const state = world([
      invade(START, 's1', 'a1', { commit_percent: 50 }, 'march-1'),
      invade(START, 's1', 'b1', { commander: 'aide_s', commit_percent: 50 }, 'march-2'),
    ]);
    state.regions.s1.neighbors = ['a1', 'b1', 's2'];
    const engine = play(state, 1);
    const launches = ofKind(engine, 'invasion_launched');
    expect(launches).toHaveLength(2);
    for (const { pre_state_ref: before, outcome } of launches) {
      const troops = Math.floor((before.mobilizable_troops as number) / 2);
      expect(outcome).toMatchObject({ troops, supply: launchSupply(engine.config, before.supply_stock as number, troops) });
    }
  });
});

describe('S4: 撤収', () => {
  const raid = (second: ScheduleEntry[]) => {
    const state = world([invade(START, 's1', 'a1', {}, 'march'), ...second]);
    state.regions.a1 = weak('a', ['s1', 'b1']);
    return state;
  };

  it('占領の定着前に撤収し、兵が帰る。同月の同じ地域への出兵は残る', () => {
    const engine = play(raid([withdraw(START + 1, 'a1', 'back'), invade(START + 1, 's1', 'a1', {}, 'again')]), 2);
    const [retreat] = ofKind(engine, 'retreat').filter((i) => i.outcome.scheduled === 'back');
    expect(retreat.outcome).toMatchObject({ phase: 'aborted', objective_outcome: 'scheduled_withdrawal' });
    expect(retreat.causal_links.length).toBe(1);
    expect(retreat.state_diffs.some((d) => d.path === 'regions.s1.mobilizable_troops')).toBe(true);
    expect(engine.state.regions.a1.controller).toBe('a');
    expect(ofKind(engine, 'invasion_launched').filter((i) => i.roles.attacker === 's').map((i) => i.outcome.scheduled))
      .toStrictEqual(['march', 'again']);
    validateInvariants(engine.state);
  });

  it('対象が無いか撤退中だけなら no_campaign', () => {
    const state = world([withdraw(START, 'a1', 'back')]);
    state.campaigns.c1 = {
      attacker: 's', commander: 'head_s', origin: 's1', target: 'a1', troops_active: 300, supply_carried: 50,
      supply_line_ok: true, phase: 'retreating', contested: false, objective_outcome: null, launch_month: START - 1,
    };
    state.persons.head_s.active_campaign_id = 'c1';
    expect(outcomes(ofKind(play(state, 1), 'intent_rejected')))
      .toStrictEqual([{ kind: 'withdraw', reason: 'no_campaign', scheduled: 'back' }]);
  });
});

describe('S5: 関係の予定', () => {
  it('敵対化は即時で、同月の出兵が通る', () => {
    const state = world([invade(START, 's1', 'a1'), relation(START, 'a', 'war', 'declare')]);
    state.relations = [{ between: ['a', 's'], kind: 'alliance' }];
    const engine = play(state, 1);
    expect(ofKind(engine, 'relation_changed')[0]).toMatchObject({
      roles: { faction: 's', factions: ['a', 's'] }, outcome: { relation: 'war', scheduled: 'declare' },
    });
    expect(ofKind(engine, 'invasion_launched').length).toBe(1);
  });

  /** 仮勢力 s と t が隣り合う。 */
  const twoStubs = (s: ScheduleEntry[], t: ScheduleEntry[]) => {
    const state = world(s);
    state.factions.t = { ...faction('head_t'), stub: stubOf(t) };
    state.persons.head_t = person('t');
    state.regions.s2.neighbors = ['s1', 't1'];
    state.regions.t1 = weak('t', ['s2']);
    return state;
  };

  it('仮勢力どうしの同盟は即時で、互いへの作戦を止める', () => {
    const engine = play(twoStubs([invade(START, 's2', 't1'), relation(START + 1, 't', 'alliance', 'ally')], []), 2);
    const [changed] = ofKind(engine, 'relation_changed');
    expect(ofKind(engine, 'retreat').find((i) => i.causal_links.includes(changed.incident_id))?.outcome)
      .toMatchObject({ objective_outcome: 'aborted_alliance_formed' });
    expect(engine.state.regions.t1).toMatchObject({ controller: 't', occupier: null });
  });

  it('断絶した相手は target_extinct、同じ関係は no_change', () => {
    const state = world([
      relation(START, 'a', 'hostile', 'same'), relation(START, 'b', null, 'none'),
      relation(START + 1, 'b', 'war', 'gone'), relation(START + 1, 'b', 'alliance', 'gone2'),
    ]);
    const engine = new IncidentEngine(state);
    engine.stepMonth(START);
    Object.assign(engine.state.factions.b, { exists: false, status: 'extinct', head: null });
    engine.state.persons.head_b.faction = null;
    engine.state.regions.b1.controller = null;
    engine.stepMonth(START + 1);
    expect(outcomes(ofKind(engine, 'intent_rejected')).map((o) => [o.scheduled, o.reason])).toStrictEqual([
      ['none', 'no_change'], ['same', 'no_change'], ['gone', 'target_extinct'], ['gone2', 'target_extinct'],
    ]);
  });

  it('同月の相反する指定は (勢力 ID, 予定 ID) 順で後が残る', () => {
    const engine = play(twoStubs([relation(START, 't', 'war', 'z')], [relation(START, 's', 'hostile', 'a')]), 1);
    expect(outcomes(ofKind(engine, 'relation_changed')).map((o) => o.relation)).toStrictEqual(['war', 'hostile']);
    expect(engine.state.relations).toContainEqual({ between: ['s', 't'], kind: 'hostile', last_month: START });
  });

  it.each([[100, 'alliance_formed'], [10, 'alliance_rejected']])('実勢力との同盟は相手が判定する（政治 %i）', (politics, kind) => {
    const state = world([relation(START, 'a', 'alliance', 'ask')]);
    state.relations = [];
    state.persons.head_a = person('a', { politics, ambition: 0, leadership: 0, intellect: 0 });
    const [record] = ofKind(play(state, 1), kind);
    expect(record).toMatchObject({ roles: { factions: ['a', 's'], proposers: ['s'] }, outcome: { scheduled: 'ask' } });
  });

  it.each([['a', 'b'], ['b', 'a']])('同じ月の打診は、相手の勢力ではなく予定 ID 順で決める（先 %s・後 %s）', (first, second) => {
    const state = world([relation(START, second, 'alliance', 'ask-2'), relation(START, first, 'alliance', 'ask-1')]);
    state.relations = [];
    const records = play(state, 1).chronicle.filter((i) => i.kind.startsWith('alliance_'));
    expect(records.map((i) => i.outcome.scheduled)).toStrictEqual(['ask-1', 'ask-2']);
  });

  it('先の打診で同盟が成っていれば、後の打診は no_change で見送る', () => {
    const state = world([relation(START, 'a', 'alliance', 'ask-1'), relation(START, 'a', 'alliance', 'ask-2')]);
    state.relations = [];
    state.persons.head_a = person('a', { politics: 100, ambition: 0, leadership: 0, intellect: 0 });
    const records = play(state, 1).chronicle.filter((i) => i.outcome.scheduled !== undefined);
    expect(records).toMatchObject([
      { kind: 'alliance_formed', outcome: { scheduled: 'ask-1' } },
      {
        kind: 'intent_rejected', roles: { faction: 's', factions: ['a', 's'] },
        outcome: { kind: 'relation', reason: 'no_change', scheduled: 'ask-2' },
      },
    ]);
  });

  it('予定の打診は、優先度の高い通常の打診より先に決める', () => {
    const state = world([relation(START, 'b', 'alliance', 'ask')]);
    state.factions.c = faction('head_c');
    state.persons.head_c = person('c');
    state.relations = [];
    const engine = new IncidentEngine(state, { worldSeed: 7 });
    engine.ctx.month_index = START;
    processes.resolveConflictsAndLaunch(engine.ctx, [
      { kind: 'alliance', proposer_id: 'a', deciding_head_id: 'head_a', target_id: 'c', priority_score: 999 },
      { kind: 'scheduled', faction_id: 's', entry: state.factions.s.stub!.schedule[0] },
    ]);
    expect(engine.chronicle.map((i) => i.roles.proposers)).toStrictEqual([['s'], ['a']]);
  });

  /** s は a へ出兵し、b へ同盟を打診し、隣接しない b1 へも出兵しようとする。 */
  const mixed = (ids: string[]) => {
    const [march, ask, far] = ids;
    const state = world([
      relation(START, 'b', 'alliance', ask), invade(START, 's1', 'a1', {}, march), invade(START, 's1', 'b1', {}, far),
    ]);
    return play(state, 1).chronicle.flatMap((i) => (i.outcome.scheduled === undefined ? [] : [i.outcome.scheduled]));
  };

  it.each([
    [['01-march', '02-propose', '03-far']],
    [['02-march', '01-propose', '03-far']],
    [['03-march', '02-propose', '01-far']],
    [['01-march', '03-propose', '02-far']],
  ])('出兵・打診・見送りは、種類で分けず予定 ID 順に解決する（%s）', (ids) => {
    expect(mixed(ids)).toStrictEqual([...ids].sort());
  });

  it('出兵と打診の列は勢力 ID が予定 ID より先で、通常の intent より前に解決する', () => {
    const state = world([relation(START, 'b', 'alliance', '01-ask')]);
    state.factions.r = { ...faction('head_r'), stub: stubOf([invade(START, 'r1', 'a1', {}, '09-march')]) };
    state.persons.head_r = person('r');
    state.persons.head_c = person('c');
    state.factions.c = faction('head_c');
    state.regions.r1 = region('r', ['a1']);
    state.regions.a1 = region('a', ['s1', 'b1', 'r1']);
    state.relations = [];
    const engine = new IncidentEngine(state, { worldSeed: 7 });
    engine.ctx.month_index = START;
    processes.resolveConflictsAndLaunch(engine.ctx, [
      { kind: 'alliance', proposer_id: 'a', deciding_head_id: 'head_a', target_id: 'c', priority_score: 999 },
      { kind: 'scheduled', faction_id: 's', entry: state.factions.s.stub!.schedule[0] },
      { kind: 'scheduled', faction_id: 'r', entry: state.factions.r.stub!.schedule[0] },
    ]);
    expect(engine.chronicle.map((i) => i.outcome.scheduled)).toStrictEqual(['09-march', '01-ask', undefined]);
  });
});

describe('S6: 受動防衛', () => {
  const conquest = (heirStatus: string): State => {
    const state = world();
    state.factions.s.heir_status = heirStatus;
    state.persons = {
      head_a: person('a', { ambition: 100, leadership: 100, valor: 100, intellect: 100 }),
      head_b: state.persons.head_b,
      head_s: person('s', { leadership: 0, intellect: 0, valor: 0 }),
    };
    state.regions = {
      a1: region('a', ['s1'], { mobilizable_troops: 2000, supply_stock: 500, population: 40000 }),
      s1: region('s', ['a1'], { garrison: 120, mobilizable_troops: 0, population: 1000, kokudaka: 0, supply_stock: 0 }),
      b1: region('b', []),
    };
    return state;
  };

  it('攻められれば守り、占領され、断絶する', () => {
    const engine = play(conquest('none'), 4);
    expect(ofKind(engine, 'battle')[0].roles).toMatchObject({ defender: 's', defender_commander: 'head_s' });
    expect(engine.state.factions.s.exists).toBe(false);
    expect(engine.state.regions.s1.controller).toBe('a');
  });

  it('指揮官が戦死して後継が不明なら摂政になる', () => {
    const engine = play(conquest('unknown'), 1);
    expect(engine.state.persons.head_s.alive).toBe(false);
    expect(engine.state.factions.s).toMatchObject({ exists: true, status: 'regency', head: null });
  });
});

describe('S7: 実勢力は仮勢力に外交・調略・浸透・寝返りをしない', () => {
  const courted = (stub: boolean): State => {
    const state = world();
    state.relations = [{ between: ['a', 's'], kind: 'hostile' }, { between: ['a', 'b'], kind: 'war' },
      { between: ['b', 's'], kind: 'war' }];
    state.persons.head_a = person('a', { ambition: 0, politics: 100, intellect: 100, leadership: 100 });
    state.persons.spy = person('a', { intellect: 100 }, 'retainer');
    state.persons.traitor = person('a', { loyalty: 0 }, 'retainer');
    state.persons.aide_s = person('s', { loyalty: 20 }, 'retainer');
    state.regions.b1 = region('b', ['a1'], { mobilizable_troops: 5000, population: 100000 });
    state.regions.s1 = weak('s', ['a1', 's2']);
    if (!stub) delete state.factions.s.stub;
    return state;
  };
  const intentsToward = (stub: boolean) => {
    const intents = repertoire.evaluateIntents(courted(stub), new IncidentConfig(), new PurposeRNG(0), 0, START);
    return intents.filter((i) => (i.kind === 'alliance' && i.target_id === 's')
      || (i.kind === 'intrigue' && ['aide_s', 'head_s', 's1'].includes(i.target_id))
      || (i.kind === 'infiltration' && i.target_region === 's1')
      || (i.kind === 'defection' && i.target_faction_id === 's')).map((i) => i.kind);
  };

  it('印が無ければ候補になり、印があれば出ない', () => {
    expect(intentsToward(false).length).toBeGreaterThan(0);
    expect(intentsToward(true)).toStrictEqual([]);
  });

  it('侵攻の候補には出る', () => {
    const state = courted(true);
    state.persons.head_a.stats.ambition = 100;
    for (const f of Object.values(state.factions)) f.maintainable_troops = 5000;
    const [intents] = processes.evaluateDecisions(state, new IncidentConfig(), new PurposeRNG(0), 0, START);
    expect(intents).toContainEqual(expect.objectContaining({ attacker_id: 'a', target_region: 's1' }));
  });

  it('浸透中の地域を仮勢力が取ると、付け替えずに中断する', () => {
    const state = world();
    state.persons.spy = person('a', {}, 'retainer');
    state.infiltrations = {
      i1: { actor: 'a', target_region: 'b1', target_faction: 'b', agent: 'spy', progress: 40, phase: 'active',
        start_month: START, months_active: 1 },
    };
    const engine = new IncidentEngine(state);
    engine.ctx.month_index = START;
    engine.state.regions.b1.controller = 's';
    reconcile.reconcileInfiltrations(engine.ctx);
    expect(outcomes(engine.chronicle)).toStrictEqual([{ infiltration_id: 'i1', reason: 'target_stub', progress: 40 }]);
    expect(engine.state.infiltrations!.i1).toMatchObject({ phase: 'aborted', target_faction: 'b' });
    validateInvariants(engine.state);
  });
});

describe('S8: 手入れ', () => {
  const base = (): State => world();
  const month = (iv: Omit<Intervention, 'month_index'>) => play(base(), 1, { interventions: [{ ...iv, month_index: START }] });
  const campaignState = (attacker: 's' | 'a'): State => {
    const state = world();
    const [commander, origin, target] = attacker === 's' ? ['head_s', 's1', 'a1'] : ['head_a', 'a1', 's1'];
    state.campaigns.c1 = {
      attacker, commander, origin, target, troops_active: 400, supply_carried: 100, supply_line_ok: true,
      phase: 'occupying', contested: false, objective_outcome: 'occupied', launch_month: START - 1,
    };
    state.persons[commander].active_campaign_id = 'c1';
    Object.assign(state.regions[target], { occupier: attacker, occupying_campaign_id: 'c1', occupation_months: 1 });
    return state;
  };

  it('能力値（忠誠以外）は変えられる', () => {
    const engine = month({ kind: 'set_stat', person_id: 'aide_s', stat: 'leadership', value: 5 });
    expect(engine.state.persons.aide_s.stats.leadership).toBe(5);
    expect(ofKind(engine, 'intervention').length).toBe(1);
  });

  it.each<[string, Omit<Intervention, 'month_index'>, object, string | null]>([
    ['忠誠', { kind: 'set_stat', person_id: 'aide_s', stat: 'loyalty', value: 5 }, { faction: 's', person: 'aide_s' }, null],
    ['死亡', { kind: 'kill_person', person_id: 'aide_s' }, { faction: 's', person: 'aide_s' }, null],
    ['地域', { kind: 'set_resource', target_type: 'region', target_id: 's1', field: 'garrison', value: 1 }, { faction: 's' }, 's1'],
    ['勢力', { kind: 'set_resource', target_type: 'faction', target_id: 's', field: 'exhaustion', value: 90 }, { faction: 's' }, null],
    ['関係', { kind: 'set_relation', between: ['s', 'a'], relation: 'alliance' }, { faction: 's', factions: ['a', 's'] }, null],
  ])('%sは状態を変えず見送りを残す', (_name, iv, roles, regionId) => {
    const engine = month(iv);
    const [record, ...rest] = ofKind(engine, 'intent_rejected');
    expect(rest).toStrictEqual([]);
    expect(record).toMatchObject({
      roles, region_id: regionId, outcome: { kind: 'intervention', reason: 'stub_target', intervention: iv.kind },
    });
    expect(engine.state).toStrictEqual(play(base(), 1).state);
    expect(ofKind(engine, 'intervention')).toStrictEqual([]);
  });

  it('仮勢力の作戦は見送り、占領者だけが仮勢力の地域は適用する', () => {
    const iv = (target_type: string, target_id: string, field: string): Intervention =>
      ({ month_index: START, kind: 'set_resource', target_type, target_id, field, value: 7 });
    const campaign = play(campaignState('s'), 1, { interventions: [iv('campaign', 'c1', 'supply_carried')] });
    expect(ofKind(campaign, 'intent_rejected')[0].outcome.reason).toBe('stub_target');
    const occupied = play(campaignState('s'), 1, { interventions: [iv('region', 'a1', 'supply_stock')] });
    expect(ofKind(occupied, 'intervention')[0].state_diffs[0]).toMatchObject({ path: 'regions.a1.supply_stock', after: 7 });
    // 実勢力が占領中でも、支配者が仮勢力なら見送る
    const held = play(campaignState('a'), 1, { interventions: [iv('region', 's1', 'supply_stock')] });
    expect(ofKind(held, 'intent_rejected')[0].outcome.reason).toBe('stub_target');
  });

  it.each<[string, Omit<Intervention, 'month_index'>]>([
    ['忠誠の上限超え', { kind: 'set_stat', person_id: 'aide_s', stat: 'loyalty', value: 101 }],
    ['未知の項目', { kind: 'set_resource', target_type: 'faction', target_id: 's', field: 'nope', value: 1 }],
    ['負の値', { kind: 'set_resource', target_type: 'region', target_id: 's1', field: 'garrison', value: -1 }],
    ['不正な関係', { kind: 'set_relation', between: ['s', 'a'], relation: 'friends' }],
  ])('不正な引数（%s）は仮勢力が対象でも例外', (_name, iv) => {
    expect(() => month(iv)).toThrow(IncidentValueError);
  });
});

/** 出兵・撤収・関係・打診・手入れを一通り含む世界。 */
const busy = (extra: ScheduleEntry[] = []): State => {
  const state = world([
    invade(START, 's1', 'a1', { commander: 'aide_s', commit_percent: 60, evidence_type: 'estimated', comment: '根拠' }, 'm1'),
    withdraw(START + 1, 'a1', 'w1'),
    relation(START + 2, 'b', 'war', 'r1'),
    relation(START + 3, 'a', 'alliance', 'r2'),
    invade(START + 4, 's1', 'a1', {}, 'm2'),
    ...extra,
  ]);
  state.regions.a1 = region('a', ['s1', 'b1'], { garrison: 300 });
  state.persons.head_b.stats.ambition = 80;
  return state;
};

describe('S9: 決定性', () => {
  it.each([0, 40])('同じ seed の再実行と保存→再開が一致する（振幅 %i）', (amplitude) => {
    const whole = play(busy(), 10, { amplitude });
    expect(play(busy(), 10, { amplitude }).toSnapshot()).toStrictEqual(whole.toSnapshot());
    const half = play(busy(), 2, { amplitude });
    const resumed = IncidentEngine.fromSnapshot(JSON.parse(JSON.stringify(half.toSnapshot())));
    for (let m = START + 2; m < START + 10; m++) resumed.stepMonth(m);
    expect(resumed.toSnapshot()).toStrictEqual(whole.toSnapshot());
  });

  it('予定の記述順を逆にしても、ハッシュと実行結果が同じ', () => {
    const reversed = busy([invade(START, 's1', 'a1', {}, 'm0')]);
    const state = structuredClone(reversed);
    reversed.factions.s.stub!.schedule.reverse();
    expect(canonicalStateHash(reversed)).toBe(canonicalStateHash(state));
    const [a, b] = [play(state, 10), play(reversed, 10)];
    expect(b.chronicle).toStrictEqual(a.chronicle);
    expect(canonicalStateHash(b.state)).toBe(canonicalStateHash(a.state));
  });

  it('予定の内容はハッシュに乗り、置き換え予定と出典は乗らない', () => {
    const hash = canonicalStateHash(busy());
    const edited = busy();
    edited.factions.s.stub!.replace_with = '別の表記';
    edited.factions.s.stub!.schedule[0].evidence_type = 'attested';
    expect(canonicalStateHash(edited)).toBe(hash);
    edited.factions.s.stub!.schedule[0].month_index += 1;
    expect(canonicalStateHash(edited)).not.toBe(hash);
  });
});

describe('S10: 未来の予定は当月まで何にも影響しない', () => {
  it.each([0, 40])('振幅 %i', (amplitude) => {
    const later = busy([invade(START + 8, 's1', 'a1', {}, 'future'), relation(START + 8, 'b', 'hostile', 'future2')]);
    const [a, b] = [play(busy(), 8, { amplitude }), play(later, 8, { amplitude })];
    expect(b.chronicle).toStrictEqual(a.chronicle);
    expect(b.rngCounters).toStrictEqual(a.rngCounters);
    expect(withoutSchedule(b.state)).toStrictEqual(withoutSchedule(a.state));
  });
});

describe('S11: 対照変換', () => {
  // 乱数のキーは ID と月を含むので、対照は振幅 0 で比べる
  it('匿名化と年号シフトで一致する', () => {
    const whole = play(busy(), 10);
    const anon = anonymizedWorld(busy());
    validateInvariants(anon.world);
    expect(JSON.stringify(anon.world)).not.toMatch(/head_s|aide_s|"m1"|本データ|根拠|estimated/);
    const hidden = play(anon.world, 10);
    expect(restoreIds(hidden.chronicle, anon.maps)).toStrictEqual(whole.chronicle);
    const { meta: _, ...restored } = restoreIds(hidden.state, anon.maps);
    expect(stripDisplay(restored)).toStrictEqual(stripDisplay(whole.state));

    const later = new IncidentEngine(timeShiftedWorld(busy(), 100).world, { worldSeed: 7 });
    for (let m = START + 1200; m < START + 1210; m++) later.stepMonth(m);
    expect(restoreMonths(later.chronicle)).toStrictEqual(whole.chronicle);
    expect(restoreMonths(later.state.factions)).toStrictEqual(whole.state.factions);
  });

  it('仮勢力の無い世界の対応表に予定の欄は無い', () => {
    const state = world();
    delete state.factions.s.stub;
    expect(anonymizedWorld(state).maps).not.toHaveProperty('schedules');
  });
});

describe('S12: 読込検査', () => {
  const entry = () => invade(START, 's1', 'a1') as unknown as Record<string, unknown>;
  const withStub = (stub: unknown) => {
    const state = world();
    (state.factions.s as unknown as Record<string, unknown>).stub = stub;
    return state;
  };
  const withEntry = (patch: object) => withStub({ replace_with: 'x', schedule: [{ ...entry(), ...patch }] });
  const rel = (patch: object) => withStub({ replace_with: 'x', schedule: [{ ...relation(START, 'a', 'war'), ...patch }] });

  it.each<[string, State]>([
    ['stub が null', withStub(null)],
    ['stub が配列', withStub([])],
    ['replace_with が空白', withStub({ replace_with: '  ', schedule: [] })],
    ['schedule が配列でない', withStub({ replace_with: 'x', schedule: {} })],
    ['要素がオブジェクトでない', withStub({ replace_with: 'x', schedule: [null] })],
    ['id が空', withEntry({ id: '' })],
    ['id が重複', withStub({ replace_with: 'x', schedule: [entry(), entry()] })],
    ['month_index が小数', withEntry({ month_index: 1.5 })],
    ['未知の action', withEntry({ action: 'march' })],
    ['origin が地域でない', withEntry({ origin: 'nowhere' })],
    ['target が地域でない', withEntry({ target: 'nowhere' })],
    ['origin と target が同じ', withEntry({ target: 's1' })],
    ['commander が未知', withEntry({ commander: 'nobody' })],
    ['commander が null', withEntry({ commander: null })],
    ['commit_percent が小数', withEntry({ commit_percent: 75.5 })],
    ['commit_percent が 0', withEntry({ commit_percent: 0 })],
    ['commit_percent が 101', withEntry({ commit_percent: 101 })],
    ['撤収の target が未知', withStub({ replace_with: 'x', schedule: [withdraw(START, 'nowhere')] })],
    ['with が未知', rel({ with: 'z' })],
    ['with が自勢力', rel({ with: 's' })],
    ['relation が未知', rel({ relation: 'truce' })],
    ['relation が無い', rel({ relation: undefined })],
  ])('%s', (_name, state) => {
    // undefined はキーが無いのと同じにする
    expect(() => validateInvariants(JSON.parse(JSON.stringify(state)))).toThrow(/stub/);
  });

  it('仮勢力が関わる進行中の浸透を拒否する', () => {
    const state = world();
    state.persons.spy = person('a', {}, 'retainer');
    state.infiltrations = {
      i1: { actor: 'a', target_region: 's1', target_faction: 's', agent: 'spy', progress: 0, phase: 'active',
        start_month: START, months_active: 0 },
    };
    expect(() => validateInvariants(state)).toThrow('stub');
  });
});

describe('S13: 牽制', () => {
  /** a は弱い b と、敵対する仮勢力 s の両方に接する。 */
  const front = (variant: 'absent' | 'idle' | 'scheduled'): State => {
    const raids = [0, 4, 8].map((m) => invade(START + m, 's1', 'a1', { commit_percent: 100 }));
    const state = world(variant === 'scheduled' ? raids : []);
    state.relations.push({ between: ['a', 'b'], kind: 'war' });
    state.persons.head_a = person('a', { ambition: 80, leadership: 60, intellect: 60 });
    state.regions.s1 = region('s', ['a1', 's2'], { mobilizable_troops: 1500, population: 40000, supply_stock: 300 });
    state.regions.b1 = region('b', ['a1'], { garrison: 400, mobilizable_troops: 0, population: 8000 });
    if (variant === 'absent') {
      delete state.factions.s;
      delete state.persons.head_s;
      delete state.persons.aide_s;
      delete state.regions.s1;
      delete state.regions.s2;
      state.regions.a1.neighbors = ['b1'];
      state.relations = [{ between: ['a', 'b'], kind: 'war' }];
    }
    return state;
  };
  const towardB = (variant: Parameters<typeof front>[0]) => ofKind(play(front(variant), 12, { config: new IncidentConfig({ FRONT_NEGLIGIBLE_PERCENT: 0, FAILED_OBJECTIVE_EXHAUSTION: 0, SIEGE_MONTHS: 0, REGION_SCALE_INCOME: 0 }) }), 'invasion_launched')
    .filter((i) => i.roles.attacker === 'a' && i.region_id === 'b1').map((i) => i.month_index - START);

  // この世界の実測。仮勢力が居るだけでは変わらず、予定の出兵があると b への侵攻が 5 回目まで続く（指揮の掌握限度の追加後の実測。#51）
  it('予定の出兵があると、b への侵攻の時期が変わる', () => {
    expect({ absent: towardB('absent'), idle: towardB('idle'), scheduled: towardB('scheduled') })
      .toStrictEqual({ absent: [0, 1, 2], idle: [0, 1, 2], scheduled: [0, 1, 2, 3, 4] });
  });
});

describe('S14: 表示', () => {
  it('仮勢力を含む出来事に、生の種別名や欠けた主語が出ない', () => {
    const state = busy([withdraw(START + 6, 's2', 'w2'), relation(START + 6, 'b', 'war', 'r3'),
      relation(START + 7, 'b', null, 'r4'), invade(START + 7, 's1', 'b1', {}, 'm3')]);
    const interventions: Intervention[] = [
      { month_index: START + 5, kind: 'set_relation', between: ['a', 's'], relation: null },
      { month_index: START + 5, kind: 'set_resource', target_type: 'region', target_id: 's2', field: 'garrison', value: 1 },
    ];
    const engine = play(state, 12, { interventions });
    const kinds = new Set(engine.chronicle.map((i) => i.kind));
    expect(kinds).toContain('relation_changed');
    expect(new Set(ofKind(engine, 'intent_rejected').map((i) => i.outcome.kind)))
      .toStrictEqual(new Set([undefined, 'withdraw', 'relation', 'intervention']));
    const lines = engine.chronicle.flatMap((i) => [
      incidentTitle(i, engine.state), ...i.state_diffs.map((d) => diffLabel(d, engine.state)),
    ]);
    for (const line of lines) {
      expect(line).not.toMatch(/undefined|（仮）家|^なしの|^不明の/);
    }
    for (const i of engine.chronicle) {
      expect(KIND_LABELS).toHaveProperty(i.kind);
    }
    expect(lines).toContain('bと試験（仮）の関係の変化（解消）');
  });

  it('名前は「（仮）」付き。仮勢力でなければ変わらない', () => {
    const state = world();
    expect([factionLabel('s', state), factionFullLabel('s', state)]).toStrictEqual(['試験（仮）', '試験家（仮）']);
    state.factions.a.name = '使わない';
    expect([factionLabel('a', state), factionFullLabel('a', state)]).toStrictEqual(['a', 'a家']);
  });
});

describe('S12: 出兵してきた仮勢力と交戦して国境を接する実勢力は、新しい戦線を開かない（§11-20）', () => {
  /** 開始前に終わった、仮勢力 s の出兵の記録。 */
  const marched = (state: State, target: string): State => {
    state.campaigns.past = {
      attacker: 's', commander: 'head_s', origin: 's1', target, troops_active: 0, supply_carried: 0,
      supply_line_ok: true, phase: 'completed', contested: false, objective_outcome: null, launch_month: START - 2,
    };
    return state;
  };
  /** a が b を攻める気も力もある世界。 */
  const ambitious = (kind: 'war' | 'hostile', schedule: ScheduleEntry[] = []): State => {
    const state = world(schedule, { b1: { garrison: 20, mobilizable_troops: 0 }, s1: { garrison: 3000 } });
    state.persons.head_a = person('a', { ambition: 100, leadership: 100, intellect: 100, politics: 100 });
    state.persons.agent_a = person('a', { intellect: 100 }, 'retainer');
    state.relations = [{ between: ['a', 's'], kind }];
    return state;
  };
  const against = (engine: IncidentEngine) => engine.chronicle
    .filter((i) => ['invasion_launched', 'infiltration_started'].includes(i.kind) && i.region_id === 'b1')
    .map((i) => i.kind).sort();
  const BOTH = ['infiltration_started', 'invasion_launched'];

  it('a へ出兵した記録があると、交戦していない b へ侵攻も浸透も始めない', () => {
    expect(against(play(marched(ambitious('war'), 'a1'), 12, { config: new IncidentConfig({ FRONT_NEGLIGIBLE_PERCENT: 0 }) }))).toEqual([]);
  });

  it('出兵が無ければ抑えない。先の予定は読まない', () => {
    const later = ambitious('war', [invade(START + 24, 's1', 'a1')]);
    expect([...new Set(against(play(later, 12)))]).toEqual(BOTH);
  });

  it('同盟相手への出兵でも抑える。同盟していない勢力への出兵では抑えない', () => {
    const third = (allied: boolean) => {
      const state = ambitious('war');
      state.factions.c = faction('head_c');
      state.persons.head_c = person('c', { ambition: 0, leadership: 0, intellect: 0 });
      state.regions.c1 = region('c', ['s1']);
      state.regions.s1.neighbors.push('c1');
      if (allied) state.relations.push({ between: ['a', 'c'], kind: 'alliance' });
      return marched(state, 'c1');
    };
    expect(against(play(third(true), 12, { config: new IncidentConfig({ FRONT_NEGLIGIBLE_PERCENT: 0 }) }))).toEqual([]);
    expect(against(play(third(false), 12, { config: new IncidentConfig({ FRONT_NEGLIGIBLE_PERCENT: 0 }) }))).toContain('invasion_launched');
  });

  it('交戦でない敵対なら、b へ侵攻と浸透を始める', () => {
    expect([...new Set(against(play(marched(ambitious('hostile'), 'a1'), 12)))]).toEqual(BOTH);
  });

  it('b とも交戦していれば攻める', () => {
    const state = marched(ambitious('war'), 'a1');
    state.relations.push({ between: ['a', 'b'], kind: 'war' });
    expect(against(play(state, 12))).toContain('invasion_launched');
  });

  it('FRONT_SUPPRESSION_GENERAL=0 なら、交戦相手が仮勢力でないと抑えない', () => {
    const state = marched(ambitious('war'), 'a1');
    delete state.factions.s.stub;
    expect(against(play(state, 12, { config: new IncidentConfig({ FRONT_SUPPRESSION_GENERAL: 0 }) }))).toContain('invasion_launched');
  });

  it('FRONT_SUPPRESSION_GENERAL=1 なら、交戦相手が実勢力でも抑える（§11-52）。相手と b の両方が実勢力でも同じ', () => {
    const config = new IncidentConfig({ FRONT_SUPPRESSION_GENERAL: 1, FRONT_NEGLIGIBLE_PERCENT: 0 });
    const state = marched(ambitious('war'), 'a1');
    delete state.factions.s.stub;
    expect(against(play(state, 12, { config }))).toEqual([]);
    // 出兵が無ければ、一般化しても抑えない（予定は読まない）
    const later = ambitious('war', [invade(START + 24, 's1', 'a1')]);
    delete later.factions.s.stub;
    expect([...new Set(against(play(later, 12, { config })))]).toEqual(BOTH);
  });

  it('FRONT_SUPPRESSION_GENERAL は 0 か 1 だけ', () => {
    expect(() => new IncidentConfig({ FRONT_SUPPRESSION_GENERAL: 2 })).toThrow(IncidentValueError);
  });
});

describe('S13: 仮勢力どうしの同盟予定でも崩壊勢力は見送る（§11-43）', () => {
  const twoStubs = (landless: 's' | 't' | null): State => {
    const state: State = {
      period: { start: [1, 1], end: [2, 12] },
      factions: {
        s: { ...faction('head_s'), name: '甲', stub: stubOf([relation(START, 't', 'alliance', 'ally-st')]) },
        t: { ...faction('head_t'), name: '乙', stub: stubOf([]) },
        u: faction('head_u'),
      },
      persons: {
        head_s: person('s'),
        head_t: person('t'),
        head_u: person('u', { ambition: 0, leadership: 0, intellect: 0 }),
      },
      regions: {
        s1: region(landless === 's' ? 'u' : 's', ['t1']),
        t1: region(landless === 't' ? 'u' : 't', ['s1']),
        u1: region('u', []),
      },
      relations: [{ between: ['s', 't'], kind: 'war' }],
      campaigns: {},
    };
    return state;
  };

  it.each([
    ['予定元が崩壊', 's'],
    ['相手が崩壊', 't'],
  ] as const)('%sすると交戦が残り、予定 ID と collapsed の見送りを記録する', (_label, side) => {
    const engine = play(twoStubs(side), 1);
    expect(relations.relationKind(engine.state, 's', 't')).toBe('war');
    expect(ofKind(engine, 'relation_changed')).toStrictEqual([]);
    expect(ofKind(engine, 'intent_rejected')).toStrictEqual([expect.objectContaining({
      roles: { faction: 's', factions: ['s', 't'] },
      outcome: { kind: 'relation', reason: 'collapsed', scheduled: 'ally-st' },
    })]);
  });

  it('対照: 双方に領地があれば従来どおり即時に同盟が成立する', () => {
    const engine = play(twoStubs(null), 1);
    expect(relations.relationKind(engine.state, 's', 't')).toBe('alliance');
    expect(ofKind(engine, 'relation_changed')).toHaveLength(1);
    expect(ofKind(engine, 'intent_rejected')).toStrictEqual([]);
  });
});

describe('S14: hasMarchedOn の前線隣接一般化（§11-20・Issue #96 V11）', () => {
  /** s(仮勢力) — a(実勢力) の前線に隣接する adj と、非隣接の far への出兵記録を検証する。 */
  const setup = (target: 'adj' | 'far', holder: string | null, relKind?: 'alliance' | 'war'): State => {
    const state = world([]);
    state.factions.c = faction('head_c');
    state.persons.head_c = person('c', { ambition: 0, leadership: 0, intellect: 0 });
    state.regions.adj = { ...region('c', ['s1', 'a1']), controller: target === 'adj' ? holder : 'c' };
    state.regions.far = { ...region('c', ['s1']), controller: target === 'far' ? holder : 'c' };
    state.regions.s1.neighbors.push('adj', 'far');
    state.regions.a1.neighbors.push('adj');
    state.relations = [{ between: ['a', 's'], kind: 'war' }];
    if (relKind && holder && holder !== 'a' && holder !== 's') {
      state.relations.push({ between: ['a', holder], kind: relKind });
    }
    state.campaigns.c1 = {
      attacker: 's', origin: 's1', target, commander: 'head_s',
      troops_active: 0, supply_carried: 0, supply_line_ok: true,
      phase: 'retreated', contested: false, objective_outcome: null, launch_month: START,
    };
    return state;
  };

  it('隣接地への出兵は支配者が null・第三者・交戦相手のいずれでも数え、前線抑制が働く', () => {
    for (const [holder, rel] of [[null, undefined], ['c', undefined], ['c', 'war']] as const) {
      const state = setup('adj', holder, rel);
      expect(hasMarchedOn(state, 's', 'a'), `adj holder=${holder} rel=${rel}`).toBe(true);
      expect(heldByStubFront(state, 'a', 'b'), `adj heldByStubFront holder=${holder} rel=${rel}`).toBe(true);
    }
  });

  it('隣接せず、自分でも同盟相手でもない地域（null・第三者・交戦相手）への出兵は数えない', () => {
    for (const [holder, rel] of [[null, undefined], ['c', undefined], ['c', 'war']] as const) {
      const state = setup('far', holder, rel);
      expect(hasMarchedOn(state, 's', 'a'), `far holder=${holder} rel=${rel}`).toBe(false);
      expect(heldByStubFront(state, 'a', 'b'), `far heldByStubFront holder=${holder} rel=${rel}`).toBe(false);
    }
  });

  it('既存条件（自分・同盟相手の支配地域）は非隣接でも従来どおり数える', () => {
    const own = setup('far', 'a');
    expect(hasMarchedOn(own, 's', 'a')).toBe(true);
    expect(heldByStubFront(own, 'a', 'b')).toBe(true);

    const allied = setup('far', 'c', 'alliance');
    expect(hasMarchedOn(allied, 's', 'a')).toBe(true);
    expect(heldByStubFront(allied, 'a', 'b')).toBe(true);
  });

  it('無視できる弱さの相手は前線と数えない（§11-64）: 弱い相手は例外、対等な相手は従来どおり', () => {
    const state = setup('adj', 'c');
    // b の総兵力を a の1割ほどに落とす（b1 の守備・動員を縮小）
    state.regions.b1 = { ...state.regions.b1, garrison: 100, mobilizable_troops: 0 };
    expect(heldByStubFront(state, 'a', 'b', true, 25)).toBe(false);
    expect(heldByStubFront(state, 'a', 'b', true, 0)).toBe(true);
    // c は a とほぼ対等（adj を保持）: 例外は効かない
    expect(heldByStubFront(state, 'a', 'c', true, 25)).toBe(true);
  });
});
