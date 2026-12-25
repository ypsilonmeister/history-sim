/**
 * 同盟の提案側の規則（Issue #249、DESIGN_11 §11-86）: 相互の動機と拒否の記憶。人工世界のみ。
 * 数値はすべて仮値で、史実の主張ではない。
 */
import { describe, expect, it } from 'vitest';
import { faction, person, region, START } from '../../test-fixtures/twoSides.ts';
import { anonymizedWorld, restoreIds, stripDisplay } from '../integration/transforms.ts';
import { Context } from './context.ts';
import {
  IncidentConfig, IncidentEngine, IncidentValueError, InvariantViolationError, PurposeRNG, validateInvariants,
  type ConfigValues, type Snapshot, type State,
} from './index.ts';
import type { AllianceProbeEvent, DecisionProbeEvent } from './probes.ts';
import { evaluateIntents, resolveAlliances, type MeansPlan } from './repertoire.ts';
import type { AllianceProposalIntent, AllianceRefusal } from './types.ts';

const M = START;
const OFF: Partial<ConfigValues> = { ALLIANCE_MUTUAL_MOTIVE: 0, ALLIANCE_REFUSAL_MEMORY: 0 };
const MUTUAL: Partial<ConfigValues> = { ...OFF, ALLIANCE_MUTUAL_MOTIVE: 1 };
const MEMORY: Partial<ConfigValues> = { ...OFF, ALLIANCE_REFUSAL_MEMORY: 1 };

/**
 * a と c は大勢力 e に隣接して敵対する（隣接脅威の動機がある）。b と d には敵がいない。
 * a の政治は高く、隣接脅威だけで提案の閾値に届く。相手の政治は50で、動機がなければ承諾しない。
 */
function world(): State {
  const state: State = {
    period: { start: [1, 1], end: [1, 6] },
    factions: {
      a: faction('head_a'), b: faction('head_b'), c: faction('head_c'), d: faction('head_d'), e: faction('head_e'),
    },
    persons: {
      head_a: person('a'), head_b: person('b'), head_c: person('c'), head_d: person('d'), head_e: person('e'),
      heir_b: { ...person('b'), role: 'retainer' },
    },
    regions: {
      ra: region('a', ['re']),
      rb: region('b', []),
      rc: region('c', ['re']),
      rd: region('d', []),
      re: region('e', ['ra', 'rc'], { garrison: 2000 }),
    },
    relations: [{ between: ['a', 'e'], kind: 'hostile' }, { between: ['c', 'e'], kind: 'hostile' }],
    campaigns: {},
  };
  state.persons.head_a.stats.politics = 100;
  state.persons.head_a.stats.ambition = 0;
  return state;
}

/** a の同盟の採点と計測。 */
function plan(state: State, overrides: Partial<ConfigValues> = OFF, rng = new PurposeRNG(0), amplitude = 0) {
  let found: MeansPlan | undefined;
  const events: DecisionProbeEvent[] = [];
  const intents = evaluateIntents(state, new IncidentConfig(overrides), rng, amplitude, M,
    (e) => { if (e.actor === 'a' && e.kind === 'alliance') events.push(e); },
    (fid, plans) => {
      if (fid === 'a') found = plans[0];
      return new Map();
    });
  return {
    targets: found!.ranked.map((c) => c.target), ranked: found!.ranked, excluded: found!.excluded, event: events[0],
    intents: intents.filter((i) => 'proposer_id' in i && i.proposer_id === 'a'),
  };
}

function context(state: State, overrides: Partial<ConfigValues> = MEMORY, amplitude = 0): Context {
  const ctx = new Context(state, new IncidentConfig(overrides), new PurposeRNG(0), amplitude, []);
  ctx.month_index = M;
  return ctx;
}

const proposal = (from: string, to: string, extra: Partial<AllianceProposalIntent> = {}): AllianceProposalIntent => ({
  kind: 'alliance', proposer_id: from, deciding_head_id: `head_${from}`, target_id: to, priority_score: 1, ...extra,
});

function propose(state: State, proposals: AllianceProposalIntent[], overrides: Partial<ConfigValues> = MEMORY) {
  const ctx = context(state, overrides);
  resolveAlliances(ctx, proposals, new Set());
  return ctx.chronicle;
}

const pairs = (state: State) => (state.alliance_refusals ?? []).map((r) => `${r.proposer}>${r.target}`).sort();

