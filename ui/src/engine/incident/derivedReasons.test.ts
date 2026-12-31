import { describe, expect, it } from 'vitest';
import { person, twoSides } from '../../test-fixtures/twoSides.ts';
import { IncidentConfig, IncidentEngine, IncidentValueError, type ConfigValues, type State } from './index.ts';
import { evaluateDecisions } from './processes.ts';
import { type InvasionEvaluation } from './probes.ts';
import { attackReasons, expireReasonRecords, recordReason, setPairRelation } from './relations.ts';
import { evaluateIntents } from './repertoire.ts';

const month = 40;
const ON = { UNMOTIVATED_INVASION_PENALTY: 60, UNMOTIVATED_INFILTRATION_PENALTY: 60 };

/** a が r1、b が r2 を持ち、関係のない第三者 c が地域を持たずにいる。 */
function world(change: (s: State) => void = () => {}) {
  const s = twoSides({ r1: { mobilizable_troops: 400 }, r2: { garrison: 0 } });
  s.period.end = [4, 12];
  s.relations = [];
  s.factions.a.maintainable_troops = 2000;
  s.factions.c = { ...structuredClone(s.factions.b), head: 'head_c' };
  s.persons.head_c = { ...structuredClone(s.persons.head_b), faction: 'c' };
  change(s);
  return s;
}
const reasons = (s: State, cfg = new IncidentConfig(ON)) => attackReasons(s, cfg, month, 'a', 'b', 'r2');
const tie = (a: string, b: string, kind: string) => (s: State) => { s.relations.push({ between: [a, b], kind }); };
const record = (kind: 'attack' | 'alliance' | 'subordinate', actor: string, other: string, age = 1) => (s: State) => {
  (s.reason_records ??= []).push({ kind, actor, other, month_index: month - age });
};

function invasion(s: State, overrides: Partial<ConfigValues> = ON) {
  const seen: InvasionEvaluation[] = [];
  evaluateDecisions(s, new IncidentConfig({ COMMIT_RATIO_PERCENT: 50, ...overrides }),
    new IncidentEngine(twoSides()).ctx.rng, 0, month, undefined, (c) => seen.push(c));
  return seen.find((c) => c.attacker === 'a')!;
}

describe('攻める理由の導出（§11-100、Issue #291）', () => {
  it('関係のない相手には、何も無ければ理由も無い', () => {
    expect(reasons(world())).toEqual([]);
  });

  it('味方と敵対しているだけで戦っていない相手は、攻める理由にならない', () => {
    expect(reasons(world((s) => { tie('a', 'c', 'alliance')(s); tie('b', 'c', 'hostile')(s); }))).toEqual([]);
  });

  it.each([
    ['攻められた', 'retaliation', [record('attack', 'b', 'a')]],
    ['味方と戦争中の相手', 'ally_war', [tie('a', 'c', 'alliance'), tie('b', 'c', 'war')]],
    ['味方を攻めた相手', 'ally_war', [tie('a', 'c', 'alliance'), record('attack', 'b', 'c')]],
    ['敵の味方', 'enemy_friend', [tie('a', 'c', 'hostile'), tie('b', 'c', 'subordinate')]],
    ['旧主の戦', 'former_overlord_war', [record('subordinate', 'a', 'c'), tie('b', 'c', 'war')]],
    ['切れた同盟', 'broken_alliance', [record('alliance', 'a', 'b')]],
    ['同じ主筋', 'same_overlord', [(s: State) => {
      s.factions.a.nominal_superior = 'c';
      s.factions.b.nominal_superior = 'c';
    }]],
    ['敵の地域の隣', 'enemy_road', [tie('a', 'c', 'war'), (s: State) => {
      s.regions.r3 = { ...structuredClone(s.regions.r2), controller: 'c', neighbors: ['r2'] };
      s.regions.r2.neighbors.push('r3');
    }]],
  ] as const)('%s', (_label, reason, changes) => {
    expect(reasons(world((s) => changes.forEach((f) => f(s))))).toEqual([reason]);
  });

  it('自分が攻めたことは理由にならず、期間を過ぎた記録も数えない', () => {
    expect(reasons(world(record('attack', 'a', 'b')))).toEqual([]);
    expect(reasons(world(record('attack', 'b', 'a', 24)))).toEqual(['retaliation']);
    expect(reasons(world(record('attack', 'b', 'a', 25)))).toEqual([]);
  });
});

