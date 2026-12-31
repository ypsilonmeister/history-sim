/**
 * 無領勢力の家臣の離散と勢力の離散（Issue #160、§11-79）。人工世界のみ。
 */
import { describe, expect, it } from 'vitest';
import { faction, person, region, START, twoSides } from '../../test-fixtures/twoSides.ts';
import { advanceLoyalty } from './loyalty.ts';
import {
  IncidentConfig, IncidentEngine, IncidentValueError, InvariantViolationError, validateInvariants,
  type ConfigValues, type DefectionIntent, type Intervention, type Snapshot, type State,
} from './index.ts';
import { advanceLandless, evaluateIntents, resolveDefections } from './repertoire.ts';
import { distributeFaction, retireFaction } from './succession.ts';

const DECAY: Partial<ConfigValues> = { LANDLESS_LOYALTY_DECAY: 2 };
const DISPERSE: Partial<ConfigValues> = { LANDLESS_DISPERSAL_MONTHS: 3 };
const BOTH: Partial<ConfigValues> = { ...DECAY, ...DISPERSE };

const retainer = (fid: string) => ({ ...person(fid), role: 'retainer' });

/** a(r1) と b(r2) が隣接し、総兵力で最大の c(r3) は離れている世界。b が失う側。 */
function world(): State {
  const s = twoSides();
  s.period = { start: [1, 1], end: [9, 12] };
  s.relations = [];
  s.factions.c = faction('head_c');
  s.persons.head_c = person('c');
  s.regions.r3 = region('c', [], { garrison: 9000 });
  Object.assign(s.persons, {
    vassal: retainer('b'), son: retainer('b'), chosen: retainer('b'),
    child: { ...retainer('b'), minor: true, birth_month: START - 24 },
  });
  s.factions.b.heirs = ['chosen'];
  s.lineage = { parentage: { son: { father: 'head_b' } } } as State['lineage'];
  return s;
}

const create = (overrides: Partial<ConfigValues>, state = world(), amplitude = 0) =>
  new IncidentEngine(state, { config: new IncidentConfig(overrides), amplitude });

/** 当月の出来事として rid の支配を to へ移し、記録を更新する。 */
function move(engine: IncidentEngine, month: number, rid: string, to: string | null): void {
  engine.ctx.month_index = month;
  const record = engine.ctx.emit('control_changed', { regionId: rid });
  engine.ctx.set(record.state_diffs, 'regions', rid, 'controller', to);
  advanceLandless(engine.ctx);
}

function tick(engine: IncidentEngine, month: number): void {
  engine.ctx.month_index = month;
  advanceLandless(engine.ctx);
}

const b = (engine: IncidentEngine) => engine.state.factions.b;

describe('設定', () => {
  it('既定は忠誠減衰が無効・離散が 12 か月で、負や整数でない値を拒む', () => {
    const cfg = new IncidentConfig();
    expect([cfg.LANDLESS_LOYALTY_DECAY, cfg.LANDLESS_DISPERSAL_MONTHS]).toEqual([0, 12]);
    for (const key of ['LANDLESS_LOYALTY_DECAY', 'LANDLESS_DISPERSAL_MONTHS'] as const) {
      for (const value of [-1, 0.5]) expect(() => new IncidentConfig({ [key]: value })).toThrow(IncidentValueError);
    }
  });

  it('両方無効なら記録を作らず、保存にあった欄も消す', () => {
    const off = create({ LANDLESS_DISPERSAL_MONTHS: 0 });
    move(off, START, 'r2', 'a');
    expect(b(off)).not.toHaveProperty('landless');
    const on = create(BOTH);
    move(on, START, 'r2', 'a');
    const snapshot = on.toSnapshot();
    snapshot.config = { ...new IncidentConfig({ LANDLESS_DISPERSAL_MONTHS: 0 }) };
    expect(IncidentEngine.fromSnapshot(snapshot).state.factions.b).not.toHaveProperty('landless');
  });
});

