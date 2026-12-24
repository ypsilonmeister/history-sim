/**
 * 同盟の自発的な破棄（Issue #160、§11-79）。人工世界のみ。
 * 振幅0は乱数を引かないので1回の走行で調べる（Issue #162）。
 */
import { describe, expect, it } from 'vitest';
import { faction, person, region, START, twoSides } from '../../test-fixtures/twoSides.ts';
import {
  IncidentConfig, IncidentEngine, IncidentValueError, PurposeRNG, type ConfigValues, type InvasionIntent,
  type Snapshot, type State,
} from './index.ts';
import type { InvasionEvaluation } from './probes.ts';
import { evaluateDecisions, resolveConflictsAndLaunch } from './processes.ts';

const ON: Partial<ConfigValues> = { ALLIANCE_BREAK_ENABLED: 1, INVASION_THRESHOLD: -999 };

/** a の r1 から、同盟相手 b の r2 へ出兵できる世界。 */
function allied(): State {
  const s = twoSides({ r1: { mobilizable_troops: 1000, supply_stock: 300 } });
  s.relations = [{ between: ['a', 'b'], kind: 'alliance' }];
  s.factions.a.maintainable_troops = 1000;
  return s;
}

function decide(state: State, overrides: Partial<ConfigValues> = ON, amplitude = 0) {
  const rng = new PurposeRNG(0);
  const evaluations: InvasionEvaluation[] = [];
  const [intents] = evaluateDecisions(state, new IncidentConfig(overrides), rng, amplitude, START, undefined,
    (c) => { if (c.attacker === 'a') evaluations.push(c); });
  const invasion = intents.find((i): i is InvasionIntent => 'attacker_id' in i && i.attacker_id === 'a');
  return { intents, invasion, evaluations, rng };
}

/** 判断の後に mutate で盤面を変えてから、解決する。 */
function resolve(mutate: (s: State) => void = () => {}, overrides: Partial<ConfigValues> = ON) {
  const engine = new IncidentEngine(allied(), { config: new IncidentConfig(overrides) });
  const { invasion } = decide(engine.state, overrides);
  mutate(engine.state);
  engine.ctx.month_index = START;
  resolveConflictsAndLaunch(engine.ctx, [invasion!]);
  const kinds = engine.chronicle.map((i) => i.kind);
  const find = (kind: string) => engine.chronicle.find((i) => i.kind === kind);
  const relationOf = (x: string, y: string) =>
    engine.state.relations.find((r) => r.between.includes(x) && r.between.includes(y))?.kind ?? null;
  return { engine, invasion: invasion!, kinds, find, relationOf };
}

/** a・b と同盟する第三の勢力 c。r3 は r1 に隣接しない。 */
function addAlly(s: State): void {
  s.factions.c = faction('head_c');
  s.persons.head_c = person('c');
  s.regions.r3 = region('c', []);
  s.relations.push({ between: ['a', 'c'], kind: 'alliance' });
}

describe('設定', () => {
  it('既定は無効で、範囲外の値を拒む', () => {
    const cfg = new IncidentConfig();
    expect([cfg.ALLIANCE_BREAK_ENABLED, cfg.ALLIANCE_BREAK_RELUCTANCE_PERCENT]).toEqual([0, 100]);
    for (const bad of [{ ALLIANCE_BREAK_ENABLED: 2 }, { ALLIANCE_BREAK_RELUCTANCE_PERCENT: -1 },
      { ALLIANCE_BREAK_RELUCTANCE_PERCENT: 101 }, { ALLIANCE_BREAK_RELUCTANCE_PERCENT: 0.5 }]) {
      expect(() => new IncidentConfig(bad)).toThrow(IncidentValueError);
    }
  });
});