describe('理由のない攻めへの減点', () => {
  it('理由のない出兵だけ点が下がる。0 なら項も現れない', () => {
    const base = invasion(world(), { UNMOTIVATED_INVASION_PENALTY: 0 });
    expect(base.terms).not.toHaveProperty('unmotivated');
    expect(invasion(world())).toMatchObject({ score: base.score - 60, terms: { unmotivated: -60 } });
    const answered = invasion(world(record('attack', 'b', 'a')));
    expect(answered.score).toBe(base.score);
    expect(answered.terms).not.toHaveProperty('unmotivated');
  });

  it('交戦中の相手と、占領された自領の奪回には掛からない', () => {
    expect(invasion(world(tie('a', 'b', 'war'))).terms).not.toHaveProperty('unmotivated');
    expect(invasion(world((s) => {
      s.regions.r2.controller = 'a';
      s.regions.r2.occupier = 'b';
    })).terms).not.toHaveProperty('unmotivated');
  });

  it('理由のない浸透も点が下がり、理由があれば下がらない', () => {
    const score = (change: (s: State) => void, overrides: Partial<ConfigValues>) => {
      const s = world((w) => {
        w.persons.agent = { ...person('a'), role: 'retainer',
          stats: { ambition: 50, leadership: 50, valor: 50, intellect: 90, politics: 50, loyalty: 80 } };
        change(w);
      });
      let found: number | undefined;
      evaluateIntents(s, new IncidentConfig(overrides), new IncidentEngine(twoSides()).ctx.rng, 0, month, (e) => {
        if (e.kind === 'infiltration' && e.actor === 'a' && e.target === 'r2') found = e.score;
      });
      return found;
    };
    const base = score(() => {}, {});
    expect(base).toBeTypeOf('number');
    expect(score(() => {}, ON)).toBe(base! - 60);
    expect(score(record('attack', 'b', 'a'), ON)).toBe(base);
  });
});

describe('理由の記録', () => {
  it('同盟が切れた月を両側に残し、同じ組は新しい月に置き換え、期間が過ぎれば消す', () => {
    const { ctx } = new IncidentEngine(world(tie('a', 'b', 'alliance')), { config: new IncidentConfig(ON) });
    ctx.month_index = month;
    setPairRelation(ctx, [], 'a', 'b', null);
    expect(ctx.state.reason_records).toEqual([
      { kind: 'alliance', actor: 'a', other: 'b', month_index: month },
      { kind: 'alliance', actor: 'b', other: 'a', month_index: month },
    ]);
    ctx.month_index = month + 2;
    recordReason(ctx, 'alliance', 'a', 'b');
    expect(ctx.state.reason_records).toHaveLength(2);
    ctx.month_index = month + 25;
    expireReasonRecords(ctx);
    expect(ctx.state.reason_records).toEqual([{ kind: 'alliance', actor: 'a', other: 'b', month_index: month + 2 }]);
  });

  it('理由を使う規則がすべて0なら記録しない', () => {
    const { ctx } = new IncidentEngine(world(tie('a', 'b', 'alliance')), {
      config: new IncidentConfig({ UNMOTIVATED_INVASION_PENALTY: 0, PASSAGE_REQUEST: 0, PEACE_HOLDS: 0 }),
    });
    setPairRelation(ctx, [], 'a', 'b', null);
    recordReason(ctx, 'attack', 'a', 'b');
    expect(ctx.state).not.toHaveProperty('reason_records');
  });

  it('既定は出兵だけ 60 で、範囲外の設定を拒む', () => {
    expect(new IncidentConfig()).toMatchObject({
      UNMOTIVATED_INVASION_PENALTY: 60, UNMOTIVATED_INFILTRATION_PENALTY: 0, REASON_WINDOW_MONTHS: 24,
    });
    for (const [key, bad] of [['UNMOTIVATED_INVASION_PENALTY', -1], ['UNMOTIVATED_INFILTRATION_PENALTY', 1.5],
      ['REASON_WINDOW_MONTHS', 0]] as const) {
      expect(() => new IncidentConfig({ [key]: bad })).toThrow(IncidentValueError);
    }
  });
});
