/** 支配交代後の浸透冷却（INFILTRATION_CONTROL_COOLDOWN_MONTHS、e4-0.39 で既定 12）。人工世界のみ。 */
import { describe, expect, it } from 'vitest';
import {
  IncidentConfig,
  IncidentEngine,
  IncidentValueError,
  InvariantViolationError,
  validateInvariants,
  type InfiltrationIntent,
  type State,
} from './index.ts';
import { evaluateDecisions } from './processes.ts';
import { START, twoSides } from '../../test-fixtures/twoSides.ts';

function cooldownWorld(): State {
  const s = twoSides();
  const base = structuredClone(s.persons.head_a);
  s.persons.head_a.stats.intellect = 70;
  s.persons.head_a.stats.politics = 60;
  s.persons.head_b.stats.intellect = 60;
  s.persons.head_b.stats.politics = 60;
  s.persons.agent_a = {
    ...base,
    name: 'agent_a',
    faction: 'a',
    role: 'retainer',
    active_campaign_id: null,
    stats: { leadership: 50, valor: 50, intellect: 75, politics: 60, loyalty: 80, ambition: 30 },
  };
  s.persons.agent_b = {
    ...base,
    name: 'agent_b',
    faction: 'b',
    role: 'retainer',
    active_campaign_id: null,
    stats: { leadership: 50, valor: 50, intellect: 75, politics: 60, loyalty: 80, ambition: 30 },
  };
  s.factions.a.treasury_supply = 300;
  s.factions.b.treasury_supply = 300;
  s.factions.a.exhaustion = 0;
  s.factions.b.exhaustion = 0;
  s.regions.r2.garrison = 100;
  s.regions.r2.devastation = 20;
  s.relations = [{ between: ['a', 'b'], kind: 'hostile' }];
  return s;
}

function intentAt(state: State, month: number, cooldown: number): InfiltrationIntent | null {
  const engine = new IncidentEngine(state, {
    config: new IncidentConfig({
      INFILTRATION_CONTROL_COOLDOWN_MONTHS: cooldown,
      INFILTRATION_THRESHOLD: 1,
    }),
  });
  engine.ctx.month_index = month;
  const [intents] = evaluateDecisions(engine.state, engine.config, engine.ctx.rng, 0, month);
  return intents.find((i): i is InfiltrationIntent => i.kind === 'infiltration' && i.actor_id === 'a' && i.target_region === 'r2') ?? null;
}

describe('支配交代後の浸透冷却（INFILTRATION_CONTROL_COOLDOWN_MONTHS）', () => {
  it('既定は 12 で、0 で無効化でき、負数や非整数を拒む', () => {
    expect(new IncidentConfig().INFILTRATION_CONTROL_COOLDOWN_MONTHS).toBe(12);
    expect(new IncidentConfig({ INFILTRATION_CONTROL_COOLDOWN_MONTHS: 0 }).INFILTRATION_CONTROL_COOLDOWN_MONTHS).toBe(0);
    for (const v of [-1, 1.5, Number.NaN]) {
      expect(() => new IncidentConfig({ INFILTRATION_CONTROL_COOLDOWN_MONTHS: v })).toThrow(IncidentValueError);
    }
  });

  it('支配交代後 K か月未満は新規浸透の候補から外し、K か月ちょうどで解禁する', () => {
    const s = cooldownWorld();
    s.regions.r2.last_control_change_month = START;

    // 既定 0 なら直後でも候補に入る
    expect(intentAt(structuredClone(s), START, 0)).not.toBeNull();

    // K = 3 なら START, START+1, START+2 は除外、START+3 で解禁
    expect(intentAt(structuredClone(s), START, 3)).toBeNull();
    expect(intentAt(structuredClone(s), START + 1, 3)).toBeNull();
    expect(intentAt(structuredClone(s), START + 2, 3)).toBeNull();
    expect(intentAt(structuredClone(s), START + 3, 3)).not.toBeNull();
  });

  it('浸透完了で支配が替わると last_control_change_month を記録し、冷却満了まで再浸透を抑える（再開一致含む）', () => {
    const base = cooldownWorld();
    // b に別地域 r3 を持たせ、r2 を奪われたあとも b が存続して r2 に隣接するようにする
    base.regions.r3 = { ...structuredClone(base.regions.r2), neighbors: ['r2'], kokudaka: 50000 };
    base.regions.r1.garrison = 1500;
    base.regions.r1.devastation = 0;
    base.regions.r2.neighbors = ['r1', 'r3'];
    base.regions.r2.kokudaka = 1000;
    base.regions.r2.devastation = 80;
    base.infiltrations = {
      inf1: {
        actor: 'a',
        target_region: 'r2',
        target_faction: 'b',
        agent: 'agent_a',
        progress: 99,
        phase: 'active',
        start_month: START,
        months_active: 1,
        last_incident_id: 'init',
      },
    };

    const common = {
      INFILTRATION_THRESHOLD: 120,
      INVASION_THRESHOLD: 9999,
      INTRIGUE_THRESHOLD: 9999,
      SEAT_RESIST_ENABLED: 0,
    };

    // 既定 0: last_control_change_month を記録せず、翌月から再浸透が始まる
    const off = new IncidentEngine(structuredClone(base), {
      config: new IncidentConfig({ ...common, INFILTRATION_CONTROL_COOLDOWN_MONTHS: 0 }),
    });
    off.run(null, START + 2);
    expect(off.state.regions.r2.controller).toBe('a');
    expect(off.state.regions.r2.last_control_change_month).toBeUndefined();
    const offBStarts = off.chronicle.filter(
      (i) => i.kind === 'infiltration_started' && i.roles.actor === 'b' && i.region_id === 'r2',
    );
    expect(offBStarts.length).toBe(1);
    expect(offBStarts[0].month_index).toBe(START + 2);

    // K = 4: 支配交代月を記録し、changedAt + 4 まで b の再浸透を抑える
    const on = new IncidentEngine(structuredClone(base), {
      config: new IncidentConfig({ ...common, INFILTRATION_CONTROL_COOLDOWN_MONTHS: 4 }),
    });
    on.run(null, START + 1);
    expect(on.state.regions.r2.controller).toBe('a');
    const changedAt = on.state.regions.r2.last_control_change_month;
    expect(changedAt).toBe(START + 1);

    // 途中再開（fromSnapshot）でも通し実行と一致する（§11-112）
    const resumed = IncidentEngine.fromSnapshot(on.toSnapshot(false));
    on.run(null, changedAt! + 4);
    resumed.run(null, changedAt! + 4);
    expect(resumed.state).toEqual(on.state);
    expect(resumed.chronicle).toEqual(on.chronicle.filter((i) => i.month_index > changedAt!));

    const bStarts = on.chronicle.filter(
      (i) => i.kind === 'infiltration_started' && i.roles.actor === 'b' && i.region_id === 'r2' && i.month_index > changedAt!,
    );
    expect(bStarts.length).toBeGreaterThan(0);
    expect(bStarts[0].month_index).toBe(changedAt! + 4);
  });

  it('不変条件が不正な last_control_change_month を拒む', () => {
    const s1 = cooldownWorld();
    s1.regions.r2.last_control_change_month = -1;
    expect(() => validateInvariants(s1)).toThrow(InvariantViolationError);

    const s2 = cooldownWorld();
    s2.regions.r2.last_control_change_month = 1.5;
    expect(() => validateInvariants(s2)).toThrow(InvariantViolationError);
  });
});
