/**
 * 隠れ不変条件バグの回帰テストと決定的ファジング（Issue #490）。
 * acceptPatron の循環・攻囲残存・名目家従属、setPairRelation の overlord 残存、
 * distributeFaction の自己 subverted_by、validateInvariants の検査強化を固定する。
 */
import { describe, expect, it } from 'vitest';
import okehazamaWorld from '@data/integration/okehazama_world.json';
import owariWorld from '@data/owari/world_1552.json';
import { faction, person, region, START, twoSides } from '../../test-fixtures/twoSides.ts';
import {
  IncidentConfig, IncidentEngine, InvariantViolationError, canonicalStateHash, validateInvariants,
  type ConfigValues, type Intervention, type State,
} from './index.ts';
import { monthIndex } from './lineage.ts';
import { acceptPatron, askingFactions, setPairRelation } from './relations.ts';
import { resolveInfiltrations } from './repertoire.ts';
import { distributeFaction, retireFaction, transferControl } from './succession.ts';

function rng32(seed: number): () => number {
  let x = (seed >>> 0) || 1;
  return () => {
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    return (x >>> 0) / 0x100000000;
  };
}

describe('acceptPatron の不変条件回帰（#490）', () => {
  it('直接（2者）および間接（3者鎖）の宗主サイクルを作らない', () => {
    // 2者: a が c に従属している状態で、a が c の本拠 r2 を奪還しても c は a に従属しない
    const s2 = twoSides();
    s2.factions.c = { ...faction('head_c'), home_region: 'r2' };
    s2.persons.head_c = person('c');
    s2.factions.a.overlord = 'c';
    s2.relations = [
      { between: ['a', 'c'], kind: 'subordinate' },
      { between: ['a', 'b'], kind: 'war' },
      { between: ['b', 'c'], kind: 'hostile' },
    ];
    const e2 = new IncidentEngine(s2);
    e2.ctx.month_index = START;
    acceptPatron(e2.ctx, [], 'a', 'b', 'r2', 'inc-test');
    expect(e2.state.factions.c.overlord ?? null).toBeNull();
    expect(() => validateInvariants(e2.state)).not.toThrow();

    // 3者: a -> d -> c の鎖がある状態で、a が c の本拠 r2 を奪還してもサイクルを作らない
    const s3 = twoSides();
    s3.factions.c = { ...faction('head_c'), home_region: 'r2' };
    s3.persons.head_c = person('c');
    s3.factions.d = faction('head_d');
    s3.persons.head_d = person('d');
    s3.factions.a.overlord = 'd';
    s3.factions.d.overlord = 'c';
    s3.relations = [
      { between: ['a', 'd'], kind: 'subordinate' },
      { between: ['c', 'd'], kind: 'subordinate' },
      { between: ['a', 'b'], kind: 'war' },
      { between: ['b', 'c'], kind: 'hostile' },
    ];
    const e3 = new IncidentEngine(s3);
    e3.ctx.month_index = START;
    acceptPatron(e3.ctx, [], 'a', 'b', 'r2', 'inc-test');
    expect(e3.state.factions.c.overlord ?? null).toBeNull();
    expect(() => validateInvariants(e3.state)).not.toThrow();
  });

  it('transferControl で従属した際、新従属勢力が宗主を攻囲・占領中の作戦を閉じる', () => {
    for (const phase of ['besieging', 'occupying'] as const) {
      const s = twoSides({ r1: { garrison: 300 }, r2: { garrison: 300 } });
      s.factions.c = { ...faction('head_c'), home_region: 'r2' };
      s.persons.head_c = person('c');
      s.regions.r3 = region('c', ['r1'], { garrison: 300 });
      s.regions.r1.neighbors.push('r3');
      s.relations = [
        { between: ['a', 'b'], kind: 'war' },
        { between: ['a', 'c'], kind: 'war' },
        { between: ['b', 'c'], kind: 'hostile' },
      ];
      s.campaigns.c_a = {
        attacker: 'a', commander: 'head_a', origin: 'r1', target: 'r2',
        troops_active: 300, supply_carried: 100, supply_line_ok: true,
        phase: 'occupying', contested: false, objective_outcome: 'occupied', launch_month: START - 1,
      };
      s.persons.head_a.active_campaign_id = 'c_a';
      s.regions.r2.occupier = 'a';
      s.regions.r2.occupying_campaign_id = 'c_a';
      s.regions.r2.occupation_months = 1;

      s.campaigns.c_c = {
        attacker: 'c', commander: 'head_c', origin: 'r3', target: 'r1',
        troops_active: 500, supply_carried: 100, supply_line_ok: true,
        phase, contested: false, objective_outcome: phase === 'besieging' ? 'besieged' : 'occupied',
        launch_month: START - 1, ...(phase === 'besieging' ? { siege_months: 0 } : {}),
      };
      s.persons.head_c.active_campaign_id = 'c_c';
      if (phase === 'occupying') {
        s.regions.r1.occupier = 'c';
        s.regions.r1.occupying_campaign_id = 'c_c';
        s.regions.r1.occupation_months = 1;
      }

      const eng = new IncidentEngine(s);
      eng.ctx.month_index = START;
      transferControl(eng.ctx, 'c_a', 'inc-cause');
      expect(eng.state.factions.c.overlord).toBe('a');
      expect(eng.state.campaigns.c_c).toMatchObject({ phase: 'aborted', objective_outcome: 'aborted_alliance_formed' });
      expect(eng.state.regions.r1.occupier).toBeNull();
      expect(() => validateInvariants(eng.state)).not.toThrow();
    }
  });

  it('completeInfiltration で従属した際も、新従属勢力の対宗主攻囲作戦を閉じる', () => {
    const s = twoSides({ r1: { garrison: 300 }, r2: { garrison: 300 } });
    s.factions.c = { ...faction('head_c'), home_region: 'r2' };
    s.persons.head_c = person('c');
    s.persons.agent_a = { ...person('a'), role: 'retainer', stats: { ...person('a').stats, intellect: 100 } };
    s.regions.r3 = region('c', ['r1'], { garrison: 300 });
    s.regions.r1.neighbors.push('r3');
    s.relations = [
      { between: ['a', 'b'], kind: 'war' },
      { between: ['a', 'c'], kind: 'war' },
      { between: ['b', 'c'], kind: 'hostile' },
    ];
    s.campaigns.c_c = {
      attacker: 'c', commander: 'head_c', origin: 'r3', target: 'r1',
      troops_active: 500, supply_carried: 100, supply_line_ok: true,
      phase: 'besieging', contested: false, objective_outcome: 'besieged', launch_month: START - 1, siege_months: 0,
    };
    s.persons.head_c.active_campaign_id = 'c_c';
    s.infiltrations = {
      inf1: {
        actor: 'a', target_region: 'r2', target_faction: 'b', agent: 'agent_a',
        progress: 99, phase: 'active', start_month: START - 1, months_active: 1, last_incident_id: 'inc-0',
      },
    };
    const eng = new IncidentEngine(s, { config: new IncidentConfig({ SEAT_RESIST_ENABLED: 0 }) });
    eng.ctx.month_index = START;
    resolveInfiltrations(eng.ctx, []);
    expect(eng.state.factions.c.overlord).toBe('a');
    expect(eng.state.campaigns.c_c).toMatchObject({ phase: 'aborted', objective_outcome: 'aborted_alliance_formed' });
    expect(() => validateInvariants(eng.state)).not.toThrow();
  });

  it('nominal_house は従属する側にも宗主側にもならない', () => {
    const s = twoSides();
    s.factions.nom = {
      ...faction('head_nom'),
      home_region: 'r2',
      nominal_house: { host: 'a', lean_to: null, lean: 0 },
    };
    s.persons.head_nom = person('nom');
    s.factions.c = { ...faction('head_c'), home_region: 'r2' };
    s.persons.head_c = person('c');
    s.relations = [
      { between: ['a', 'b'], kind: 'war' },
      { between: ['b', 'c'], kind: 'hostile' },
    ];
    expect(askingFactions(s, 'a', 'b', 'r2')).toEqual(['c']);
    expect(askingFactions(s, 'nom', 'b', 'r2')).toEqual([]);

    const eng = new IncidentEngine(s);
    eng.ctx.month_index = START;
    acceptPatron(eng.ctx, [], 'a', 'b', 'r2', 'inc-test');
    expect(eng.state.factions.nom.overlord ?? null).toBeNull();
    expect(eng.state.factions.c.overlord).toBe('a');
    acceptPatron(eng.ctx, [], 'nom', 'b', 'r2', 'inc-test');
    expect(() => validateInvariants(eng.state)).not.toThrow();
  });
});

