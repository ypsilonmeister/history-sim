import { killPerson } from './processes.ts';
import { describe, expect, it } from 'vitest';
import world from '@data/owari/world_1552.json';
import sources from '@data/owari/sources/owari.json';
import cases from '@data/owari/naming_eval_cases.json';
import { getWorld } from '../../data/worlds.ts';
import { Namer } from '../naming/index.ts';
import { causal } from '../integration/projection.ts';
import { IncidentEngine, IncidentConfig, validateInvariants, type State, type ConfigValues } from './index.ts';
import {
  resolveNominalAuthority,
  factionPower,
  protectionGain,
  nominal,
  power,
  share,
  internalShare,
  rebellionBase,
} from './authority.ts';
import { infiltrationAuthority, resolveInfiltrations, evaluateIntents, resolveRebellions } from './repertoire.ts';

const start = 18628;
const create = (options: Partial<ConfigValues> = {}) =>
  new IncidentEngine(world as unknown as State, { config: new IncidentConfig({ NOMINAL_LEAN_LIMIT: 1, ...options }) });
const rebel = 'oda-nobuyuki';
describe('§11-39', () => {
  it.each(['death', 'defection'])('私領を当主へ戻す %s', (reason) => {
    const e = create();
    e.ctx.month_index = start;
    if (reason === 'death') killPerson(e.ctx, rebel, null, 'illness');
    else e.ctx.set([], 'persons', rebel, 'faction', 'mizuno');
    expect(e.state.regions.suemori.resource_holder).toEqual({ kind: 'head' });
  });

  it.each([0, -1])('主殺しの閾値との差 %i', (delta) => {
    const e = create();
    e.ctx.month_index = start;
    const s = e.state;
    const stats = s.persons.nobutomo.stats;
    const ratio = share(factionPower(s, 'oda'), factionPower(s, 'oda_yamato'))!;
    stats.ambition =
      stats.politics -
      ratio +
      50 -
      Math.floor(s.factions.oda_yamato.exhaustion / 4) +
      e.config.LORD_KILL_MARGIN +
      delta;
    resolveNominalAuthority(e.ctx);
    expect(e.chronicle[0]).toMatchObject({
      kind: delta ? 'nominal_restrained' : 'lord_killed',
      outcome: { margin: e.config.LORD_KILL_MARGIN + delta },
    });
  });

  it('寄寓先がなければ名分も戦争も生じない', () => {
    const e = create();
    const s = e.state;
    const relations = structuredClone(s.relations);
    for (const f of Object.values(s.factions)) f.nominal_superior = null;
    s.factions.shiba.nominal_house = {
      host: null,
      lean: 0,
      lean_to: null,
      pending_refuge: { against: 'oda_yamato', incident_id: 'death' },
    };
    resolveNominalAuthority(e.ctx);
    expect(s.factions.shiba.nominal_house.pending_refuge).toBeNull();
    expect(e.chronicle).toHaveLength(0);
    expect(Object.values(s.factions).some((f) => f.nominal_cause)).toBe(false);
    expect(s.relations).toEqual(relations);
  });

  it.each([true, false])('清洲の支配交代と家の処分、寄寓 %s', (refuge) => {
    const e = create({ INFILTRATION_BASE_PROGRESS: 100, INFILTRATION_EXPOSE_THRESHOLD: 100 });
    const s = e.state;
    e.ctx.month_index = start;
    if (refuge) resolveNominalAuthority(e.ctx);
    const treasury = s.factions.oda.treasury_supply + s.factions.oda_yamato.treasury_supply;
    const superior = s.factions.oda.nominal_superior;
    const active = { phase: 'active', start_month: start, months_active: 1 };
    s.infiltrations = {
      take: {
        ...active,
        actor: 'oda',
        agent: 'hayashi',
        target_region: 'kiyosu',
        target_faction: 'oda_yamato',
        progress: 99,
      },
    };
    if (refuge) {
      s.infiltrations.spy = {
        ...active,
        actor: 'oda_yamato',
        agent: 'sakai',
        target_region: 'nagoya',
        target_faction: 'oda',
        progress: 0,
      };
      s.campaigns.c = {
        attacker: 'oda_yamato',
        commander: 'nobutomo',
        origin: 'kiyosu',
        target: 'shobata',
        troops_active: 200,
        supply_carried: 30,
        supply_line_ok: true,
        phase: 'occupying',
        contested: false,
        objective_outcome: null,
        launch_month: start,
      };
      s.persons.nobutomo.active_campaign_id = 'c';
      Object.assign(s.regions.shobata, { occupier: 'oda_yamato', occupying_campaign_id: 'c', occupation_months: 1 });
    }
    e.ctx.month_index++;
    resolveInfiltrations(e.ctx, []);
    const change = e.chronicle.find((i) => i.kind === 'control_changed' && i.region_id === 'kiyosu')!;
    expect(change).toBeDefined();
    expect(s.regions.kiyosu.resource_holder).toEqual({ kind: 'head' });
    expect(e.chronicle.find((i) => i.kind === (refuge ? 'house_absorbed' : 'house_usurped'))?.causal_links).toEqual([
      change.incident_id,
    ]);
    if (!refuge) {
      expect(s.persons.sakai.faction).toBe('oda_yamato');
      expect(s.factions.oda_yamato.head).toBe('nobutomo');
      expect(s.factions.oda.nominal_superior).toBe(superior);
      expect(s.factions.shiba.nominal_house?.host).toBe('oda_yamato');
      return;
    }
    expect(s.infiltrations.spy.phase).toBe('aborted');
    expect(s.campaigns.c).toMatchObject({ phase: 'aborted', supply_carried: 0, troops_active: 0 });
    expect(s.persons.nobutomo.active_campaign_id).toBeNull();
    expect(s.regions.shobata.occupier).toBeNull();
    expect(s.factions.oda.treasury_supply).toBe(treasury);
    expect(s.factions.oda_yamato.treasury_supply).toBe(0);
    expect(e.chronicle.flatMap((i) => i.state_diffs)).toContainEqual({
      path: 'campaigns.c.dispersed_supply',
      before: 0,
      after: 30,
    });
  });
  it('八圏の資源と対称な隣接', () => {
    const s = create().state;
    const areas = Object.entries(s.regions).filter(([k]) => !['mino', 'mikawa'].includes(k));
    expect(areas).toHaveLength(8);
    for (const [id, r] of areas) for (const k of r.neighbors) expect(s.regions[k].neighbors).toContain(id);
    expect(areas.reduce((n, [, r]) => n + r.population, 0)).toBe(72000);
    expect(areas.reduce((n, [, r]) => n + r.kokudaka, 0)).toBe(24000);
    expect(Object.values(s.persons).some((p) => p.died_month != null)).toBe(false);
    expect(Object.values(s.factions).flatMap((f) => f.stub?.schedule ?? [])).toEqual([]);
  });
  it('名義の循環・領地・他家の帰属を拒否', () => {
    const s = create().state;
    s.factions.oda_yamato.nominal_superior = 'oda';
    expect(() => validateInvariants(s)).toThrow(/chain/);
    s.factions.oda_yamato.nominal_superior = 'shiba';
    s.regions.kiyosu.controller = 'shiba';
    expect(() => validateInvariants(s)).toThrow(/domain/);
    s.regions.kiyosu.controller = 'oda_yamato';
    s.regions.kiyosu.resource_holder = { kind: 'person', person: rebel };
    expect(() => validateInvariants(s)).toThrow(/holder/);
  });
  it('掌握と兵力の単調性、未成年、無兵', () => {
    const p = create().state.persons[rebel];
    expect(power(100, p)).toBeGreaterThan(power(99, p));
    expect(power(100, { ...p, minor: true })).toBe(50);
    expect(power(100, p)).toBeGreaterThan(50);
    expect(share(0, 0)).toBeNull();
  });
  it('私領の兵と独立した基盤が寄寓と浸透に及ぼす影響', () => {
    const e = create();
    const s = e.state;
    expect(protectionGain(s, 'oda', 100)).toBeLessThan(100);
    e.stepMonth(start);
    const score = (target: string) => infiltrationAuthority(s, e.config, start, 'oda', target);
    expect(score('oda_yamato')).toBeGreaterThan(e.config.NOMINAL_CAUSE_BONUS);
    expect(score('oda_ise')).toBe(0);
    for (const r of Object.values(s.regions)) if (r.controller === 'oda') r.resource_holder = { kind: 'head' };
    expect(protectionGain(s, 'oda', 100)).toBe(100);
    expect(score('oda_ise')).toBeGreaterThan(0);
  });
  it('名分は向きと期限を持ち、寄寓先は同じ木に罰を受けない', () => {
    const e = create(),
      s = e.state;
    const score = (a: string, b: string, m = start) => nominal(s, e.config, m, a, b);
    expect(score('oda', 'oda_yamato').score).toBe(-100);
    expect(score('oda_yamato', 'oda').kind).toBe('house_absorbed');
    expect(score('oda', 'mizuno').score).toBe(0);
    e.stepMonth(start);
    expect(e.ctx.pending_deaths).toEqual([]);
    expect(s.factions.shiba.head).toBe('yoshikane');
    expect(s.factions.oda.nominal_superior).toBe('shiba');
    expect(s.factions.oda_yamato.nominal_superior).toBeNull();
    expect(score('oda', 'oda_yamato', start + 23).score).toBe(20);
    expect(score('oda', 'oda_yamato', start + 24)).toEqual({ score: 0 });
    expect(score('oda', 'oda_ise').score).toBe(0);
    expect(score('oda_ise', 'oda').kind).toBe('house_usurped');
    expect(e.chronicle.filter((i) => i.kind === 'succession')).toHaveLength(1);
    expect(e.rngCounters).toEqual({});
  });
  it.each(['known', 'partial', 'unknown'])('後継者不在 %s', (status) => {
    const e = create(),
      f = e.state.factions.shiba;
    f.heirs = [];
    f.heir_status = status;
    e.stepMonth(start);
    const kill = e.chronicle.find((i) => i.kind === 'lord_killed')!;
    expect(f.head).toBeNull();
    expect(e.ctx.pending_deaths).toEqual([]);
    if (status === 'known') {
      expect(f.exists).toBe(false);
      expect(e.state.factions.oda.nominal_superior).toBe('oda_yamato');
      expect(e.state.factions.oda_yamato.nominal_superior).toBeNull();
    } else {
      expect(f.nominal_house?.pending_refuge?.incident_id).toBe(kill.incident_id);
      expect(e.state.factions.oda.nominal_superior).toBe('shiba');
    }
    const next = IncidentEngine.fromSnapshot(e.toSnapshot());
    next.stepMonth(start + 1);
    expect(next.chronicle.filter((i) => i.kind === 'lord_killed')).toHaveLength(1);
    expect(next.chronicle.some((i) => i.kind === 'nominal_refuge')).toBe(false);
    if (status !== 'known') {
      next.state.factions.shiba.heirs = ['yoshikane'];
      next.run(null, start + 3);
      expect(next.chronicle.filter((i) => i.kind === 'nominal_refuge').map((i) => i.causal_links)).toEqual([
        [kill.incident_id],
      ]);
      expect(next.state.factions.oda.nominal_cause?.expires_month).toBe(start + 26);
    }
  });
  it('主殺しを抑止する政治力', () => {
    const e = create();
    e.state.persons.nobutomo.stats.politics = 100;
    e.stepMonth(start);
    expect(e.chronicle.some((i) => i.kind === 'nominal_restrained')).toBe(true);
    expect(e.state.factions.shiba.head).toBe('yoshimune');
  });
  it.each([true, false])('寄寓から清洲の吸収、浸透 %s', (infiltration) => {
    const e = create({
      NOMINAL_DEFIANCE_PENALTY: 1000,
      NOMINAL_CAUSE_BONUS: 500,
      INFILTRATION_THRESHOLD: infiltration ? 120 : 1000,
      INVASION_THRESHOLD: infiltration ? 1000 : 120,
      INFILTRATION_BASE_PROGRESS: 100,
    });
    e.state.regions.kiyosu.garrison = 10;
    e.state.regions.kiyosu.population = 500;
    e.state.regions.iwakura.mobilizable_troops = 0;
    e.state.regions.kiyosu.mobilizable_troops = 0;
    e.run(null, start + 10);
    const change = e.chronicle.find((i) => i.kind === 'control_changed' && i.region_id === 'kiyosu');
    expect(change).toBeDefined();
    expect(causal(e.chronicle, change)).toBe(true);
    expect(e.state.factions.oda_yamato.exists).toBe(false);
    expect(e.state.persons.sakai.faction).toBe('oda');
    expect(e.state.persons.nobutomo.faction).toBeNull();
    expect(e.state.lineage?.memberships?.some((m) => m.person === 'nobutomo')).toBe(true);
    const launch = e.chronicle.find(
      (i) => i.kind === (infiltration ? 'infiltration_started' : 'invasion_launched') && i.region_id === 'kiyosu',
    )!;
    expect(causal(e.chronicle, { ...change!, month_index: start + 12 })).toBe(true);
    expect(causal(e.chronicle, { ...change!, month_index: start + 13 })).toBe(false);
    launch.causal_links = [e.chronicle.find((i) => i.kind === 'lord_killed')!.incident_id];
    expect(causal(e.chronicle, change)).toBe(false);
  });
  it.each([
    [30, 50],
    [25, 30],
    [24, 30],
    [0, 0],
  ])('基盤の下限 %i 上限 %i', (lo, hi) => {
    const e = create({ REBELLION_BASE_PERCENT: 25 }),
      s = e.state;
    const p = s.persons[rebel];
    p.stats = { ...p.stats, leadership: 70, politics: 75, intellect: 54, loyalty: 35 };
    for (const [k, n] of Object.entries({ nagoya: hi ? 100 - hi : 0, suemori: lo, shobata: hi - lo })) {
      s.regions[k].garrison = n;
      s.regions[k].mobilizable_troops = 0;
    }
    delete s.regions.shobata.resource_holder;
    expect(internalShare(s, 'oda', rebel)).toEqual(hi ? [lo, hi] : null);
    expect(rebellionBase(s, e.config, 'oda', rebel)).toBe(lo >= 25 ? lo : null);
    const attempt = (m: number) => {
      e.ctx.month_index = m;
      const intent = evaluateIntents(s, e.config, e.ctx.rng, 0, m).find((i) => i.kind === 'rebellion');
      if (intent) resolveRebellions(e.ctx, [intent]);
      return e.chronicle.at(-1);
    };
    const first = attempt(start);
    if (lo < 25) expect(first).toBeUndefined();
    else {
      expect(first?.kind).toBe('rebellion_reconciled');
      expect(first?.outcome.margin).toBe(-10 + Math.floor(lo / 2));
      expect(p.pardoned_month).toBe(start);
      p.stats.loyalty = 35;
      s.factions.oda.exhaustion = 0;
      attempt(start + 1);
      expect(e.chronicle.some((i) => i.kind === 'rebellion_failed')).toBe(true);
    }
  });
  it.each(cases.cases)('命名 $id', (c) => {
    const def = getWorld('owari_1552')!;
    const result = new Namer(def.registry).evaluate(c.incidents, c.world_ref);
    for (const expected of c.expected) expect(result.matches).toContainEqual(expect.objectContaining(expected));
  });
  it('生年と没年、出典の語彙', () => {
    for (const r of [...sources.sources, ...Object.values(sources.life_history)]) {
      expect(['compiled', 'official_secondary', 'model', 'unverified']).toContain(r.evidence_type);
      expect(['source', 'inference', 'model']).toContain(r.basis);
      if (r.verdict === 'held') expect(r.confidence).toBeNull();
    }
    const s = create().state;
    for (const [pid, p] of Object.entries(s.persons))
      if (p.birth_month != null)
        expect(sources.life_history).toHaveProperty(
          pid,
          expect.objectContaining({ birth_month: p.birth_month, evidence_type: 'official_secondary' }),
        );
    expect(Object.keys(sources.castles).sort()).toEqual(
      Object.keys(s.regions)
        .filter((k) => !['mino', 'mikawa'].includes(k))
        .sort(),
    );
  });
  it.each([false, true])('出生待ちを保存し、出生または断絶後に保留を消す %s', (cancel) => {
    const e = create(),
      s = e.state;
    s.factions.shiba.heirs = [];
    s.factions.shiba.heir_status = 'known';
    s.lineage!.unions!.push({ a: 'yoshimune', b: 'mother' });
    s.births!.child = {
      ...s.births!['oda-nobutada'],
      father: 'yoshimune',
      house: 'shiba-house',
      heir_to: 'shiba',
      window: [start + 2, start + 2],
    };
    e.run(null, start + 1);
    expect(s.factions.shiba.status).toBe('regency');
    const id = s.factions.shiba.nominal_house?.pending_refuge?.incident_id;
    expect(id).toBeDefined();
    const resumed = IncidentEngine.fromSnapshot(e.toSnapshot());
    if (cancel) resumed.state.lineage!.unions!.pop();
    resumed.run(null, start + 3);
    const f = resumed.state.factions.shiba;
    expect(f.nominal_house?.pending_refuge).toBeFalsy();
    expect(f.exists).toBe(!cancel);
    expect(f.head).toBe(cancel ? null : 'child');
    expect(resumed.chronicle.filter((i) => i.kind === 'nominal_refuge').map((i) => i.causal_links)).toEqual(
      cancel ? [] : [[id]],
    );
  });
});

