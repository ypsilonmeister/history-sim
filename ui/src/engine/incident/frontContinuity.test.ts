import { expect, it } from 'vitest';
import { faction, person, twoSides } from '../../test-fixtures/twoSides.ts';
import { IncidentConfig, IncidentEngine, IncidentValueError, type ConfigValues } from './index.ts';
import { evaluateDecisions } from './processes.ts';
import { type InvasionEvaluation } from './probes.ts';

const month = 40;
function world(ages = [1, 24]) {
  const s = twoSides({ r1: { mobilizable_troops: 400, neighbors: ['r2', 'r3'] }, r2: { garrison: 0 } });
  s.period.end = [4, 12];
  s.relations = [];
  s.factions.a.maintainable_troops = 2000;
  s.regions.r3 = structuredClone(s.regions.r2);
  ages.forEach((age, i) => {
    s.campaigns[i] = {
      attacker: 'a', commander: 'head_a', origin: 'r1', target: 'r3', launch_month: month - age,
      troops_active: 0, supply_carried: 0, supply_line_ok: false, phase: 'ended',
      contested: false, objective_outcome: 'repulsed',
    };
  });
  return s;
}

function evaluate(s = world(), overrides: Partial<ConfigValues> = {}) {
  const cfg = new IncidentConfig({ COMMIT_RATIO_PERCENT: 50, FRONT_CONTINUITY_PENALTY: 20, ...overrides });
  const candidates: InvasionEvaluation[] = [];
  const rng = new IncidentEngine(twoSides()).ctx.rng;
  evaluateDecisions(s, cfg, rng, 0, month, undefined, c => candidates.push(c));
  return candidates;
}

it('終了した出兵も1〜24か月前なら数え、別方面だけ順位と閾値判定が変わる', () => {
  const [base] = evaluate(world(), { FRONT_CONTINUITY_PENALTY: 0 });
  expect(base).toMatchObject({ target: 'r2', reason: 'selected' });
  expect(base.terms).not.toHaveProperty('continuity');
  const [other, front] = evaluate(world(), { INVASION_THRESHOLD: base.score });
  expect(other).toMatchObject({ score: base.score - 20, reason: 'below_threshold', terms: { continuity: -20 } });
  expect(front).toMatchObject({ target: 'r3', reason: 'selected', score: base.score });
  expect(front.terms).not.toHaveProperty('continuity');
});

it('既定は無効。無効でも各設定の下限と安全な整数を検査する', () => {
  expect(new IncidentConfig()).toMatchObject({
    FRONT_CONTINUITY_PENALTY: 0, FRONT_CONTINUITY_MONTHS: 24, FRONT_CONTINUITY_MIN_LAUNCHES: 2,
  });
  for (const [key, min] of Object.entries({
    FRONT_CONTINUITY_PENALTY: 0, FRONT_CONTINUITY_MONTHS: 1, FRONT_CONTINUITY_MIN_LAUNCHES: 1,
  })) {
    for (const value of [min - 1, 1.5, Number.MAX_SAFE_INTEGER + 1]) {
      expect(() => new IncidentConfig({ [key]: value })).toThrow(IncidentValueError);
    }
  }
});

it('当月・未来・窓外は数えず、窓と必要回数を変更できる', () => {
  for (const ages of [[1], [1, 0, -1, 25]]) {
    expect(evaluate(world(ages))[0].terms).not.toHaveProperty('continuity');
  }
  expect(evaluate(world(), { FRONT_CONTINUITY_MONTHS: 23 })[0].terms).not.toHaveProperty('continuity');
  expect(evaluate(world([1]), { FRONT_CONTINUITY_MIN_LAUNCHES: 1 })[0].terms.continuity).toBe(-20);
});

it('出発地・攻撃側ごとに数え、別の出発地からも継続先は免除する', () => {
  for (const change of [{ origin: 'r4' }, { attacker: 'b' }, { target: 'r2' }]) {
    const s = world();
    Object.assign(s.campaigns[0], change);
    expect(evaluate(s)[0].terms).not.toHaveProperty('continuity');
  }
  const s = world();
  s.regions.r4 = { ...s.regions.r1, neighbors: ['r3'], mobilizable_troops: 0 };
  s.regions.r3.neighbors.push('r4');
  for (const c of Object.values(s.campaigns)) c.origin = 'r4';
  expect(evaluate(s).map(c => c.terms.continuity)).toEqual([-20, undefined]);
});

it('占領を優先し、自領・無主になった戦線は除く。複数の戦線でも減点は一度', () => {
  const s = world();
  s.regions.r3.occupier = 'a';
  expect(evaluate(s)[0].terms).not.toHaveProperty('continuity');
  s.regions.r3.occupier = null;
  s.regions.r3.controller = null;
  expect(evaluate(s)[0].terms).not.toHaveProperty('continuity');
  s.regions.r3.controller = 'a';
  s.regions.r3.occupier = 'b';
  expect(evaluate(s)[0].terms.continuity).toBe(-20);
  s.regions.r4 = structuredClone(s.regions.r2);
  s.campaigns[2] = { ...s.campaigns[0], target: 'r4' };
  s.campaigns[3] = { ...s.campaigns[1], target: 'r4' };
  expect(evaluate(s)[0].terms.continuity).toBe(-20);
});

it('無主・戦争・敵対は減点せず、停戦と関係ゲートの却下を維持する', () => {
  const s = world();
  s.regions.r2.controller = null;
  expect(evaluate(s)[0]).toMatchObject({ target: 'r2', defender: null });
  expect(evaluate(s)[0].terms).not.toHaveProperty('continuity');
  s.regions.r2.controller = 'b';
  expect(evaluate(s, { RELATION_GATE: 1 })[0].reason).toBe('no_relation_no_motive');
  for (const kind of ['war', 'hostile']) {
    s.relations = [{ between: ['a', 'b'], kind }];
    expect(evaluate(s)[0].terms).not.toHaveProperty('continuity');
  }
  s.relations = [{ between: ['a', 'b'], kind: 'truce' }];
  expect(evaluate(s)).toEqual([]);
});

it('要請・大義・名分が正なら免除する', () => {
  const s = world();
  const motive = { attacker: 'a', defender: 'b', start_month: month, points: 7, source: 'test' };
  s.invasion_motives = [{ ...motive, kind: 'request', requester: 'b' }];
  expect(evaluate(s)[0].terms).not.toHaveProperty('continuity');
  s.invasion_motives = [{ ...motive, kind: 'justification', target: 'r2' }];
  expect(evaluate(s)[0].terms).not.toHaveProperty('continuity');
  s.invasion_motives = [];
  s.factions.a.nominal_cause = { against: 'b', expires_month: month + 1, incident_id: 'test' };
  expect(evaluate(s)[0].terms).not.toHaveProperty('continuity');
});

it('負の名分が正の要請を上回っても減点を免除する', () => {
  const s = world();
  s.persons.head_nom = person('nom');
  s.factions.nom = { ...faction('head_nom'), nominal_house: { host: 'b', lean_to: null, lean: 0 } };
  s.factions.a.nominal_superior = s.factions.b.nominal_superior = 'nom';
  expect(evaluate(s)[0].terms.continuity).toBe(-20);
  s.invasion_motives = [{ kind: 'request', requester: 'nom', attacker: 'a', defender: 'b',
    start_month: month, points: 7, source: 'test' }];
  const { terms } = evaluate(s)[0];
  expect(terms.request).toBe(7);
  expect(terms.nominal).toBeLessThan(-terms.request);
  expect(terms).not.toHaveProperty('continuity');
});