describe('setPairRelation・distributeFaction の不変条件回帰（#490）', () => {
  it.each(['war', 'hostile', 'alliance', null] as const)(
    'subordinate を %s に書き換えると overlord が null になり、relation の差分が先に記録される',
    (next) => {
      const s = twoSides();
      s.factions.a.overlord = 'b';
      s.relations = [{ between: ['a', 'b'], kind: 'subordinate' }];
      const eng = new IncidentEngine(s);
      eng.ctx.month_index = START;
      const diffs: Parameters<typeof setPairRelation>[1] = [];
      setPairRelation(eng.ctx, diffs, 'a', 'b', next);
      expect(eng.state.factions.a.overlord).toBeNull();
      expect(diffs[0]?.path).toBe('relations');
      expect(diffs[1]).toEqual({ path: 'factions.a.overlord', before: 'b', after: null });
      expect(() => validateInvariants(eng.state)).not.toThrow();
    },
  );

  it('nominalAuthority.refuge で既存 subordinate が war になっても overlord が解消される', () => {
    const s = twoSides();
    s.factions.nom = {
      ...faction('head_nom'),
      status: 'regency', head: null, heir_status: 'known', heirs: ['heir_nom'],
      nominal_house: { host: null, lean_to: null, lean: 0, pending_refuge: { against: 'b', incident_id: 'inc-0-0001' } },
    };
    s.persons.heir_nom = { ...person('nom'), role: 'retainer' };
    s.factions.a.nominal_superior = 'nom';
    s.factions.a.overlord = 'b';
    s.relations = [{ between: ['a', 'b'], kind: 'subordinate' }];
    const eng = new IncidentEngine(s);
    eng.stepMonth(START);
    expect(eng.state.factions.a.overlord).toBeNull();
    expect(eng.state.relations.find((r) => r.between.includes('a') && r.between.includes('b'))?.kind).toBe('war');
    expect(() => validateInvariants(eng.state)).not.toThrow();
  });

  it('set_relation 介入で subordinate を上書きしても overlord が解消される', () => {
    const s = twoSides();
    s.factions.a.overlord = 'b';
    s.relations = [{ between: ['a', 'b'], kind: 'subordinate' }];
    const eng = new IncidentEngine(s, {
      interventions: [{ month_index: START, kind: 'set_relation', between: ['a', 'b'], relation: 'hostile' }],
    });
    eng.stepMonth(START);
    expect(eng.state.factions.a.overlord).toBeNull();
    expect(() => validateInvariants(eng.state)).not.toThrow();
  });

  it('distributeFaction で吸収された家臣の自己 subverted_by がクリアされる', () => {
    const s = twoSides();
    s.factions.a.absorbers = ['b'];
    s.persons.ret_a = { ...person('a'), role: 'retainer', subverted_by: 'b' };
    const eng = new IncidentEngine(s);
    eng.ctx.month_index = START;
    const rec = eng.ctx.emit('faction_extinct', { roles: { faction: 'a' } });
    retireFaction(eng.ctx, 'a', rec, null);
    distributeFaction(eng.ctx, 'a', rec, 'b', rec.incident_id, []);
    expect(eng.state.persons.ret_a.faction).toBe('b');
    expect(eng.state.persons.ret_a.subverted_by).toBeNull();
    expect(() => validateInvariants(eng.state)).not.toThrow();
  });
});

