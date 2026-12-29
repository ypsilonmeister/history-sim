import { evaluateDecisions } from './processes.ts';
import { killPerson } from './succession.ts';
import type { InvasionEvaluation } from './probes.ts';
import { describe, expect, it } from 'vitest';
import world from '@data/owari/world_1552.json';
import sources from '@data/owari/sources/owari.json';
import cases from '@data/owari/naming_eval_cases.json';
import { getWorld } from '../../data/worlds.ts';
import { Namer } from '../naming/index.ts';
import { causal } from '../integration/projection.ts';
import { anonymizedWorld, restoreIds, restoreMonths, stripDisplay, timeShiftedWorld } from '../integration/transforms.ts';
import {
  IncidentEngine, IncidentConfig, IncidentValueError, InvariantViolationError, PurposeRNG,
  canonicalStateHash, validateInvariants, type State, type ConfigValues,
} from './index.ts';
import {
  factionPower, protectionGain, nominal, power, share, internalShare, rebellionBase, houseAuthority, houseAuthorityDetail,
} from './authority.ts';
import { resolveNominalAuthority } from './nominalAuthority.ts';
import { infiltrationAuthority, resolveInfiltrations, evaluateIntents, resolveRebellions } from './repertoire.ts';

const start = 18628;
const create = (options: Partial<ConfigValues> = {}) =>
  new IncidentEngine(world as unknown as State, { config: new IncidentConfig({ NOMINAL_LEAN_LIMIT: 1, ...options }) });
const rebel = 'oda-nobuyuki';
/** 斯波の一覧と血縁から、当主の子の義銀を外す。返す関数で戻す。 */
const withoutYoshikane = (state: State) => {
  const lin = state.lineage!;
  const memberships = lin.memberships!;
  const parent = lin.parentage!.yoshikane;
  lin.memberships = memberships.filter((m) => m.person !== 'yoshikane');
  delete lin.parentage!.yoshikane;
  state.factions.shiba.heirs = [];
  return (to: State) => {
    to.lineage!.memberships!.push(...memberships.filter((m) => m.person === 'yoshikane'));
    if (parent) to.lineage!.parentage!.yoshikane = parent;
    to.factions.shiba.heirs = ['yoshikane'];
  };
};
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
    const restore = withoutYoshikane(e.state);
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
      restore(next.state);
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
    withoutYoshikane(s);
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

function consentFixture(): State {
  const mkStats = (ambition: number, leadership: number, politics: number, valor = 60, intellect = 60, loyalty = 80) =>
    ({ ambition, leadership, valor, intellect, politics, loyalty });
  return {
    period: { start: [1560, 5], end: [1561, 5] },
    factions: {
      alpha: {
        exists: true, status: 'active', head: 'a-head', heir_status: 'known', heirs: ['a-v1'],
        treasury_supply: 500, maintainable_troops: 2000, exhaustion: 0,
      },
      beta: {
        exists: true, status: 'active', head: 'b-head', heir_status: 'known', heirs: [],
        treasury_supply: 500, maintainable_troops: 2000, exhaustion: 0,
      },
    },
    persons: {
      'a-head': { alive: true, faction: 'alpha', role: 'head', active_campaign_id: null, stats: mkStats(90, 80, 60) },
      'a-v1': { alive: true, faction: 'alpha', role: 'lord', active_campaign_id: null, stats: mkStats(50, 80, 80) },
      'a-v2': { alive: true, faction: 'alpha', role: 'lord', active_campaign_id: null, stats: mkStats(50, 40, 40) },
      'a-v3': { alive: true, faction: 'alpha', role: 'lord', active_campaign_id: null, stats: mkStats(50, 60, 60) },
      'b-head': { alive: true, faction: 'beta', role: 'head', active_campaign_id: null, stats: mkStats(50, 50, 50) },
    },
    regions: {
      r1: {
        controller: 'alpha', occupier: null, occupying_campaign_id: null, occupation_months: 0,
        neighbors: ['r2'], terrain: 'plain', population: 10000, kokudaka: 3000, devastation: 0,
        garrison: 400, mobilizable_troops: 600, supply_stock: 300,
      },
      r2: {
        controller: 'beta', occupier: null, occupying_campaign_id: null, occupation_months: 0,
        neighbors: ['r1'], terrain: 'plain', population: 10000, kokudaka: 3000, devastation: 0,
        garrison: 200, mobilizable_troops: 200, supply_stock: 300,
      },
    },
    relations: [{ between: ['alpha', 'beta'], kind: 'war' }],
    campaigns: {},
  };
}