describe('判断', () => {
  it('無効なら同盟相手は候補に入らず、項も乱数も現れない', () => {
    const run = decide(allied(), { INVASION_THRESHOLD: -999 }, 20);
    expect(run.invasion).toBeUndefined();
    expect(run.evaluations).toEqual([]);
    expect(run.rng.counters).toEqual({});
  });

  it('同盟の点を引いた点が閾値に1点でも届かなければ出陣しない', () => {
    const { evaluations } = decide(allied());
    const [{ score, terms }] = evaluations;
    expect(terms.alliance).toBeLessThan(0);
    expect(decide(allied(), { ...ON, INVASION_THRESHOLD: score }).invasion?.breaks_alliance)
      .toEqual({ with: 'b', reluctance: -terms.alliance! });
    expect(decide(allied(), { ...ON, INVASION_THRESHOLD: score + 1 }).invasion).toBeUndefined();
  });

  it('抑止の割合は点から引く量を変える', () => {
    const full = decide(allied()).evaluations[0];
    const half = decide(allied(), { ...ON, ALLIANCE_BREAK_RELUCTANCE_PERCENT: 50 }).evaluations[0];
    expect(half.terms.alliance).toBe(-Math.floor(-full.terms.alliance! / 2));
    expect(half.score - full.score).toBe(half.terms.alliance! - full.terms.alliance!);
  });

  it.each(['subordinate', 'truce'])('%s の相手は破らない', (kind) => {
    const s = allied();
    s.relations = [{ between: ['a', 'b'], kind }];
    expect(decide(s).evaluations).toEqual([]);
  });

  it('仮勢力との同盟は破らない', () => {
    const s = allied();
    s.factions.b.stub = { replace_with: 'test', schedule: [] };
    expect(decide(s).evaluations).toEqual([]);
  });

  it('目標維持が有効なら、同盟相手に占領された自領も候補にせず、乱数も引かない', () => {
    const s = allied();
    s.regions.r2 = region('a', ['r1'], { occupier: 'b' });
    const run = decide(s, { ...ON, STRATEGIC_GOAL_ENABLED: 1 }, 20);
    expect(run.invasion).toBeUndefined();
    expect(run.evaluations).toEqual([]);
    expect(run.rng.counters).toEqual({});
  });
});

describe('解決', () => {
  it('同じ月に破棄してから出陣し、敵対と遺恨が残る', () => {
    const { engine, invasion, kinds, find, relationOf } = resolve();
    expect(kinds).toEqual(['alliance_broken', 'invasion_launched']);
    const broken = find('alliance_broken')!;
    expect(broken.roles).toEqual({ faction: 'a', factions: ['a', 'b'] });
    expect(broken.outcome).toEqual({
      target: 'r2', score: invasion.priority_score, reluctance: invasion.breaks_alliance!.reluctance,
    });
    expect(find('invasion_launched')!.causal_links).toContain(broken.incident_id);
    expect(relationOf('a', 'b')).toBe('hostile');
    expect(engine.state.war_grievances).toHaveLength(2);
  });

  it('判断の後に兵力が変わっても、抑止の量は命令の値のまま', () => {
    const { invasion, find } = resolve((s) => { s.regions.r2.garrison = 5000; s.persons.head_a.stats.politics = 99; });
    expect(find('alliance_broken')!.outcome.reluctance).toBe(invasion.breaks_alliance!.reluctance);
  });

  it.each([
    ['兵糧', (s: State) => { s.regions.r1.supply_stock = 0; }],
    ['兵', (s: State) => { s.regions.r1.mobilizable_troops = 0; }],
    ['指揮官', (s: State) => { s.persons.head_a.active_campaign_id = 'elsewhere'; }],
  ])('%sの不足で見送られたら同盟は残る', (_, mutate) => {
    const { kinds, relationOf } = resolve(mutate);
    expect(kinds).toEqual(['intent_rejected']);
    expect(relationOf('a', 'b')).toBe('alliance');
  });

  it('保持者が別の同盟相手に替わったら見送り、その同盟は残る', () => {
    const { kinds, find, relationOf } = resolve((s) => { addAlly(s); s.regions.r2.controller = 'c'; });
    expect(kinds).toEqual(['intent_rejected']);
    expect(find('intent_rejected')!.outcome.reason).toBe('target_already_friendly_or_owned');
    expect([relationOf('a', 'b'), relationOf('a', 'c')]).toEqual(['alliance', 'alliance']);
  });

  it('保持者が友好でない勢力に替わったら出陣し、元の同盟は残る', () => {
    const { kinds, relationOf } = resolve((s) => {
      addAlly(s);
      s.relations = [{ between: ['a', 'b'], kind: 'alliance' }];
      s.regions.r2.controller = 'c';
    });
    expect(kinds).toEqual(['invasion_launched']);
    expect(relationOf('a', 'b')).toBe('alliance');
  });

  it('同じ月に解消済みなら、破棄を記録せず出陣する', () => {
    const { kinds } = resolve((s) => { s.relations = []; });
    expect(kinds).toEqual(['invasion_launched']);
  });
});

it('途中の保存から再開しても通しの走行と一致する', () => {
  const run = () => new IncidentEngine(allied(), { config: new IncidentConfig(ON) });
  const full = run();
  full.run(START, START + 8);
  expect(full.chronicle.some((i) => i.kind === 'alliance_broken')).toBe(true);
  const head = run();
  head.run(START, START);
  const resumed = IncidentEngine.fromSnapshot(JSON.parse(JSON.stringify(head.toSnapshot())) as Snapshot);
  resumed.run(START + 1, START + 8);
  expect(resumed.state).toEqual(full.state);
  expect(resumed.chronicle).toEqual(full.chronicle);
});
