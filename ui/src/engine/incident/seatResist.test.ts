import { describe, expect, it } from 'vitest';
import { person, START, twoSides } from '../../test-fixtures/twoSides.ts';
import { IncidentConfig, IncidentEngine, type ConfigValues, type State } from './index.ts';
import { expireSeatWins, recordSeatWin, seatOf } from './relations.ts';

/** a の浸透が b の本領 r2 で、この月に 100 へ届く。b の当主の統率と政治の和は 100。 */
function world(change: (s: State) => void = () => {}) {
  const s = twoSides();
  s.period.start = [2, 1];
  s.factions.b.seat_region = 'r2';
  s.persons.agent = { ...person('a'), role: 'retainer', stats: { ...person('a').stats, intellect: 90 } };
  s.persons.loyal = { ...person('b'), role: 'retainer', stats: { ...person('b').stats, loyalty: 90 } };
  s.persons.weak = { ...person('b'), role: 'retainer', stats: { ...person('b').stats, loyalty: 60 } };
  s.regions.r2.resource_bases = ['loyal', 'weak'];
  s.infiltrations = {
    inf1: {
      actor: 'a', target_region: 'r2', target_faction: 'b', agent: 'agent',
      progress: 95, phase: 'active', start_month: START - 2, months_active: 2, last_incident_id: null,
    },
  };
  change(s);
  return s;
}

function run(change?: (s: State) => void, overrides: Partial<ConfigValues> = {}) {
  const engine = new IncidentEngine(world(change), {
    config: new IncidentConfig({ INVASION_THRESHOLD: 9999, INTRIGUE_THRESHOLD: 9999, ...overrides }),
  });
  engine.stepMonth(START);
  return engine;
}
const kinds = (e: IncidentEngine) => e.chronicle.map((i) => i.kind);
const win = (actor: string, age: number) => (s: State) => {
  s.seat_wins = [{ actor, other: 'b', region: 'r2', month_index: START - age }];
};

describe('本領の内応への抵抗（§11-106、Issue #32）', () => {
  it('まとまった家の本領は移らず、守備兵の一部と、忠誠の最も低い家臣だけが揺らぐ', () => {
    const engine = run();
    expect(engine.state.regions.r2.controller).toBe('b');
    expect(kinds(engine)).not.toContain('infiltration_completed');
    const [held] = engine.chronicle.filter((i) => i.kind === 'infiltration_resisted');
    expect(held).toMatchObject({ region_id: 'r2', roles: { actor: 'a', agent: 'agent', target_faction: 'b' } });
    expect(engine.state.infiltrations!.inf1.phase).toBe('aborted');
    const { INFILTRATION_DEFECT_GARRISON_PERCENT: percent, INTRIGUE_LOYALTY_DROP: drop } = engine.config;
    const garrison = held.state_diffs.find((d) => d.path === 'regions.r2.garrison')!;
    expect(garrison.after).toBe(Number(garrison.before) - Math.floor(Number(garrison.before) * percent / 100));
    const loyalty = held.state_diffs.filter((d) => d.path.startsWith('persons.'));
    expect(loyalty.map((d) => d.path.split('.')[1])).toEqual(['weak']);
    expect(Number(loyalty[0].before) - Number(loyalty[0].after)).toBe(drop);
  });

  it.each<[string, (s: State) => void]>([
    ['本領でない', (s) => { delete s.factions.b.seat_region; }],
    ['当主の統率と政治の和が100に届かない', (s) => { s.persons.head_b.stats.politics = 49; }],
    ['当主が幼い', (s) => { s.persons.head_b.minor = true; }],
    ['仕掛けた側が24か月以内に野戦で勝っている', win('a', 24)],
  ])('%s なら移る', (_label, change) => {
    const engine = run(change);
    expect(engine.state.regions.r2.controller).toBe('a');
    expect(kinds(engine)).toContain('infiltration_completed');
  });

  it.each<[string, (s: State) => void]>([
    ['勝ったのが別の勢力', (s) => { s.factions.c = structuredClone(s.factions.a); s.factions.c.head = 'head_c'; s.persons.head_c = { ...person('c') }; win('c', 1)(s); }],
    ['勝ったのが25か月前', win('a', 25)],
    ['本領を home_region だけが示す', (s) => { delete s.factions.b.seat_region; s.factions.b.home_region = 'r2'; }],
  ])('%s でも移らない', (_label, change) => {
    expect(run(change).state.regions.r2.controller).toBe('b');
  });

  it('設定0では、本領でも移り、勝ちも記録しない', () => {
    expect(run(undefined, { SEAT_RESIST_ENABLED: 0 }).state.regions.r2.controller).toBe('a');
    const { ctx } = new IncidentEngine(world(), { config: new IncidentConfig({ SEAT_RESIST_ENABLED: 0 }) });
    recordSeatWin(ctx, 'a', 'b', 'r2');
    expect(ctx.state).not.toHaveProperty('seat_wins');
  });

  it('勝ちの記録は本領だけに付き、同じ組は新しい1件にまとめ、期限で消える', () => {
    const { ctx } = new IncidentEngine(world());
    ctx.month_index = START;
    recordSeatWin(ctx, 'a', 'b', 'r1');
    expect(ctx.state).not.toHaveProperty('seat_wins');
    recordSeatWin(ctx, 'a', 'b', 'r2');
    ctx.month_index = START + 3;
    recordSeatWin(ctx, 'a', 'b', 'r2');
    expect(ctx.state.seat_wins).toEqual([{ actor: 'a', other: 'b', region: 'r2', month_index: START + 3 }]);
    ctx.month_index = START + 3 + 24;
    expireSeatWins(ctx);
    expect(ctx.state.seat_wins).toHaveLength(1);
    ctx.month_index += 1;
    expireSeatWins(ctx);
    expect(ctx.state.seat_wins).toEqual([]);
  });

  it('攻め手が本領の合戦に勝つと記録される', () => {
    const s = twoSides({ r1: { garrison: 200, mobilizable_troops: 900 }, r2: { garrison: 60 } });
    s.factions.b.seat_region = 'r2';
    const engine = new IncidentEngine(s, { config: new IncidentConfig({ INVASION_THRESHOLD: -999 }) });
    engine.run();
    const wins = engine.chronicle.filter((i) => i.kind === 'battle' && i.region_id === 'r2'
      && i.roles.defender === 'b' && i.outcome.battle_outcome === 'attacker_victory');
    expect(wins.length).toBeGreaterThan(0);
    expect(engine.state.seat_wins).toBeDefined();
  });

  it('本領は seat_region を先に読み、存在しない地域は弾く', () => {
    const s = world((w) => { w.factions.b.home_region = 'r1'; });
    expect(seatOf(s.factions.b)).toBe('r2');
    expect(seatOf(s.factions.a)).toBeNull();
    s.factions.b.seat_region = 'none';
    expect(() => new IncidentEngine(s)).toThrow('factions.b.seat_region is not a region');
  });
});