describe('設定', () => {
  it('既定は有効（§11-92）で、0/1 以外を拒否する', () => {
    expect(new IncidentConfig()).toMatchObject({ ALLIANCE_MUTUAL_MOTIVE: 1, ALLIANCE_REFUSAL_MEMORY: 1 });
    for (const config of [{ ALLIANCE_MUTUAL_MOTIVE: 2 }, { ALLIANCE_REFUSAL_MEMORY: -1 }]) {
      expect(() => new IncidentConfig(config)).toThrow(IncidentValueError);
    }
  });

  it('無効なら候補・点・命令が規則の導入前と同じで、記録のキーを持たない', () => {
    const state = world();
    const before = plan(state);
    expect(before.ranked.map((c) => [c.target, c.score]))
      .toEqual([['c', 160], ['b', 120], ['d', 120], ['e', 70]]);
    expect(before.intents).toEqual([expect.objectContaining({ target_id: 'c', priority_score: 160 })]);
    expect(before.excluded).toBeUndefined();
    propose(state, [proposal('a', 'b')], OFF);
    expect(state).not.toHaveProperty('alliance_refusals');
    expect(plan(state).targets).toEqual(before.targets);
  });
});

describe('相互の動機', () => {
  it('敵のいない相手を外し、隣接脅威を持つ相手を残す', () => {
    expect(plan(world(), MUTUAL)).toMatchObject({ targets: ['c'], excluded: { no_motive: 3, refused: 0 } });
  });

  it('共通の強敵を持つ相手は残し、共通の敵が相手より弱ければ外す', () => {
    const state = world();
    state.relations.push({ between: ['d', 'e'], kind: 'hostile' });
    expect(plan(state, MUTUAL).targets).toEqual(['c', 'd']);
    state.regions.rd.garrison = 3000;
    expect(plan(state, MUTUAL).targets).toEqual(['c']);
  });

  it('相手の政治・野望を変えても候補は変わらない', () => {
    const state = world();
    const before = plan(state, MUTUAL).ranked;
    for (const id of ['head_b', 'head_c']) Object.assign(state.persons[id].stats, { politics: 100, ambition: 0 });
    expect(plan(state, MUTUAL).ranked).toEqual(before);
  });
});