describe('記録と計時', () => {
  it('失領の月に地域と出来事を記録し、取り戻すと消える', () => {
    const engine = create(BOTH);
    move(engine, START, 'r2', 'a');
    expect(b(engine).landless).toEqual({
      region: 'r2', incident_id: engine.chronicle[0].incident_id, since_month: START,
    });
    move(engine, START + 1, 'r2', 'b');
    expect(b(engine).landless).toBeNull();
  });

  it('初期から無領の勢力、仮勢力、名義の家には欄を作らない', () => {
    const s = world();
    s.regions.r2.controller = 'a';
    const initial = create(BOTH, s);
    tick(initial, START);
    expect(b(initial)).not.toHaveProperty('landless');
    for (const extra of [
      { stub: { replace_with: 'test', schedule: [] } }, { nominal_house: { host: null, lean_to: null, lean: 0 } },
    ]) {
      const t = world();
      Object.assign(t.factions.b, extra);
      // 名義の家は領地を持てないので、失領の差分だけを当月の年代記に置く
      t.regions.r2.controller = 'a';
      const engine = create(BOTH, t);
      engine.ctx.month_index = START;
      engine.ctx.emit('control_changed').state_diffs.push({ path: 'regions.r2.controller', before: 'b', after: 'a' });
      advanceLandless(engine.ctx);
      expect(b(engine)).not.toHaveProperty('landless');
    }
  });

  it('宗主を得ると経過を捨て、宗主を失った月から数え直す', () => {
    const engine = create(DISPERSE);
    move(engine, START, 'r2', 'a');
    b(engine).overlord = 'a';
    tick(engine, START + 2);
    expect(b(engine).landless!.since_month).toBeNull();
    b(engine).overlord = null;
    tick(engine, START + 4);
    expect(b(engine).exists).toBe(true);
    expect(b(engine).landless!.since_month).toBe(START + 4);
    tick(engine, START + 7);
    expect(b(engine).exists).toBe(false);
  });

  it.each([
    ['存続しない', (s: State) => { s.factions.b.exists = false; s.factions.b.head = null; }],
    ['地域がない', (s: State) => { s.factions.b.landless!.region = 'zz'; }],
    ['出来事がない', (s: State) => { s.factions.b.landless!.incident_id = ''; }],
    ['月が整数でない', (s: State) => { s.factions.b.landless!.since_month = 1.5; }],
  ])('不変条件: %s記録を拒む', (_, broken) => {
    const s = world();
    s.factions.b.landless = { region: 'r2', incident_id: 'x', since_month: null };
    expect(() => validateInvariants(structuredClone(s))).not.toThrow();
    broken(s);
    expect(() => validateInvariants(s)).toThrow(InvariantViolationError);
  });

  /**
   * b は r3 を占領中に本拠 r2 を失い、後で c との同盟で占領を打ち切る。失領の月と崩壊の月が違う。
   */
  function besieging(): { state: State; interventions: Intervention[] } {
    const state = world();
    state.regions.r2.neighbors = ['r1', 'r3'];
    state.regions.r3 = region('c', ['r2'], { occupier: 'b', occupying_campaign_id: 'cb', occupation_months: 1, garrison: 0 });
    state.regions.r2.occupier = 'a';
    state.regions.r2.occupying_campaign_id = 'ca';
    state.regions.r2.occupation_months = 3;
    const campaign = (attacker: string, commander: string, origin: string, target: string) => ({
      attacker, commander, origin, target, troops_active: 500, supply_carried: 500, supply_line_ok: true,
      phase: 'occupying', contested: false, objective_outcome: null, launch_month: START - 1, last_incident_id: null,
    });
    state.campaigns = { ca: campaign('a', 'head_a', 'r1', 'r2'), cb: campaign('b', 'vassal', 'r2', 'r3') };
    state.persons.head_a.active_campaign_id = 'ca';
    state.persons.vassal.active_campaign_id = 'cb';
    return { state, interventions: [{ month_index: START + 2, kind: 'set_relation', between: ['b', 'c'], relation: 'alliance' }] };
  }

  it('作戦が残る間は数えず、途中の保存から再開しても通しと一致する', () => {
    const { state, interventions } = besieging();
    const config = () => new IncidentConfig({ ...DECAY, CONSOLIDATION_MONTHS: 4 });
    const start = () => new IncidentEngine(state, { config: config(), interventions });
    const full = start();
    full.run(START, START);
    expect(full.state.regions.r2.controller).toBe('a');
    expect(b(full).landless).toMatchObject({ region: 'r2', since_month: null });
    const saved = JSON.stringify(full.toSnapshot(false));
    full.run(START + 1, START + 4);
    expect(b(full).landless!.since_month).toBe(START + 2);
    const resumed = IncidentEngine.fromSnapshot(JSON.parse(saved) as Snapshot);
    resumed.run(START + 1, START + 4);
    expect(resumed.state).toEqual(full.state);
  });
});