describe('§11-41 家中の実権と同意の項（Issue #63）', () => {
  const m0 = 1560 * 12 + 5;

  it('U1: 帰属の記録が無い家は [0, 100] となり、同意の項は 0', () => {
    const s = consentFixture();
    const cfg = new IncidentConfig({ HOUSE_CONSENT_ENABLED: 1, ATTESTED_BASE_PERCENT: 15 });
    expect(houseAuthority(s, cfg, 'alpha')).toEqual({ lower: 0, upper: 100 });
    const evals: InvasionEvaluation[] = [];
    const [, trace] = evaluateDecisions(s, cfg, new PurposeRNG(0), 0, m0, undefined, (ev) => evals.push(ev));
    expect(evals.length).toBeGreaterThan(0);
    expect(evals.every((e) => e.terms.consent === 0)).toBe(true);
    const alphaEntry = trace.find((t) => t.faction === 'alpha')!;
    expect(alphaEntry.authority).toEqual({ lower: 0, upper: 100 });
    // strength=150 単独で閾値120を超えるので下端でも採否は変わらない
    expect(alphaEntry.authority_undetermined).toBeUndefined();

    // 守備を上げて strength=90 にすると、上端168>=120・下端90<120 で authority_undetermined が立つ
    const sUndet = consentFixture();
    sUndet.regions.r2.garrison = 400;
    const [, traceUndet] = evaluateDecisions(sUndet, cfg, new PurposeRNG(0), 0, m0);
    const alphaUndet = traceUndet.find((t) => t.faction === 'alpha')!;
    expect(alphaUndet.authority).toEqual({ lower: 0, upper: 100 });
    expect(alphaUndet.authority_undetermined).toBe(true);

    // 無効時は判断ログに authority / authority_undetermined を出さない
    const [, traceOff] = evaluateDecisions(sUndet, new IncidentConfig({ HOUSE_CONSENT_ENABLED: 0 }), new PurposeRNG(0), 0, m0);
    const alphaOff = traceOff.find((t) => t.faction === 'alpha')!;
    expect(alphaOff).not.toHaveProperty('authority');
    expect(alphaOff).not.toHaveProperty('authority_undetermined');
  });

  it('U2: 手計算の例で両端が一致し、出兵中の兵も出発地の割合で数える', () => {
    const s = consentFixture();
    // a-head grip = floor((80+60)/2) = 70 -> factor 170
    // a-v1 grip = floor((80+80)/2) = 80 -> factor 180 (max vassal)
    // a-v2 grip = floor((40+40)/2) = 40 -> factor 140
    // r1 has 400 + 600 = 1000 troops, plus active campaign from r1 with 200 troops -> total 1200
    // P = 20 -> v1 gets 1200*20=24000, v2 gets 24000, unknown gets 1200*60=72000
    // vassalPower = 24000*180 + 24000*140 = 4320000 + 3360000 = 7680000
    // upper = floor(100 * (72000*170) / (72000*170 + 7680000)) = floor(1224000000 / 19920000) = 61
    // lower = floor(100 * 0 / (7680000 + 72000*180)) = 0
    s.regions.r1.resource_bases = ['a-v1', 'a-v2'];
    s.campaigns.c1 = {
      attacker: 'alpha', commander: 'a-head', origin: 'r1', target: 'r2',
      troops_active: 200, supply_carried: 50, supply_line_ok: true, phase: 'marching',
      contested: false, objective_outcome: null, launch_month: m0,
    };
    s.persons['a-head'].active_campaign_id = 'c1';
    const cfg = new IncidentConfig({ HOUSE_CONSENT_ENABLED: 1, ATTESTED_BASE_PERCENT: 20 });
    expect(houseAuthority(s, cfg, 'alpha')).toEqual({ lower: 0, upper: 61 });

    // resource_holder との組合せ（全量既知: 別の自領 r3 を head 直轄 600、r1 を v1 200、r4 を v2 200）
    const s2 = consentFixture();
    s2.persons['a-head'].stats = { ambition: 90, leadership: 95, valor: 90, intellect: 90, politics: 80, loyalty: 80 };
    s2.persons['a-v1'].stats = { ambition: 50, leadership: 100, valor: 50, intellect: 50, politics: 100, loyalty: 80 };
    s2.persons['a-v2'].stats = { ambition: 50, leadership: 100, valor: 50, intellect: 50, politics: 100, loyalty: 80 };
    s2.regions.r1.garrison = 600;
    s2.regions.r1.mobilizable_troops = 0;
    s2.regions.r1.resource_holder = { kind: 'head' };
    s2.regions.r3 = { ...structuredClone(s2.regions.r1), neighbors: [], garrison: 100, mobilizable_troops: 0, resource_holder: { kind: 'person', person: 'a-v1' } };
    s2.regions.r4 = { ...structuredClone(s2.regions.r1), neighbors: [], garrison: 200, mobilizable_troops: 0, resource_holder: { kind: 'person', person: 'a-v2' } };
    // r3 から 100 兵出兵中 -> a-v1 計 200 兵、a-v2 計 200 兵、head 計 600 兵
    s2.campaigns.c2 = {
      attacker: 'alpha', commander: 'a-v3', origin: 'r3', target: 'r2',
      troops_active: 100, supply_carried: 30, supply_line_ok: true, phase: 'marching',
      contested: false, objective_outcome: null, launch_month: m0,
    };
    s2.persons['a-v3'].active_campaign_id = 'c2';
    // self: 600*187=112200, vassals: 400*200=80000 -> floor(100*112200/192200) = 58
    expect(houseAuthority(s2, cfg, 'alpha')).toEqual({ lower: 58, upper: 58 });
  });

  it('U3: 未成年・実権者あり・当主不在・兵0', () => {
    const cfg = new IncidentConfig({ HOUSE_CONSENT_ENABLED: 1, ATTESTED_BASE_PERCENT: 20 });

    // 未成年: houseAuthority は grip=0 で算出、evaluateDecisions は minor_head で先に外れる
    const minorState = consentFixture();
    minorState.regions.r1.resource_bases = ['a-v1'];
    minorState.persons['a-head'].minor = true;
    // unknown=80% * 100 = 8000, v1=20% * 180 = 3600 -> upper = floor(800000/11600) = 68
    expect(houseAuthority(minorState, cfg, 'alpha')).toEqual({ lower: 0, upper: 68 });
    const [, minorTrace] = evaluateDecisions(minorState, cfg, new PurposeRNG(0), 0, m0);
    expect(minorTrace.find((t) => t.faction === 'alpha')).toEqual({ faction: 'alpha', reason: 'minor_head' });

    // 実権者あり: 実権者が拠点を持てば本人に数える
    const deFactoState = consentFixture();
    deFactoState.factions.alpha.de_facto_leader = 'a-v1';
    deFactoState.persons['a-v1'].role = 'de_facto_leader';
    deFactoState.regions.r1.resource_bases = ['a-v1', 'a-v2'];
    // principal = a-v1 (grip 80 -> 180). self = 20%, v2 = 20% (140), unknown = 60%
    // max other adult = a-head (grip 70 -> 170)
    // upper = floor(100 * 80 * 180 / (80 * 180 + 20 * 140)) = floor(1440000 / 17200) = 83
    // lower = floor(100 * 20 * 180 / (20 * 180 + 20 * 140 + 60 * 170)) = floor(360000 / 16600) = 21
    expect(houseAuthority(deFactoState, cfg, 'alpha')).toEqual({ lower: 21, upper: 83 });

    // 当主不在
    const noHead = consentFixture();
    noHead.factions.alpha.head = null;
    expect(houseAuthority(noHead, cfg, 'alpha')).toBeNull();

    // 兵0
    const noTroops = consentFixture();
    noTroops.regions.r1.garrison = 0;
    noTroops.regions.r1.mobilizable_troops = 0;
    expect(houseAuthority(noTroops, cfg, 'alpha')).toBeNull();
  });

  it('U4: 拠点の追加で上端は増えず、本人の掌握上昇で上端は減らない', () => {
    const cfg = new IncidentConfig({ HOUSE_CONSENT_ENABLED: 1, ATTESTED_BASE_PERCENT: 20 });
    const s = consentFixture();
    s.regions.r1.resource_bases = ['a-v1'];
    const before = houseAuthority(s, cfg, 'alpha')!;
    s.regions.r1.resource_bases = ['a-v1', 'a-v2'];
    const afterAdd = houseAuthority(s, cfg, 'alpha')!;
    expect(afterAdd.upper).toBeLessThanOrEqual(before.upper);

    s.persons['a-head'].stats.leadership = 100;
    s.persons['a-head'].stats.politics = 100;
    const afterGrip = houseAuthority(s, cfg, 'alpha')!;
    expect(afterGrip.upper).toBeGreaterThanOrEqual(afterAdd.upper);
  });

  it('U5: 死亡・転出・当主就任・支配交代で一覧が更新され、外れた分は帰属不明へ移る', () => {
    const cfg = new IncidentConfig({ HOUSE_CONSENT_ENABLED: 1, ATTESTED_BASE_PERCENT: 20 });
    const makeEngine = () => {
      const s = consentFixture();
      s.regions.r1.resource_bases = ['a-v1', 'a-v2'];
      const e = new IncidentEngine(s, { config: cfg });
      e.ctx.month_index = m0;
      return e;
    };

    // 1. 死亡: a-v1 が外れ、a-v2 の割合(20%)はそのまま、外れた 20% は帰属不明へ
    const eDead = makeEngine();
    killPerson(eDead.ctx, 'a-v1', null, 'illness');
    expect(eDead.state.regions.r1.resource_bases).toEqual(['a-v2']);
    // only a-v2 (20% * 140 = 2800) vs head (80% * 170 = 13600) -> upper = floor(1360000/16400) = 82
    expect(houseAuthority(eDead.state, cfg, 'alpha')?.upper).toBe(82);
    validateInvariants(eDead.state);

    // 2. 転出
    const eDefect = makeEngine();
    eDefect.ctx.set([], 'persons', 'a-v1', 'faction', 'beta');
    expect(eDefect.state.regions.r1.resource_bases).toEqual(['a-v2']);
    expect(houseAuthority(eDefect.state, cfg, 'alpha')?.upper).toBe(82);
    validateInvariants(eDefect.state);

    // 3. 当主就任
    const eSucc = makeEngine();
    eSucc.ctx.set([], 'persons', 'a-head', 'role', 'retainer');
    eSucc.ctx.set([], 'persons', 'a-v1', 'role', 'head');
    eSucc.ctx.set([], 'factions', 'alpha', 'head', 'a-v1');
    expect(eSucc.state.regions.r1.resource_bases).toEqual(['a-v2']);
    validateInvariants(eSucc.state);

    // 4. 支配交代
    const eCtrl = makeEngine();
    eCtrl.ctx.set([], 'regions', 'r1', 'controller', 'beta');
    expect(eCtrl.state.regions.r1.resource_bases).toEqual([]);
    validateInvariants(eCtrl.state);
  });

  it('U6: 人数×P の上限境界・不正設定・不変条件・並び順不変・奇数兵数の保存', () => {
    // 2 * 50 = 100 は通る
    const okState = consentFixture();
    okState.regions.r1.resource_bases = ['a-v1', 'a-v2'];
    expect(() => new IncidentEngine(okState, { config: new IncidentConfig({ ATTESTED_BASE_PERCENT: 50 }) })).not.toThrow();

    // 2 * 51 = 102 は拒否
    expect(() => new IncidentEngine(okState, { config: new IncidentConfig({ ATTESTED_BASE_PERCENT: 51 }) }))
      .toThrow(IncidentValueError);

    // 不正な設定値は拒否
    expect(() => new IncidentConfig({ HOUSE_CONSENT_ENABLED: 2 })).toThrow(IncidentValueError);
    expect(() => new IncidentConfig({ HOUSE_CONSENT_ENABLED: -1 })).toThrow(IncidentValueError);
    expect(() => new IncidentConfig({ ATTESTED_BASE_PERCENT: -1 })).toThrow(IncidentValueError);
    expect(() => new IncidentConfig({ ATTESTED_BASE_PERCENT: 101 })).toThrow(IncidentValueError);
    expect(() => new IncidentConfig({ ATTESTED_BASE_PERCENT: 15.5 })).toThrow(IncidentValueError);

    // 不変条件: 重複・当主・他家・死亡・併用を拒否
    const badDup = consentFixture();
    badDup.regions.r1.resource_bases = ['a-v1', 'a-v1'];
    expect(() => validateInvariants(badDup)).toThrow(InvariantViolationError);

    const badHead = consentFixture();
    badHead.regions.r1.resource_bases = ['a-head'];
    expect(() => validateInvariants(badHead)).toThrow(InvariantViolationError);

    const badOther = consentFixture();
    badOther.regions.r1.resource_bases = ['b-head'];
    expect(() => validateInvariants(badOther)).toThrow(InvariantViolationError);

    const badDead = consentFixture();
    badDead.persons['a-v1'].alive = false;
    badDead.regions.r1.resource_bases = ['a-v1'];
    expect(() => validateInvariants(badDead)).toThrow(InvariantViolationError);

    const badCoexist = consentFixture();
    badCoexist.regions.r1.resource_holder = { kind: 'head' };
    badCoexist.regions.r1.resource_bases = ['a-v1'];
    expect(() => validateInvariants(badCoexist)).toThrow(InvariantViolationError);

    // 並び順不変と奇数兵数の保存（t=99, P=15, n=2 -> 1485 + 1485 + 6930 = 9900）
    const cfg = new IncidentConfig({ HOUSE_CONSENT_ENABLED: 1, ATTESTED_BASE_PERCENT: 15 });
    const sA = consentFixture();
    sA.regions.r1.garrison = 50;
    sA.regions.r1.mobilizable_troops = 49;
    sA.regions.r1.resource_bases = ['a-v1', 'a-v2'];
    const sB = structuredClone(sA);
    sB.regions.r1.resource_bases = ['a-v2', 'a-v1'];
    expect(houseAuthority(sA, cfg, 'alpha')).toEqual(houseAuthority(sB, cfg, 'alpha'));
    expect(canonicalStateHash(sA)).toBe(canonicalStateHash(sB));
    // 手計算: self+unknown = 99*70*170 = 1178100, vassals = 99*15*(180+140) = 475200
    // upper = floor(100 * 1178100 / (1178100 + 475200)) = floor(117810000 / 1653300) = 71
    expect(houseAuthority(sA, cfg, 'alpha')).toEqual({ lower: 0, upper: 71 });
  });

  it('U7: internalShare の出力が切り出しの前後で同じ（他家臣の私領を除外し、作戦兵を出発地で数える）', () => {
    const s = consentFixture();
    // r1 は head 400、r3 は a-v1 300、r4 は a-v2 500（第三者なので a-v1 対 head には入れない）、r5 は帰属不明 200
    s.regions.r1.garrison = 400;
    s.regions.r1.mobilizable_troops = 0;
    s.regions.r1.resource_holder = { kind: 'head' };
    s.regions.r3 = { ...structuredClone(s.regions.r1), neighbors: [], garrison: 200, mobilizable_troops: 0, resource_holder: { kind: 'person', person: 'a-v1' } };
    s.regions.r4 = { ...structuredClone(s.regions.r1), neighbors: [], garrison: 500, mobilizable_troops: 0, resource_holder: { kind: 'person', person: 'a-v2' } };
    s.regions.r5 = { ...structuredClone(s.regions.r1), neighbors: [], garrison: 200, mobilizable_troops: 0 };
    delete s.regions.r5.resource_holder;
    s.campaigns.c1 = {
      attacker: 'alpha', commander: 'a-v3', origin: 'r3', target: 'r2',
      troops_active: 100, supply_carried: 30, supply_line_ok: true, phase: 'marching',
      contested: false, objective_outcome: null, launch_month: m0,
    };
    s.persons['a-v3'].active_campaign_id = 'c1';
    // a-v1 = 300 (grip 80 -> power 270), head = 400 (grip 70 -> power 340), unknown = 200
    const expectedLo = share(power(300, s.persons['a-v1']), power(600, s.persons['a-head']));
    const expectedHi = share(power(500, s.persons['a-v1']), power(400, s.persons['a-head']));
    expect(internalShare(s, 'alpha', 'a-v1')).toEqual([expectedLo, expectedHi]);
  });

  it('U8: 匿名化と100年移動で resource_bases と同意の項の結果が復元する', () => {
    const base = consentFixture();
    base.regions.r1.resource_bases = ['a-v1', 'a-v2'];
    const cfg = new IncidentConfig({ HOUSE_CONSENT_ENABLED: 1, ATTESTED_BASE_PERCENT: 15 });
    const run = (w: State) => {
      const e = new IncidentEngine(w, { amplitude: 0, worldSeed: 0, config: cfg });
      return { state: e.run(), events: e.chronicle, log: e.decisionLog };
    };
    const orig = run(base);

    const anon = anonymizedWorld(base);
    expect(anon.world.regions[anon.maps.regions.r1].resource_bases)
      .toEqual([anon.maps.persons['a-v1'], anon.maps.persons['a-v2']]);
    const restoredAnon = restoreIds(run(anon.world), anon.maps);
    expect(stripDisplay(restoredAnon.events)).toStrictEqual(stripDisplay(orig.events));
    expect(restoredAnon.log).toStrictEqual(orig.log);
    const { meta: _a, ...actualState } = stripDisplay(restoredAnon.state);
    const { meta: _b, ...expectedState } = stripDisplay(orig.state);
    expect(actualState).toStrictEqual(expectedState);

    const shifted = timeShiftedWorld(base, 100);
    const restoredTime = restoreMonths(run(shifted.world), 100);
    expect(restoredTime).toStrictEqual(orig);
  });
});