describe('validateInvariants の検査強化（#490）', () => {
  it('不正な関係種別を拒否する', () => {
    const s = twoSides();
    s.relations = [{ between: ['a', 'b'], kind: 'vassal' }];
    expect(() => validateInvariants(s)).toThrow(InvariantViolationError);
  });

  it('overlord のサイクルを拒否する', () => {
    const s = twoSides();
    s.factions.a.overlord = 'b';
    s.factions.b.overlord = 'a';
    expect(() => validateInvariants(s)).toThrow(/overlord cycle/);
  });

  it('nominal_house の overlord 関与を拒否する', () => {
    const s = twoSides();
    s.factions.nom = { ...faction('head_nom'), nominal_house: { host: 'a', lean_to: null, lean: 0 } };
    s.persons.head_nom = person('nom');
    s.factions.nom.overlord = 'a';
    expect(() => validateInvariants(s)).toThrow(/nominal house/);
  });

  it('overlord と矛盾する関係を拒否する', () => {
    const s = twoSides();
    s.factions.a.overlord = 'b';
    s.relations = [{ between: ['a', 'b'], kind: 'war' }];
    expect(() => validateInvariants(s)).toThrow(/conflicts with relation/);
  });

  it('生存人物の自己 subverted_by を拒否する', () => {
    const s = twoSides();
    s.persons.ret_a = { ...person('a'), role: 'retainer', subverted_by: 'a' };
    expect(() => validateInvariants(s)).toThrow(/subverted_by is own faction/);
  });

  it('友好勢力の領地への攻囲を拒否する', () => {
    const s = twoSides();
    s.relations = [{ between: ['a', 'b'], kind: 'alliance' }];
    s.campaigns.c1 = {
      attacker: 'a', commander: 'head_a', origin: 'r1', target: 'r2',
      troops_active: 300, supply_carried: 100, supply_line_ok: true,
      phase: 'besieging', contested: false, objective_outcome: 'besieged', launch_month: START, siege_months: 0,
    };
    s.persons.head_a.active_campaign_id = 'c1';
    expect(() => validateInvariants(s)).toThrow(/besieges friendly region/);
  });
});

