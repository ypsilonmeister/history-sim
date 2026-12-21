/**
 * Issue #63 加齢・在位期間モデルの再測定スクリプト（設計 §5）。
 * 全て振幅0・シード0。既定OFFの挙動は変えず、設定フラグの組み合わせだけを測る。
 *
 * 使い方（ui/ で実行）:
 *   node scripts/run-ts.mjs scripts/measure-aging-tenure.ts --json /tmp/aging.json
 *   node scripts/run-ts.mjs scripts/measure-aging-tenure.ts --only M1,M2,M3
 */
import { writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import worldData from '@data/national/world_1560.json';
import owariData from '@data/owari/world_1552.json';
import {
  IncidentConfig, IncidentEngine, canonicalStateHash, monthIndex, type ConfigValues, type State,
} from '../src/engine/incident/index.ts';
import { computeMinor } from '../src/engine/incident/lineage.ts';
import { RULE_VERSION } from '../src/engine/incident/rng.ts';
import type { InvasionEvaluation } from '../src/engine/incident/processes.ts';
import { evaluate as evaluateOwari, exchangeResources } from '../src/engine/integration/projection.ts';
import { anonymizedWorld, restoreIds, restoreMonths, stripDisplay, timeShiftedWorld } from '../src/engine/integration/transforms.ts';
import { runNational } from '../src/spine/observe.ts';
import { score } from '../src/spine/score.ts';

const national = worldData as unknown as State;
const owari = owariData as unknown as State;
const START = monthIndex(1560, 5);
const END = monthIndex(1567, 12);
const BASES2 = ['ando-morinari', 'inaba-yoshimichi'];
const BASES3 = [...BASES2, 'ujiie-naomoto'];
const fmt = (m: number) => `${Math.floor((m - 1) / 12)}-${String(((m - 1) % 12) + 1).padStart(2, '0')}`;

type Flags = { P: number | null; aging: 0 | 1; tenure: 0 | 1; extra?: Partial<ConfigValues> };
const label = (f: Flags) =>
  f.P === null ? 'consent=0' : `consent=1 P=${f.P} aging=${f.aging} tenure=${f.tenure}`
    + (f.extra && Object.keys(f.extra).length ? ` ${JSON.stringify(f.extra)}` : '');
const configOf = (f: Flags) => new IncidentConfig(
  f.P === null ? { HOUSE_CONSENT_ENABLED: 0 }
    : {
      HOUSE_CONSENT_ENABLED: 1, ATTESTED_BASE_PERCENT: f.P, AGING_ENABLED: f.aging,
      TENURE_AUTHORITY_ENABLED: f.tenure, ...f.extra,
    },
);

type WorldKind = 'as-is' | 'uniform-settled' | 'uniform-early13' | 'saito-1554';
function makeWorld(kind: WorldKind, bases: string[], cfg: IncidentConfig): State {
  const w = structuredClone(national);
  w.regions.mino.resource_bases = [...bases];
  const setAll = (months: number) => {
    for (const f of Object.values(w.factions)) {
      if (f.exists && f.status === 'active' && !(f as { stub?: unknown }).stub) {
        (f as unknown as Record<string, unknown>).head_changed_month = START - months;
      }
    }
  };
  if (kind === 'uniform-settled') setAll(Math.max(cfg.TENURE_MATURE_MONTHS, cfg.SUCCESSION_UNSETTLED_MONTHS + 1));
  if (kind === 'uniform-early13') setAll(cfg.SUCCESSION_UNSETTLED_MONTHS + 1);
  if (kind === 'saito-1554') {
    (w.factions.saito as unknown as Record<string, unknown>).head_changed_month = monthIndex(1554, 3);
  }
  return w;
}

type Period = 'yoshitatsu' | 'minor' | 'adult';
const PERIODS: Period[] = ['yoshitatsu', 'minor', 'adult'];

/** 全勢力の判断の署名（同意項が効く出兵判定の一致検算に使う。authority 系の診断は含めない）。 */
function signature(e: IncidentEngine, until: number): string[] {
  const out: string[] = [];
  for (const d of e.decisionLog) {
    // 継承月の判断は月初の当主（義龍）で行われ、死亡・継承の解決はその後なので含める。
    if (d.month_index > until) continue;
    for (const x of d.factions) out.push(`${d.month_index}|${x.faction}|${x.reason ?? ''}|${x.origin ?? ''}|${x.target ?? ''}|${x.score ?? ''}`);
  }
  return out;
}

function runSaito(kind: WorldKind, bases: string[], f: Flags, opts: { series?: boolean; keepSig?: boolean } = {}) {
  const cfg = configOf(f);
  const e = new IncidentEngine(makeWorld(kind, bases, cfg), { amplitude: 0, worldSeed: 0, config: cfg });
  const launched: Record<Period, number> = { yoshitatsu: 0, minor: 0, adult: 0 };
  const periodOf = new Map<number, Period>();
  const owariMax: Record<Period, number | null> = { yoshitatsu: null, minor: null, adult: null };
  const monthly = new Map<number, { score: number; consent: number }>();
  let succession: string | null = null;
  let successionMonth: number | null = null;
  // 月初の当主を維持しつつ、成人判定は当月の年齢（エンジンが判断前に同期する computeMinor と同じ基準）で行う。
  let periodMonth = START;
  const periodNow = (): Period => {
    const head = e.state.factions.saito.head;
    if (head === 'saito-yoshitatsu') return 'yoshitatsu';
    const birth = head ? e.state.persons[head]?.birth_month ?? null : null;
    return computeMinor(birth, periodMonth, cfg.ADULT_AGE) ? 'minor' : 'adult';
  };
  e.ctx.invasionDecisionProbe = (ev: InvasionEvaluation) => {
    if (ev.attacker !== 'saito' || ev.target !== 'owari') return;
    const per = periodNow();
    owariMax[per] = Math.max(owariMax[per] ?? -Infinity, ev.score);
    const cur = monthly.get(ev.month);
    if (!cur || ev.score > cur.score) monthly.set(ev.month, { score: ev.score, consent: ev.terms.consent });
  };
  for (let m = START; m <= END; m++) {
    const prev = e.chronicle.length;
    periodMonth = m;
    const per = periodNow();
    periodOf.set(m, per);
    e.stepMonth(m);
    for (const inc of e.chronicle.slice(prev)) {
      if (inc.kind === 'succession' && inc.roles.faction === 'saito' && succession === null) {
        succession = fmt(m);
        successionMonth = m;
      }
      if (inc.kind === 'invasion_launched' && inc.roles.attacker === 'saito' && inc.region_id === 'owari') launched[per]++;
    }
  }
  const byPeriod = Object.fromEntries(PERIODS.map((k) => [k, {
    decisionMonths: 0, invadeOwari: 0, undetermined: 0, tenureNull: 0, ageKnown: 0, ageUnknown: 0,
    knownInvade: 0, knownUndetermined: 0,
  }])) as Record<Period, { decisionMonths: number; invadeOwari: number; undetermined: number; tenureNull: number; ageKnown: number; ageUnknown: number; knownInvade: number; knownUndetermined: number }>;
  const series: unknown[] = [];
  for (const d of e.decisionLog) {
    const x = d.factions.find((y) => y.faction === 'saito');
    if (!x || !x.authority) continue;
    const b = byPeriod[periodOf.get(d.month_index) ?? 'adult'];
    b.decisionMonths++;
    if (x.reason === 'invade' && x.target === 'owari') b.invadeOwari++;
    if (x.authority_undetermined) b.undetermined++;
    if (f.tenure === 1 && x.tenure_months === null) b.tenureNull++;
    // 既知のとき診断キーは付かない。加齢ONで実権算定のある判断のうち true 以外を既知として数える。
    if (f.aging === 1) {
      if (x.authority_age_unknown === true) b.ageUnknown++;
      else {
        b.ageKnown++;
        if (x.reason === 'invade') b.knownInvade++;
        if (x.authority_undetermined) b.knownUndetermined++;
      }
    }
    if (opts.series) {
      const mo = monthly.get(d.month_index);
      series.push({
        ym: fmt(d.month_index), period: periodOf.get(d.month_index), tenure: x.tenure_months ?? null,
        tenurePct: x.tenure_consent_percent ?? null, owariScore: mo?.score ?? null, owariConsent: mo?.consent ?? null,
        reason: x.reason ?? null, undetermined: !!x.authority_undetermined,
      });
    }
  }
  const sum = (k: keyof (typeof byPeriod)['adult']) => PERIODS.reduce((a, p) => a + byPeriod[p][k], 0);
  return {
    config: label(f), world: kind, bases: bases.length, succession, launchedOwari: launched, owariMaxScore: owariMax,
    byPeriod, undeterminedMonths: sum('undetermined'), tenureNullMonths: sum('tenureNull'),
    ageUnknownMonths: sum('ageUnknown'), ageKnownMonths: sum('ageKnown'),
    authorityDecisionMonths: sum('decisionMonths'), minoEnd: e.state.regions.mino.controller,
    ...(opts.series ? { series } : {}),
    ...(opts.keepSig ? { _sig: signature(e, successionMonth ?? END) } : {}),
  };
}

const P3 = [10, 15, 20] as const;
const FLAG_COMBOS: [0 | 1, 0 | 1][] = [[0, 0], [1, 0], [0, 1], [1, 1]];
const strip = <T extends object>(r: T) => Object.fromEntries(Object.entries(r).filter(([k]) => k !== '_sig')) as Omit<T, '_sig'>;

function runM3() {
  const rows: ReturnType<typeof runSaito>[] = [];
  const base: Flags = { P: null, aging: 0, tenure: 0 };
  for (const kind of ['as-is', 'uniform-settled'] as WorldKind[]) {
    rows.push(runSaito(kind, BASES2, base));
    for (const P of P3) for (const [aging, tenure] of FLAG_COMBOS) rows.push(runSaito(kind, BASES2, { P, aging, tenure }));
  }
  for (const kind of ['uniform-early13', 'saito-1554'] as WorldKind[]) {
    for (const [aging, tenure] of FLAG_COMBOS) rows.push(runSaito(kind, BASES2, { P: 15, aging, tenure }));
  }
  for (const kind of ['as-is', 'uniform-settled'] as WorldKind[]) {
    for (const [aging, tenure] of FLAG_COMBOS) rows.push(runSaito(kind, BASES3, { P: 15, aging, tenure }));
  }
  // 月別の系列（在位が欠測の初期期間と、実継承後を分けて見る）
  const series = [0, 1].map((tenure) => {
    const r = runSaito('as-is', BASES2, { P: 15, aging: 0, tenure: tenure as 0 | 1 }, { series: true });
    return { config: r.config, series: (r as { series?: unknown[] }).series };
  });
  // 検算: 均一定着済み×SETTLED=0×同意ON の判断が、実継承前は同意OFFと一致する（全勢力の判断の署名）
  const off = runSaito('uniform-settled', BASES2, base, { keepSig: true });
  const preSuccessionAgreement = P3.map((P) => {
    const on = runSaito('uniform-settled', BASES2, { P, aging: 0, tenure: 1 }, { keepSig: true });
    const a = off._sig!, b = on._sig!;
    return { P, period: `${fmt(START)}..1562-04（継承月の判断を含む）`, compared: a.length, identical: a.length === b.length && a.every((x, k) => x === b[k]),
      postSuccessionLaunchesOff: off.launchedOwari, postSuccessionLaunchesOn: on.launchedOwari };
  });
  const sens: Flags[] = [];
  for (const mature of [36, 60, 120]) for (const settled of [0, 25, 50]) {
    sens.push({ P: 15, aging: 0, tenure: 1, extra: { TENURE_MATURE_MONTHS: mature, TENURE_SETTLED_PERCENT: settled } });
  }
  for (const y of [50, 70, 85]) sens.push({ P: 15, aging: 1, tenure: 0, extra: { AGING_YOUTH_PERCENT: y } });
  const sensitivity = sens.map((f) => strip(runSaito('uniform-settled', BASES2, f)));
  return { rows: rows.map(strip), series, preSuccessionAgreement, sensitivity };
}

function runM1() {
  const out: unknown[] = [];
  const run = (name: string, layerC: boolean, o: Partial<ConfigValues>) => {
    const s = score(runNational(layerC, false, o));
    out.push({
      name, layerC, ...s.summary,
      rows: s.rows.map((r) => ({
        id: r.id, label: r.label, status: r.status, required: r.required,
        month: r.month === null ? null : fmt(r.month), succession: r.succession === null ? null : fmt(r.succession),
        offset: r.offset, inWindow: r.inWindow, fdm: r.fdm,
      })),
    });
  };
  const on = (P: number, aging: number, tenure: number): Partial<ConfigValues> => ({
    HOUSE_CONSENT_ENABLED: 1, ATTESTED_BASE_PERCENT: P, AGING_ENABLED: aging, TENURE_AUTHORITY_ENABLED: tenure,
  });
  run('consent=0', true, {});
  for (const P of P3) for (const [aging, tenure] of FLAG_COMBOS) run(`consent=1 P=${P} aging=${aging} tenure=${tenure}`, true, on(P, aging, tenure));
  run('consent=0 layerC=off', false, {});
  for (const [aging, tenure] of FLAG_COMBOS) run(`consent=1 P=15 aging=${aging} tenure=${tenure} layerC=off`, false, on(15, aging, tenure));
  // 年齢既知率（全国版・全勢力。既知のとき診断キーは付かないため true 以外を既知とする）
  const cfg = configOf({ P: 15, aging: 1, tenure: 1 });
  const e = new IncidentEngine(national, { amplitude: 0, worldSeed: 0, config: cfg });
  e.run();
  let known = 0, unknown = 0, tenureNull = 0, tenureKnown = 0, knownInvade = 0, knownUndetermined = 0, unknownInvade = 0, unknownUndetermined = 0;
  for (const d of e.decisionLog) for (const x of d.factions) {
    if (!x.authority) continue;
    const inv = x.reason === 'invade' ? 1 : 0, und = x.authority_undetermined ? 1 : 0;
    if (x.authority_age_unknown === true) { unknown++; unknownInvade += inv; unknownUndetermined += und; }
    else { known++; knownInvade += inv; knownUndetermined += und; }
    x.tenure_months === null ? tenureNull++ : tenureKnown++;
  }
  const heads = Object.values(national.factions).filter((f) => f.exists && f.status === 'active' && !(f as { stub?: unknown }).stub && f.head);
  return {
    runs: out,
    ageKnownNational: { decisionsKnown: known, decisionsUnknown: unknown, knownInvade, knownUndetermined, unknownInvade, unknownUndetermined, tenureNullDecisions: tenureNull, tenureKnownDecisions: tenureKnown,
      initialHeadBirthKnown: `${heads.filter((f) => national.persons[f.head!].birth_month != null).length}/${heads.length}` },
  };
}

function owariRun(world: State, cfg: IncidentConfig, amp = 0, seed = 0) {
  const e = new IncidentEngine(world, { amplitude: amp, worldSeed: seed, config: cfg });
  return { state: e.run(), events: e.chronicle, log: e.decisionLog };
}

function runM2() {
  const known = Object.values(owari.persons).filter((p) => p.birth_month != null).length;
  const heads = Object.values(owari.factions).filter((f) => f.head).map((f) => owari.persons[f.head!]);
  const runs: unknown[] = [];
  const flagsList: Flags[] = [{ P: null, aging: 0, tenure: 0 }];
  for (const P of P3) for (const [aging, tenure] of FLAG_COMBOS) flagsList.push({ P, aging, tenure });
  for (const f of flagsList) {
    const cfg = configOf(f);
    const base = owariRun(owari, cfg);
    const res = evaluateOwari(base.state, base.events);
    const noKill = owariRun(owari, configOf({ ...f, extra: { ...f.extra, LORD_KILL_ENABLED: 0 } }));
    const later = evaluateOwari(noKill.state, noKill.events).kiyosu;
    const C1 = res.kiyosu != null && (later ?? Infinity) > res.kiyosu;
    const absorbed = (ev: typeof base.events) =>
      ev.some((i) => i.kind === 'house_absorbed' && i.roles.attacker === 'oda' && i.roles.defender === 'oda_yamato');
    const swapped = owariRun(exchangeResources(owari), cfg);
    const C2 = absorbed(base.events) && !absorbed(swapped.events) && res.projected.controller === 'oda'
      && evaluateOwari(swapped.state, swapped.events).projected.controller === 'oda_yamato';
    const anon = anonymizedWorld(owari);
    const ra = restoreIds(owariRun(anon.world, cfg), anon.maps);
    const { meta: _a, ...sa } = stripDisplay(ra.state) as unknown as Record<string, unknown>;
    const { meta: _b, ...sb } = stripDisplay(base.state) as unknown as Record<string, unknown>;
    const c3Anon = JSON.stringify(stripDisplay(ra.events)) === JSON.stringify(stripDisplay(base.events)) && JSON.stringify(sa) === JSON.stringify(sb);
    const c3Time = JSON.stringify(restoreMonths(owariRun(timeShiftedWorld(owari).world, cfg))) === JSON.stringify(base);
    let ageKnown = 0, ageUnknown = 0, total = 0;
    for (const d of base.log) for (const x of d.factions) {
      if (!x.authority) continue;
      total++;
      if (f.aging === 1) (x.authority_age_unknown === true ? ageUnknown++ : ageKnown++);
    }
    runs.push({
      config: label(f), checks: res.checks, allABPassed: Object.values(res.checks).every(Boolean),
      kiyosu: res.kiyosu ? fmt(res.kiyosu) : null, iwakura: res.iwakura ? fmt(res.iwakura) : null,
      controller: res.projected.controller, C1, C2, C3: c3Anon && c3Time,
      authorityDecisions: total, ageKnownDecisions: f.aging === 1 ? ageKnown : null, ageUnknownDecisions: f.aging === 1 ? ageUnknown : null,
    });
  }
  // 振幅別 C1（20シード。比較可能＝基準か対照のどちらかで清洲取得がある）
  const amplitudeC1 = flagsList.filter((f) => f.P === null || f.P === 15).map((f) => ({
    config: label(f),
    byAmplitude: [0, 10, 20, 40].map((amp) => {
      let comparable = 0, positive = 0;
      for (let seed = 0; seed < 20; seed++) {
        const kiyosuOf = (cfg: IncidentConfig) => {
          const r = owariRun(owari, cfg, amp, seed);
          return evaluateOwari(r.state, r.events).kiyosu;
        };
        const b = kiyosuOf(configOf(f));
        const c = kiyosuOf(configOf({ ...f, extra: { ...f.extra, LORD_KILL_ENABLED: 0 } }));
        if (b == null && c == null) continue;
        comparable++;
        if (b != null && (c ?? Infinity) > b) positive++;
      }
      return { amplitude: amp, comparable, positive };
    }),
  }));
  return {
    initialBirthKnown: `${known}/${Object.keys(owari.persons).length}`,
    headBirthKnown: `${heads.filter((p) => p.birth_month != null).length}/${heads.length}`,
    runs, amplitudeC1,
  };
}

const TOP10 = ['takeda', 'oda', 'asakura', 'saito', 'rokkaku', 'wakasa-takeda', 'azai', 'matsudaira', 'imagawa', 'uesugi'];

/** M4: 織田に合成の拠点（1・2）を置いた世界での他家の出兵件数（measure-authority の E8 と同条件）。 */
function runM4() {
  const build = (odaBases: number, uniform: boolean, P: number | null, cfg: IncidentConfig) => {
    const w = structuredClone(national);
    const syn = { ambition: 55, leadership: 70, valor: 65, intellect: 65, politics: 70, loyalty: 80 };
    for (let i = 1; i <= odaBases; i++) {
      w.persons[`oda-syn-lord-${i}`] = { alive: true, faction: 'oda', role: 'lord', active_campaign_id: null, stats: { ...syn } };
    }
    if (P !== null) {
      const maxBases = Math.floor(90 / P);
      for (const [fid, f] of Object.entries(w.factions)) {
        if (!f.exists || f.stub || f.nominal_house) continue;
        const own = Object.keys(w.regions).filter((r) => w.regions[r].controller === fid)
          .sort((a, b) => w.regions[b].kokudaka - w.regions[a].kokudaka || a.localeCompare(b));
        const lords = Object.keys(w.persons).filter((pid) => w.persons[pid].faction === fid && w.persons[pid].alive
          && w.persons[pid].role === 'lord' && f.head !== pid).sort();
        if (own.length > 0 && lords.length > 0) w.regions[own[0]].resource_bases = lords.slice(0, maxBases);
      }
    } else delete w.regions.mino.resource_bases;
    if (uniform) {
      const m = Math.max(cfg.TENURE_MATURE_MONTHS, cfg.SUCCESSION_UNSETTLED_MONTHS + 1);
      for (const f of Object.values(w.factions)) {
        if (f.exists && f.status === 'active' && !(f as { stub?: unknown }).stub) (f as unknown as Record<string, unknown>).head_changed_month = START - m;
      }
    }
    return w;
  };
  const out: unknown[] = [];
  for (const odaBases of [1, 2]) for (const uniform of [false, true]) {
    const cfgs: Flags[] = [{ P: null, aging: 0, tenure: 0 }];
    for (const P of [15, 20]) for (const tenure of [0, 1] as const) cfgs.push({ P, aging: 0, tenure });
    for (const f of cfgs) {
      const cfg = configOf(f);
      const e = new IncidentEngine(build(odaBases, uniform, f.P, cfg), { amplitude: 0, worldSeed: 0, config: cfg });
      e.run();
      const launches: Record<string, number> = {};
      for (const i of e.chronicle) if (i.kind === 'invasion_launched') launches[i.roles.attacker as string] = (launches[i.roles.attacker as string] ?? 0) + 1;
      out.push({ odaBases, world: uniform ? 'uniform-settled' : 'as-is', config: label(f),
        launches: Object.fromEntries(TOP10.map((k) => [k, launches[k] ?? 0])) });
    }
  }
  return out;
}

/** M5: 振幅分布。seed 0-9 と 10-19 を分離して集計。 */
function runM5(amps: number[]) {
  const cases: { world: WorldKind; f: Flags }[] = [
    { world: 'as-is', f: { P: null, aging: 0, tenure: 0 } },
    ...FLAG_COMBOS.map(([aging, tenure]) => ({ world: 'as-is' as WorldKind, f: { P: 15, aging, tenure } })),
    ...FLAG_COMBOS.map(([aging, tenure]) => ({ world: 'uniform-settled' as WorldKind, f: { P: 15, aging, tenure } })),
  ];
  const out: unknown[] = [];
  for (const amp of amps) for (const [s0, s1] of [[0, 9], [10, 19]]) for (const c of cases) {
    const cfg = configOf(c.f);
    const agg = { yoshitatsuOwari: 0, tatsuokiOwari: 0, saitoLaunches: 0, minoSaito: 0, minoOda: 0, odaTookMinoRuns: 0,
      headBattleDeaths: 0, saitoHeadBattleDeaths: 0, undeterminedMonths: 0, ageKnown: 0, ageUnknown: 0,
      knownInvade: 0, knownUndetermined: 0, unknownInvade: 0, unknownUndetermined: 0 };
    for (let seed = s0; seed <= s1; seed++) {
      const e = new IncidentEngine(makeWorld(c.world, BASES2, cfg), { amplitude: amp, worldSeed: seed, config: cfg });
      let odaTook = false;
      for (let m = START; m <= END; m++) {
        const headBefore = e.state.factions.saito.head;
        const headsBefore = new Set(Object.values(e.state.factions).map((f) => f.head).filter(Boolean));
        const prev = e.chronicle.length;
        e.stepMonth(m);
        for (const inc of e.chronicle.slice(prev)) {
          if (inc.kind === 'invasion_launched' && inc.roles.attacker === 'saito') {
            agg.saitoLaunches++;
            if (inc.region_id === 'owari') headBefore === 'saito-yoshitatsu' ? agg.yoshitatsuOwari++ : agg.tatsuokiOwari++;
          }
          if (inc.kind === 'control_changed' && inc.region_id === 'mino' && inc.roles.attacker === 'oda') odaTook = true;
          if (inc.kind === 'person_died' && ['battle', 'wipeout'].includes(String(inc.outcome.reason))) {
            const pid = inc.roles.person as string;
            if (headsBefore.has(pid)) agg.headBattleDeaths++;
            if (pid === headBefore) agg.saitoHeadBattleDeaths++;
          }
        }
      }
      if (odaTook) agg.odaTookMinoRuns++;
      const ctrl = e.state.regions.mino.controller;
      if (ctrl === 'saito') agg.minoSaito++; else if (ctrl === 'oda') agg.minoOda++;
      for (const d of e.decisionLog) {
        const x = d.factions.find((y) => y.faction === 'saito');
        if (!x?.authority) continue;
        if (x.authority_undetermined) agg.undeterminedMonths++;
        if (c.f.aging === 1) {
          const inv = x.reason === 'invade' ? 1 : 0, und = x.authority_undetermined ? 1 : 0;
          if (x.authority_age_unknown === true) { agg.ageUnknown++; agg.unknownInvade += inv; agg.unknownUndetermined += und; }
          else { agg.ageKnown++; agg.knownInvade += inv; agg.knownUndetermined += und; }
        }
      }
    }
    out.push({ amplitude: amp, seeds: `${s0}-${s1}`, world: c.world, config: label(c.f), ...agg });
  }
  return out;
}

export function main(args: string[]) {
  const { values } = parseArgs({ args, options: { json: { type: 'string' }, only: { type: 'string' }, amps: { type: 'string' } } });
  const only = new Set((values.only ?? 'M1,M2,M3,M4,M5').split(','));
  const result: Record<string, unknown> = { rule_version: RULE_VERSION, window: `${fmt(START)}..${fmt(END)}` };
  if (only.has('M1')) result.M1 = runM1();
  if (only.has('M2')) result.M2 = runM2();
  if (only.has('M3')) result.M3 = runM3();
  if (only.has('M4')) result.M4 = runM4();
  if (only.has('M5')) result.M5 = runM5((values.amps ?? '20').split(',').map(Number));
  void canonicalStateHash;
  const text = JSON.stringify(result, null, 2) + '\n';
  if (values.json) writeFileSync(values.json, text);
  else process.stdout.write(text);
}