describe('家臣の離散', () => {
  const loyalty = (engine: IncidentEngine, pid: string) => engine.state.persons[pid].stats.loyalty;

  it('漂流中は家臣の忠誠が下がり、近親は相殺し、摂政の間は下がらない', () => {
    const engine = create(DECAY);
    move(engine, START, 'r2', 'a');
    engine.ctx.month_index = START + 1;
    advanceLoyalty(engine.ctx);
    expect([loyalty(engine, 'vassal'), loyalty(engine, 'son')]).toEqual([78, 79]);
    b(engine).head = null;
    advanceLoyalty(engine.ctx);
    expect(loyalty(engine, 'vassal')).toBe(78);
  });

  function defect(overrides: Partial<ConfigValues>, state = world()) {
    state.persons.vassal.stats.loyalty = 30;
    state.persons.vassal.stats.ambition = 0;
    const engine = create(overrides, state, 20);
    move(engine, START, 'r2', 'a');
    const intent = evaluateIntents(engine.state, engine.config, engine.ctx.rng, 0, START + 1)
      .find((i): i is DefectionIntent => i.kind === 'defection' && i.person_id === 'vassal')!;
    engine.ctx.month_index = START + 1;
    resolveDefections(engine.ctx, [intent]);
    return { engine, intent, record: engine.chronicle.at(-1)! };
  }

  it('旧領の支配者へ、判定も乱数もなしで必ず移る', () => {
    const { engine, record } = defect(DECAY);
    expect(record.kind).toBe('defection_succeeded');
    expect(record.outcome).toEqual({ mode: 'switch_faction', reason: 'landless' });
    expect(record.rng_traces).toEqual([]);
    expect(engine.rngCounters).toEqual({});
    expect(engine.state.persons.vassal).toMatchObject({ faction: 'a' });
    expect(loyalty(engine, 'vassal')).toBe(70);
  });

  it.each([
    ['仮勢力', { stub: { replace_with: 'test', schedule: [] } }],
    ['活動中でない勢力', { status: 'regency' }],
  ])('旧領の支配者が%sなら次の規則へ進む', (_, extra) => {
    const state = world();
    Object.assign(state.factions.a, extra);
    expect(defect(DECAY, state).intent.target_faction_id).toBe('c');
  });

  it('無効なら従来どおり判定する', () => {
    const { intent, record, engine } = defect(DISPERSE);
    expect(intent.target_faction_id).toBe('c');
    expect(record.outcome).toHaveProperty('margin');
    expect(record.rng_traces).toHaveLength(1);
    expect(Object.keys(engine.rngCounters)).not.toEqual([]);
  });
});

describe('勢力の離散', () => {
  function disperse(state = world(), to: string | null = 'a') {
    state.persons.vassal.subverted_by = 'c';
    const engine = create(DISPERSE, state);
    move(engine, START, 'r2', to);
    tick(engine, START + 2);
    expect(b(engine).exists).toBe(true);
    tick(engine, START + 3);
    return { engine, record: engine.chronicle.find((i) => i.kind === 'faction_dispersed')! };
  }

  it('指定月に終わり、家臣は旧領の支配者へ、家の人は無所属になる', () => {
    const { engine, record } = disperse();
    const { persons, factions } = engine.state;
    expect(factions.b).toMatchObject({ exists: false, status: 'extinct', landless: null });
    expect(persons.vassal).toMatchObject({ faction: 'a', subverted_by: null });
    expect(persons.vassal.stats.loyalty).toBe(70);
    for (const pid of ['head_b', 'son', 'chosen', 'child']) {
      expect(persons[pid]).toMatchObject({ faction: null, alive: true });
    }
    expect(record.roles).toEqual({ faction: 'b', head: 'head_b' });
    expect(record.causal_links).toEqual([engine.chronicle[0].incident_id]);
    expect(record.outcome).toMatchObject({
      disposition: 'fragmented', months: 3, last_region: 'r2', destination: 'a',
      retainers: ['vassal'], released: ['child', 'chosen', 'head_b', 'son'],
    });
    expect(engine.rngCounters).toEqual({});
  });

  it('旧領が無主なら家臣も無所属になる', () => {
    const { engine, record } = disperse(world(), null);
    expect(record.outcome.destination).toBeNull();
    expect(engine.state.persons.vassal.faction).toBeNull();
  });

  it('摂政の間でも離散でき、後継候補と未成年は家に残る', () => {
    const state = world();
    Object.assign(state.factions.b, { head: null, status: 'regency', heir_status: 'regency' });
    delete (state.persons as Partial<State['persons']>).head_b;
    state.lineage = undefined;
    const { record } = disperse(state);
    expect(record.roles.head).toBeNull();
    expect(record.outcome.released).toEqual(['child', 'chosen']);
    expect(record.outcome.retainers).toEqual(['son', 'vassal']);
  });

  it('ふつうの断絶と吸収でも記録が消える', () => {
    for (const absorbedBy of [null, 'a']) {
      const engine = create(DISPERSE);
      move(engine, START, 'r2', 'a');
      const record = engine.ctx.emit('faction_extinct', { roles: { faction: 'b' } });
      retireFaction(engine.ctx, 'b', record, null);
      distributeFaction(engine.ctx, 'b', record, absorbedBy, record.incident_id, []);
      expect(b(engine).landless).toBeNull();
    }
  });
});