describe('拒否の記憶', () => {
  it('断られた相手には提案せず、次点へ提案する', () => {
    const state = world();
    const strict = { ...MEMORY, ALLIANCE_ACCEPT_THRESHOLD: 999 };
    expect(propose(state, [proposal('a', 'c')], strict).map((i) => i.kind)).toEqual(['alliance_rejected']);
    expect(state.alliance_refusals).toEqual([{
      proposer: 'a', target: 'c', target_head: 'head_c', common_enemy: true, adjacent_threat: true, hostile: false,
    }]);
    const after = plan(state, MEMORY);
    expect(after).toMatchObject({ targets: ['b', 'd', 'e'], excluded: { no_motive: 0, refused: 1 } });
    expect(after.intents).toEqual([expect.objectContaining({ target_id: 'b' })]);
  });

  /** b が a を断った世界。b の政治は0で、動機が増えても承諾しない。 */
  function refused(edit: (s: State) => void = () => {}) {
    const state = world();
    state.persons.head_b.stats.politics = 0;
    edit(state);
    propose(state, [proposal('a', 'b')]);
    expect(pairs(state)).toEqual(['a>b']);
    expect(plan(state, MEMORY).targets).not.toContain('b');
    return state;
  }
  const back = (state: State) => plan(state, MEMORY).targets.includes('b');

  it('相手の当主が替われば戻る', () => {
    const state = refused();
    state.factions.b.head = 'heir_b';
    expect(back(state)).toBe(true);
  });

  it('無かった共通の強敵ができれば戻る', () => {
    const state = refused();
    state.relations.push({ between: ['b', 'e'], kind: 'hostile' });
    expect(back(state)).toBe(true);
  });

  it('無かった隣接脅威ができれば戻る', () => {
    const state = refused();
    state.relations.push({ between: ['b', 'd'], kind: 'hostile' });
    state.regions.rb.neighbors.push('rd');
    state.regions.rd.neighbors.push('rb');
    state.regions.rd.garrison = 500;
    expect(back(state)).toBe(true);
  });

  it('敵対が解ければ戻る', () => {
    const state = refused((s) => { s.relations.push({ between: ['a', 'b'], kind: 'hostile' }); });
    expect(state.alliance_refusals![0].hostile).toBe(true);
    state.relations.pop();
    expect(back(state)).toBe(true);
  });

  it('動機が消えただけでは戻らない', () => {
    const state = refused((s) => { s.relations.push({ between: ['b', 'e'], kind: 'hostile' }); });
    expect(state.alliance_refusals![0].common_enemy).toBe(true);
    state.relations.pop();
    expect(back(state)).toBe(false);
  });

  it('再び断られたら上書きする。予定の打診は記録も阻止もしない', () => {
    const state = refused();
    state.relations.push({ between: ['b', 'e'], kind: 'hostile' });
    propose(state, [proposal('a', 'b')]);
    expect(state.alliance_refusals).toEqual([expect.objectContaining({ proposer: 'a', common_enemy: true })]);
    const scheduled = propose(state, [proposal('a', 'b', { scheduled: 's' })]);
    expect(scheduled.map((i) => [i.kind, i.outcome.reason])).toEqual([['alliance_rejected', 'target_refused']]);
    const fresh = world();
    propose(fresh, [proposal('a', 'b', { scheduled: 's' })]);
    expect(pairs(fresh)).toEqual([]);
  });

  it('互いに提案して片方だけが断った場合は、断った側への提案だけを記録する', () => {
    const state = world();
    state.persons.head_a.stats.politics = 50;
    Object.assign(state.persons.head_b.stats, { politics: 100, ambition: 0 });
    // b は a を承諾する（100）。a は b を断る（50 + 20 - 0 = 70）
    const [record] = propose(state, [proposal('a', 'b'), proposal('b', 'a')]);
    expect(record).toMatchObject({ kind: 'alliance_rejected', outcome: { accept_score: 70 } });
    expect(pairs(state)).toEqual(['b>a']);
    expect(plan(state, MEMORY).targets).toContain('b');
  });

  it('両方が断った場合は2件とも記録する', () => {
    const state = world();
    state.persons.head_a.stats.politics = 50;
    propose(state, [proposal('a', 'b'), proposal('b', 'a')]);
    expect(pairs(state)).toEqual(['a>b', 'b>a']);
  });

  it.each([[1, []], [0, ['a>b', 'b>a']]] as const)(
    '記憶が %i のとき、同盟の失敗補正への記録', (memory, expected) => {
      const state = world();
      Object.assign(state.persons.head_b.stats, { politics: 100, ambition: 0 });
      propose(state, [proposal('a', 'b'), proposal('b', 'a')], {
        ALLIANCE_REFUSAL_MEMORY: memory, MEANS_COMPARISON_ENABLED: 1, MEANS_FAILURE_POINTS: 50,
        ALLIANCE_ACCEPT_THRESHOLD: 999,
      });
      expect((state.means_failures ?? []).map((f) => `${f.faction}>${f.target}`).sort()).toEqual([...expected]);
    });

  it.each([['記憶', MEMORY], ['相互の動機', MUTUAL]] as const)(
    '振幅があっても、外れた候補が戻った月の乱数は規則がない場合と一致する（%s）', (_, overrides) => {
      const run = (config: Partial<ConfigValues>) => {
        const state = world();
        if (config.ALLIANCE_REFUSAL_MEMORY) propose(state, [proposal('a', 'b')]);
        const rng = new PurposeRNG(7);
        const first = plan(state, config, rng, 40);
        // b が候補に戻る。a から b への点の条件は変えない
        delete state.alliance_refusals;
        state.relations.push({ between: ['b', 'd'], kind: 'hostile' });
        state.regions.rb.neighbors.push('rd');
        state.regions.rd.neighbors.push('rb');
        state.regions.rd.garrison = 500;
        const second = plan(state, config, rng, 40);
        return { first, second, counters: rng.counters };
      };
      const off = run(OFF);
      const on = run(overrides);
      expect(on.first.targets).not.toContain('b');
      expect(off.first.targets).toContain('b');
      const scoreOfB = (r: typeof on) => r.second.ranked.find((c) => c.target === 'b')!.score;
      expect(scoreOfB(on)).toBe(scoreOfB(off));
      expect(on.counters).toEqual(off.counters);
    });
});

