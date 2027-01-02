/** 人物のいない仮勢力（head: null・予定なし）。Issue #127 の全国仮置きが使う形。人工世界だけを使う。 */
import { describe, expect, it } from 'vitest';
import { IncidentConfig, IncidentEngine, validateInvariants, type Person, type Region, type State } from './index';

const START = 12;

const region = (controller: string | null, neighbors: string[], extra: Partial<Region> = {}): Region => ({
  controller, occupier: null, occupying_campaign_id: null, occupation_months: 0, neighbors, terrain: 'plain',
  population: 20000, kokudaka: 1000, devastation: 0, garrison: 1000, mobilizable_troops: 800, supply_stock: 100, ...extra,
});

const person = (fid: string, stats: Record<string, number> = {}): Person => ({
  alive: true, faction: fid, role: 'head', active_campaign_id: null,
  stats: { ambition: 100, leadership: 100, valor: 100, intellect: 100, politics: 100, loyalty: 80, ...stats },
});

/** 実勢力 a（野心的）— 仮勢力 s（人物なし）— 無主の地域 n。a は無主の n と s の間に位置する。 */
const world = (): State => ({
  period: { start: [1, 1], end: [5, 12] },
  factions: {
    a: { exists: true, status: 'active', head: 'head_a', heir_status: 'unknown', treasury_supply: 500, maintainable_troops: 0, exhaustion: 0 },
    s: {
      exists: true, status: 'active', head: null, heirs: [], heir_status: 'unknown', treasury_supply: 0,
      maintainable_troops: 0, exhaustion: 0, name: '試験', stub: { replace_with: 's', schedule: [] },
    },
  },
  persons: { head_a: person('a') },
  regions: {
    a1: region('a', ['n1', 's1']),
    n1: region(null, ['a1', 's1']),
    s1: region('s', ['a1', 'n1', 's2']),
    s2: region('s', ['s1']),
  },
  relations: [{ between: ['a', 's'], kind: 'hostile' }],
  campaigns: {},
} as unknown as State);

describe('人物のいない仮勢力', () => {
  it('読み込みの検証を通る', () => {
    expect(() => validateInvariants(world())).not.toThrow();
  });

  for (const amplitude of [0, 40]) {
    it(`敵対する実勢力に攻められても例外なく進み、防衛側の指揮官は null で記録される（振幅${amplitude}）`, () => {
      const engine = new IncidentEngine(world(), { amplitude, worldSeed: 7, config: new IncidentConfig({ SIEGE_MONTHS: 0 }) });
      for (let m = START; m < START + 48; m++) engine.stepMonth(m);
      validateInvariants(engine.state);
      const battles = engine.chronicle.filter((i) => i.kind === 'battle' && i.roles.defender === 's');
      expect(battles.length).toBeGreaterThan(0);
      for (const b of battles) expect(b.roles.defender_commander).toBeNull();
    });
  }

  it('守りが薄ければ地域を全部失う。勢力の status は active のまま残る（観測）', () => {
    const state = world();
    for (const id of ['s1', 's2']) Object.assign(state.regions[id], { garrison: 20, mobilizable_troops: 0, population: 1000, kokudaka: 0, supply_stock: 0 });
    const engine = new IncidentEngine(state, { amplitude: 0, worldSeed: 7, config: new IncidentConfig({ CONQUEST_RETURN_EXCESS: 0 }) });
    for (let m = START; m < START + 96; m++) { engine.stepMonth(m); validateInvariants(engine.state); }
    const lost = ['s1', 's2'].filter((id) => engine.state.regions[id].controller !== 's' || engine.state.regions[id].occupier !== null);
    expect(lost).toStrictEqual(['s1', 's2']);
    const kinds = new Set(engine.chronicle.map((i) => i.kind));
    for (const kind of ['invasion_launched', 'battle', 'control_changed']) expect(kinds.has(kind)).toBe(true);
    expect(engine.state.factions.s.status).toBe('active');
  });

  it('同じシードで2回進めると年代記が一致する', () => {
    const run = () => {
      const engine = new IncidentEngine(world(), { amplitude: 40, worldSeed: 7 });
      for (let m = START; m < START + 48; m++) engine.stepMonth(m);
      return JSON.stringify(engine.chronicle);
    };
    expect(run()).toBe(run());
  });
});