describe('基盤と謀反の境界', () => {
  it.each([
    [-11, 'rebellion_failed'],
    [-10, 'rebellion_reconciled'],
    [9, 'rebellion_reconciled'],
    [10, 'rebellion_succeeded'],
  ] as const)('下限で加点した差 %i', (margin, kind) => {
    const e = create();
    const s = e.state;
    const p = s.persons[rebel];
    Object.assign(p.stats, { leadership: 70, politics: 75, intellect: (margin + 22) * 2, loyalty: 35 });
    for (const [id, garrison] of Object.entries({ nagoya: 50, suemori: 30, shobata: 20 })) {
      Object.assign(s.regions[id], { garrison, mobilizable_troops: 0 });
    }
    delete s.regions.shobata.resource_holder;
    e.ctx.month_index = start;
    const intents = evaluateIntents(s, e.config, e.ctx.rng, 0, start).filter((i) => i.kind === 'rebellion');
    expect(intents[0].base_lower).toBe(30);
    resolveRebellions(e.ctx, intents);
    expect(e.chronicle[0]).toMatchObject({ kind, outcome: { margin }, region_id: 'suemori' });
    if (margin === 10) {
      expect(s.factions.oda.head).toBe(rebel);
      expect(s.regions.suemori.resource_holder).toEqual({ kind: 'head' });
    }
    validateInvariants(s);
  });

  it('冷遇だけなら許しの履歴に触れず、再度和解できる', () => {
    const e = create();
    const s = e.state;
    const p = s.persons[rebel];
    for (const r of Object.values(s.regions)) delete r.resource_holder;
    s.factions.oda.favored_heir = 'hayashi';
    for (const m of [start, start + 1]) {
      e.ctx.month_index = m;
      Object.assign(p.stats, { leadership: 70, intellect: 70, loyalty: 35 });
      const intents = evaluateIntents(s, e.config, e.ctx.rng, 0, m).filter((i) => i.kind === 'rebellion');
      expect(intents[0]).not.toHaveProperty('base_lower');
      resolveRebellions(e.ctx, intents);
      expect(e.chronicle.at(-1)?.kind).toBe('rebellion_reconciled');
      expect(p).not.toHaveProperty('pardoned_month');
    }
  });

  it('期限月に完了した浸透は開始時の名分を吸収に使えない', () => {
    const e = create({
      NOMINAL_CAUSE_MONTHS: 2,
      NOMINAL_CAUSE_BONUS: 500,
      INFILTRATION_BASE_PROGRESS: 100,
      INVASION_THRESHOLD: 1000,
    });
    e.run(null, start + 2);
    const change = e.chronicle.find((i) => i.kind === 'control_changed' && i.region_id === 'kiyosu');
    expect(change?.month_index).toBe(start + 2);
    expect(causal(e.chronicle, change)).toBe(true);
    expect(e.state.factions.oda_yamato.exists).toBe(true);
    expect(e.chronicle.some((i) => i.kind.startsWith('house_'))).toBe(false);
  });
});