describe('層Cの孤立局地だけが残った勢力の離散（Issue #421）', () => {
  /** b が開いた r2 に加えて、閉鎖空白 r_vac にしか隣接しない孤立局地 r_iso を持つ世界。 */
  function isolatedWorld(): State {
    const s = world();
    s.regions.r_vac = { ...region('a', ['r_iso']), controller: null, garrison: 0, mobilizable_troops: 0, provisional: true };
    s.regions.r_iso = region('b', ['r_vac'], { garrison: 80, mobilizable_troops: 40 });
    return s;
  }

  it('層C有効時、開いた領地を失い孤立局地だけが残ると計時して離散し、孤立局地も無主に戻る', () => {
    const engine = create({ ...DISPERSE, PROVISIONAL_VACANCY_CLOSED: 1 }, isolatedWorld());
    move(engine, START, 'r2', 'a');
    expect(b(engine).landless).toEqual({
      region: 'r2', incident_id: engine.chronicle[0].incident_id, since_month: START,
    });
    expect(() => validateInvariants(engine.state)).not.toThrow();

    tick(engine, START + 2);
    expect(b(engine).exists).toBe(true);
    tick(engine, START + 3);
    expect(b(engine)).toMatchObject({ exists: false, status: 'extinct', landless: null });
    expect(engine.state.regions.r_iso).toMatchObject({ controller: null, garrison: 0, mobilizable_troops: 0 });
    expect(engine.state.persons.vassal.faction).toBe('a');
    expect(() => validateInvariants(engine.state)).not.toThrow();
  });

  it('初期から孤立局地しか持たない勢力は離散させない', () => {
    const s = isolatedWorld();
    s.regions.r2.controller = 'a';
    const engine = create({ ...DISPERSE, PROVISIONAL_VACANCY_CLOSED: 1 }, s);
    for (let m = START; m <= START + 6; m++) tick(engine, m);
    expect(b(engine).exists).toBe(true);
    expect(b(engine).landless).toBeUndefined();
    expect(engine.state.regions.r_iso.controller).toBe('b');
  });

  it('計時中に隣接の閉鎖空白が開けば孤立が解け、記録を消して存続する', () => {
    const engine = create({ ...DISPERSE, PROVISIONAL_VACANCY_CLOSED: 1 }, isolatedWorld());
    move(engine, START, 'r2', 'a');
    expect(b(engine).landless?.since_month).toBe(START);
    move(engine, START + 1, 'r_vac', 'c');
    expect(b(engine).landless).toBeNull();
    tick(engine, START + 4);
    expect(b(engine).exists).toBe(true);
  });

  it('層C無効時は孤立局地を残していても離散対象にしない', () => {
    const engine = create({ ...DISPERSE, PROVISIONAL_VACANCY_CLOSED: 0 }, isolatedWorld());
    move(engine, START, 'r2', 'a');
    expect(b(engine).landless).toBeUndefined();
    tick(engine, START + 4);
    expect(b(engine).exists).toBe(true);
  });
});