describe('保存・匿名化・不変条件', () => {
  const run = (state: State, amplitude = 0) => {
    const engine = new IncidentEngine(state, { config: new IncidentConfig(MEMORY), amplitude, worldSeed: 2 });
    const saved: string[] = [];
    for (let m = 12; m < 18; m++) {
      engine.stepMonth(m);
      saved.push(JSON.stringify(engine.toSnapshot()));
    }
    return { engine, saved };
  };
  /** 走行前から記録を1件持つ世界（匿名化の対象にする）。 */
  const seeded = (): State => ({
    ...world(), period: { start: [1, 1], end: [1, 6] },
    alliance_refusals: [{
      proposer: 'a', target: 'd', target_head: 'head_d', common_enemy: false, adjacent_threat: false, hostile: false,
    }],
  });

  it.each([0, 40])('どの月末の保存から再開しても一致する（振幅%i）', (amplitude) => {
    const { engine, saved } = run(seeded(), amplitude);
    expect(engine.state.alliance_refusals!.length).toBeGreaterThan(1);
    for (const text of saved) {
      const resumed = IncidentEngine.fromSnapshot(JSON.parse(text) as Snapshot);
      for (let m = resumed.currentMonth! + 1; m < 18; m++) resumed.stepMonth(m);
      expect(resumed.state).toEqual(engine.state);
      expect(resumed.chronicle).toEqual(engine.chronicle);
    }
  });

  it('匿名化して戻すと一致する', () => {
    const base = run(seeded()).engine;
    const anon = anonymizedWorld(seeded());
    const renamed = run(anon.world).engine;
    expect(renamed.state.alliance_refusals![0].target_head).not.toBe('head_d');
    const restored = restoreIds(
      { refusals: renamed.state.alliance_refusals, events: renamed.chronicle }, anon.maps);
    expect(restored.refusals).toEqual(base.state.alliance_refusals);
    expect(stripDisplay(restored.events)).toEqual(stripDisplay(base.chronicle));
  });

  it('記憶が無効で再開すると、キーが消える', () => {
    expect(new IncidentEngine(seeded(), { config: new IncidentConfig(OFF) }).state).not.toHaveProperty('alliance_refusals');
    expect(new IncidentEngine(seeded(), { config: new IncidentConfig(MEMORY) }).state.alliance_refusals)
      .toHaveLength(1);
  });

  const record = (extra: Partial<Record<keyof AllianceRefusal, unknown>> = {}) => ({
    ...seeded().alliance_refusals![0], ...extra,
  }) as AllianceRefusal;

  it('未知のID・重複・型の誤りを拒否する', () => {
    const invalid = [
      [record({ proposer: 'z' })], [record({ target: 'z' })], [record({ target_head: 'z' })],
      [record({ target: 'a' })], [record({ common_enemy: 1 })], [record({ adjacent_threat: undefined })],
      [record({ hostile: 'no' })], [record(), record()],
    ];
    for (const alliance_refusals of invalid) {
      expect(() => validateInvariants({ ...world(), alliance_refusals })).toThrow(InvariantViolationError);
    }
  });

  it('断絶した勢力や死亡した当主の記録は通す', () => {
    const state = seeded();
    state.persons.head_d.alive = false;
    state.factions.d = { ...state.factions.d, exists: false, status: 'extinct', head: null as unknown as string };
    state.regions.rd.controller = 'e';
    expect(() => validateInvariants(state)).not.toThrow();
  });
});

describe('計測', () => {
  it.each([0, 40])('承諾の内訳は年代記の承諾点と一致する（振幅%i）', (amplitude) => {
    const state = world();
    const ctx = context(state, {}, amplitude);
    const events: AllianceProbeEvent[] = [];
    ctx.allianceProbe = (e) => { events.push(e); };
    resolveAlliances(ctx, [proposal('a', 'b'), proposal('b', 'a')], new Set());
    expect(events.map((e) => `${e.proposer}>${e.target}`)).toEqual(['a>b', 'b>a']);
    for (const e of events) expect(e.answer).toBe(e.targetTerms.score + e.noise);
    const [record] = ctx.chronicle;
    expect(Math.min(...events.map((e) => e.answer))).toBe(record.outcome.accept_score);
    expect(events.every((e) => e.acceptScore === record.outcome.accept_score)).toBe(true);
    if (!amplitude) expect(events.every((e) => e.noise === 0)).toBe(true);
    else expect(events[0].noise).not.toBe(0);
    expect(events[1].targetTerms).toEqual({
      politics: 100, ambition: 0, common_enemy: false, adjacent_threat: true, hostile: false, score: 120,
    });
  });

  it('点を出す前の不成立では通知しない', () => {
    const state = world();
    state.relations.push({ between: ['a', 'b'], kind: 'war' });
    const ctx = context(state);
    const events: AllianceProbeEvent[] = [];
    ctx.allianceProbe = (e) => { events.push(e); };
    resolveAlliances(ctx, [proposal('a', 'b')], new Set());
    expect(ctx.chronicle[0].outcome.reason).toBe('at_war');
    expect(events).toEqual([]);
    expect(state).not.toHaveProperty('alliance_refusals');
  });

  it('除外数は全候補が外れた月にも付く', () => {
    const state = world();
    state.relations = state.relations.filter((r) => !r.between.includes('c'));
    expect(plan(state, MUTUAL).event)
      .toMatchObject({ gate: 'no_candidates', candidates: 0, excluded: { no_motive: 4, refused: 0 } });
  });

  it('評価前に止まった月と、規則が無効のときは除外数を付けない', () => {
    const settling = world();
    settling.factions.a.independent_since_month = M;
    const collapsed = world();
    collapsed.regions.ra.controller = 'e';
    for (const state of [settling, collapsed]) {
      const { event } = plan(state, { ALLIANCE_MUTUAL_MOTIVE: 1, ALLIANCE_REFUSAL_MEMORY: 1 });
      expect(event.gate).toBeDefined();
      expect(event).not.toHaveProperty('excluded');
    }
    expect(plan(world()).event).not.toHaveProperty('excluded');
  });
});