describe('決定的不変条件ファジング（#490）', () => {
  const configs: [string, Partial<ConfigValues>][] = [
    ['default', {}],
    ['switches_on', {
      AFFINITY_ENABLED: 1,
      AGING_ENABLED: 1,
      HOUSE_CONSENT_ENABLED: 1,
      RETAINER_BURDEN_ENABLED: 1,
      STRATEGIC_GOAL_ENABLED: 1,
      MEANS_COMPARISON_ENABLED: 1,
      MEANS_FAILURE_POINTS: 20,
      WAR_STALEMATE_MONTHS: 6,
      ALLIANCE_BREAK_ENABLED: 1,
      LANDLESS_LOYALTY_DECAY: 5,
    }],
  ];

  it('okehazama / owari の高振幅・ランダム介入・履歴なしスナップショット往復で不変条件と決定性を保つ', () => {
    for (const [wname, raw] of [['okehazama', okehazamaWorld], ['owari', owariWorld]] as const) {
      const base = raw as unknown as State;
      const start = base.period.start as [number, number];
      const end = base.period.end as [number, number];
      const sIdx = monthIndex(start[0], start[1]);
      const eIdx = monthIndex(end[0], end[1]);
      const mid = Math.floor((sIdx + eIdx) / 2);
      const pids = Object.keys(base.persons);
      const rids = Object.keys(base.regions);
      // 途中で断絶しない存続保証ペアとして、開始時点から領地を多く持つ主要勢力のみ関係介入に使う
      const fids = Object.keys(base.factions).filter((f) => !base.factions[f].stub && !base.factions[f].nominal_house);

      for (const [cname, overrides] of configs) {
        const cfg = new IncidentConfig(overrides);
        for (const amp of [20, 50]) {
          for (let trial = 0; trial < 3; trial++) {
            const rand = rng32((wname === 'owari' ? 10000 : 1) + amp * 97 + trial * 7919 + (cname === 'switches_on' ? 500 : 0));
            const ivs: Intervention[] = [];
            for (let k = 0; k < 5; k++) {
              const m = sIdx + Math.floor(rand() * (eIdx - sIdx + 1));
              const pick = rand();
              if (pick < 0.35) {
                ivs.push({ month_index: m, kind: 'set_stat', person_id: pids[Math.floor(rand() * pids.length)], stat: 'loyalty', value: Math.floor(rand() * 101) });
              } else if (pick < 0.65) {
                const rid = rids[Math.floor(rand() * rids.length)];
                const f = (['garrison', 'mobilizable_troops', 'supply_stock', 'devastation'] as const)[Math.floor(rand() * 4)];
                ivs.push({ month_index: m, kind: 'set_resource', target_type: 'region', target_id: rid, field: f, value: f === 'devastation' ? Math.floor(rand() * 101) : Math.floor(rand() * 400) });
              } else if (pick < 0.85) {
                ivs.push({ month_index: m, kind: 'kill_person', person_id: pids[Math.floor(rand() * pids.length)] });
              } else if (m === sIdx && fids.length >= 2) {
                const a = fids[Math.floor(rand() * fids.length)];
                const b = fids[Math.floor(rand() * fids.length)];
                if (a !== b) {
                  const kinds = ['war', 'alliance', 'truce', 'hostile', null] as const;
                  ivs.push({ month_index: m, kind: 'set_relation', between: [a, b], relation: kinds[Math.floor(rand() * kinds.length)] });
                }
              }
            }
            const eng = new IncidentEngine(base, { worldSeed: trial, amplitude: amp, interventions: ivs, config: cfg });
            let resumed: IncidentEngine | null = null;
            for (let m = sIdx; m <= eIdx; m++) {
              eng.stepMonth(m);
              if (m === mid && trial === 0) {
                resumed = IncidentEngine.fromSnapshot(eng.toSnapshot(false));
              }
            }
            if (resumed) {
              resumed.run(mid + 1, eIdx);
              expect(canonicalStateHash(resumed.state), `${wname}/${cname}/amp=${amp}`).toBe(canonicalStateHash(eng.state));
            }
          }
        }
      }
    }
  }, 30_000);
});