describe('加齢・在位期間の試行（Issue #63、既定OFF）', () => {
  const m0 = 1560 * 12 + 5;
  const base = () => {
    const s = consentFixture();
    s.regions.r1.resource_bases = ['a-v1', 'a-v2'];
    return s;
  };
  const on = (o: Partial<ConfigValues> = {}) =>
    new IncidentConfig({ HOUSE_CONSENT_ENABLED: 1, ATTESTED_BASE_PERCENT: 20, ...o });
  const bornAt = (ageMonths: number) => m0 - ageMonths;

  it('AGING_ENABLED=0 では month を渡しても従来と一致し、=1 で month 省略は例外', () => {
    const s = base();
    expect(houseAuthority(s, on(), 'alpha', m0)).toEqual({ lower: 0, upper: 61 });
    expect(() => houseAuthority(s, on({ AGING_ENABLED: 1 }), 'alpha')).toThrow(IncidentValueError);
  });

  it('AGING=1: 年齢が全員欠測なら従来と同値で ageUnknown、壮年なら従来と同値で既知', () => {
    const s = base();
    const d = houseAuthorityDetail(s, on({ AGING_ENABLED: 1 }), 'alpha', m0)!;
    expect(d.bounds).toEqual({ lower: 0, upper: 61 });
    expect(d.ageUnknown).toBe(true);
    for (const pid of ['a-head', 'a-v1', 'a-v2', 'a-v3']) s.persons[pid].birth_month = bornAt(40 * 12);
    const known = houseAuthorityDetail(s, on({ AGING_ENABLED: 1 }), 'alpha', m0)!;
    expect(known.bounds).toEqual({ lower: 0, upper: 61 });
    expect(known.ageUnknown).toBe(false);
  });

  it('AGING=1: 若い当主は平均後に係数を掛けて切り捨てた掌握で上端が下がる（手計算一致）', () => {
    const s = base();
    for (const pid of ['a-v1', 'a-v2', 'a-v3']) s.persons[pid].birth_month = bornAt(40 * 12);
    s.persons['a-head'].birth_month = bornAt(20 * 12); // 係数80%。grip = floor(70*80/100) = 56
    // upper = floor(100 * 60000*156 / (60000*156 + 6400000)) = 59
    expect(houseAuthorityDetail(s, on({ AGING_ENABLED: 1 }), 'alpha', m0)!.bounds.upper).toBe(59);
    // 未成年は加齢係数に関わらず grip=0
    s.persons['a-head'].minor = true;
    expect(houseAuthority(s, on({ AGING_ENABLED: 1 }), 'alpha', m0)!.upper).toBe(48);
  });

  it('AGING=1: 家臣の若さで下端の寄せ先が変わり得て、欠測の best は ageUnknown', () => {
    const s = base();
    for (const pid of ['a-head', 'a-v1', 'a-v2']) s.persons[pid].birth_month = bornAt(40 * 12);
    // a-v3 は欠測だが best(a-v1, grip 80) ではない。vassals は既知なので false
    expect(houseAuthorityDetail(s, on({ AGING_ENABLED: 1 }), 'alpha', m0)!.ageUnknown).toBe(false);
    // 当主だけ欠測なら true
    delete s.persons['a-head'].birth_month;
    expect(houseAuthorityDetail(s, on({ AGING_ENABLED: 1 }), 'alpha', m0)!.ageUnknown).toBe(true);
  });

  const consentAt = (cfg: ConfigValues, mutate?: (s: State) => void) => {
    const s = base();
    mutate?.(s);
    const evals: InvasionEvaluation[] = [];
    const [, trace] = evaluateDecisions(s, cfg, new PurposeRNG(0), 0, m0, undefined, (ev) => evals.push(ev));
    return { consent: evals[0].terms.consent, entry: trace.find((t) => t.faction === 'alpha')! };
  };

  it('TENURE=1: 在位0か月で全減点、定着後は0、中間は線形、欠測は100%', () => {
    const full = consentAt(on());
    expect(full.consent).toBeLessThan(0);
    const raw = -full.consent;
    const at = (months: number | null, o: Partial<ConfigValues> = {}) =>
      consentAt(on({ TENURE_AUTHORITY_ENABLED: 1, ...o }), (s) => {
        if (months !== null) (s.factions.alpha as unknown as Record<string, unknown>).leadership_head_changed_month = m0 - months;
      });
    expect(at(0).consent).toBe(full.consent);
    expect(at(30).consent).toBe(-Math.floor((raw * 50) / 100));
    expect(at(60).consent).toBe(0);
    expect(at(60, { TENURE_SETTLED_PERCENT: 50 }).consent).toBe(-Math.floor((raw * 50) / 100));
    expect(at(null).consent).toBe(full.consent);
    expect(at(null).entry.tenure_months).toBeNull();
    expect(at(30).entry.tenure_months).toBe(30);
    expect(at(30).entry.tenure_consent_percent).toBe(50);
  });

  it('TENURE=1 は authority_undetermined の判定にも同じ調整済み同意項を使う', () => {
    // 定着後は同意項が上下端とも0になり、未確定は立たない
    const settled = consentAt(on({ TENURE_AUTHORITY_ENABLED: 1 }), (s) => {
      (s.factions.alpha as unknown as Record<string, unknown>).leadership_head_changed_month = m0 - 100;
    });
    expect(settled.entry.authority_undetermined).toBeUndefined();
  });

  it('HOUSE_CONSENT=0 なら新フラグが1でも判断ログは全OFFと同一、診断キーも付かない', () => {
    const run = (o: Partial<ConfigValues>) => {
      const s = base();
      s.persons['a-head'].birth_month = bornAt(20 * 12);
      (s.factions.alpha as unknown as Record<string, unknown>).leadership_head_changed_month = m0 - 5;
      return evaluateDecisions(s, new IncidentConfig(o), new PurposeRNG(0), 0, m0)[1];
    };
    const off = run({});
    expect(run({ AGING_ENABLED: 1, TENURE_AUTHORITY_ENABLED: 1 })).toEqual(off);
    expect(JSON.stringify(off)).not.toContain('tenure_');
    expect(JSON.stringify(off)).not.toContain('age_unknown');
  });

  it('HOUSE_CONSENT=1・新フラグ0 の判断ログに診断キーは付かない', () => {
    const { entry } = consentAt(on());
    expect(entry.authority_age_unknown).toBeUndefined();
    expect(entry.tenure_months).toBeUndefined();
    expect(entry.tenure_consent_percent).toBeUndefined();
  });
});
