/**
 * Issue #63（§11-41）家中の実権と同意の項の計測スクリプト。
 * 設計 9-3 の E1〜E11 を 10 / 15 / 20% で計測し、JSON と要約表を出力する。
 *
 * 使い方（ui/ で実行）:
 *   node scripts/run-ts.mjs scripts/measure-authority.ts
 *   node scripts/run-ts.mjs scripts/measure-authority.ts --only E1,E2,E3,E4,E5,E6,E7,E8,E9,E10,E11
 */
import evalBase from '@data/integration/naming_eval_cases.json';
import evalExtra from '@data/national/naming_eval_cases.json';
import patternExtra from '@data/national/patterns.json';
import referenceData from '@data/national/reference.json';
import targetData from '@data/national/trace_targets.json';
import worldData from '@data/national/world_1560.json';
import owariData from '@data/owari/world_1552.json';
import patternBase from '@data/patterns/s0_patterns.json';
import {
  IncidentConfig, IncidentEngine, PurposeRNG, canonicalStateHash, monthIndex, type State,
} from '../src/engine/incident/index.ts';
import { houseAuthority } from '../src/engine/incident/authority.ts';
import { evaluateDecisions } from '../src/engine/incident/processes.ts';
import { type InvasionEvaluation } from '../src/engine/incident/probes.ts';
import { evaluateFourAxes, mergeEvalCases, parseNamingEvalCases } from '../src/engine/integration/gates.ts';
import { evaluate as evaluateOwari, exchangeResources } from '../src/engine/integration/projection.ts';
import { validateReference } from '../src/engine/integration/referenceFacts.ts';
import { parseTraceTargets } from '../src/engine/integration/trace.ts';
import {
  anonymizedWorld, restoreIds, restoreMonths, stripDisplay, timeShiftedWorld,
} from '../src/engine/integration/transforms.ts';
import { buildRegistry, mergePatternData } from '../src/engine/naming/index.ts';

const national = worldData as unknown as State;
const owari = owariData as unknown as State;
const START = monthIndex(1560, 5);
const END = monthIndex(1573, 12);
const PERCENTS = [10, 15, 20] as const;

const fmt = (m: number) => `${Math.floor((m - 1) / 12)}-${String(((m - 1) % 12) + 1).padStart(2, '0')}`;

type ScenarioKind = 'base' | 'ambitious' | 'strong' | 'early';

function makeSaitoWorld(scenario: ScenarioKind, bases?: string[]): State {
  const w = structuredClone(national);
  if (bases !== undefined) {
    if (bases.length === 0) delete w.regions.mino.resource_bases;
    else w.regions.mino.resource_bases = [...bases];
  }
  const tStats = w.persons['saito-tatsuoki'].stats;
  if (scenario === 'ambitious') tStats.ambition = 90;
  if (scenario === 'strong') {
    Object.assign(tStats, { ambition: 90, leadership: 95, valor: 90, intellect: 90, politics: 80 });
  }
  return w;
}

interface CandidateRow {
  month: number;
  ym: string;
  period: 'yoshitatsu' | 'minor' | 'adult';
  origin: string;
  target: string;
  score: number;
  selected: boolean;
  leader: number;
  consent: number;
  lower: number | null;
  upper: number | null;
  flatConsent: number;
}

function flatVassalConsent(state: State, fid: string, p: number, leader: number): number {
  let total100 = 0;
  let vassal100 = 0;
  const add = (rid: string, troops: number) => {
    if (troops === 0) return;
    total100 += troops * 100;
    const r = state.regions[rid];
    if (r.controller !== fid) return;
    const bases = r.resource_bases;
    if (bases && bases.length > 0) vassal100 += troops * bases.length * p;
  };
  for (const [rid, r] of Object.entries(state.regions)) {
    if (r.controller === fid) add(rid, r.garrison + r.mobilizable_troops);
  }
  for (const c of Object.values(state.campaigns)) {
    if (['marching', 'occupying', 'retreating'].includes(c.phase) && c.attacker === fid) {
      add(c.origin, c.troops_active);
    }
  }
  if (total100 === 0) return 0;
  const flatUpper = Math.floor((100 * (total100 - vassal100)) / total100);
  return -Math.floor((leader * (100 - flatUpper)) / 100);
}

function runSaitoScenario(scenario: ScenarioKind, p: number | null, bases?: string[]) {
  const w = makeSaitoWorld(scenario, bases);
  const enabled = p !== null;
  const cfg = new IncidentConfig(
    enabled ? { HOUSE_CONSENT_ENABLED: 1, ATTESTED_BASE_PERCENT: p } : { HOUSE_CONSENT_ENABLED: 0 },
  );
  const e = new IncidentEngine(w, { amplitude: 0, worldSeed: 0, config: cfg });
  const rows: CandidateRow[] = [];
  let minoControllerEnd: string | null = null;
  let successionMonth: string | null = null;
  const launchedOwari = { yoshitatsu: 0, minor: 0, adult: 0 };

  e.ctx.invasionDecisionProbe = (ev: InvasionEvaluation) => {
    if (ev.attacker !== 'saito') return;
    const s = e.state;
    const head = s.factions.saito.head;
    const period: CandidateRow['period'] = head === 'saito-yoshitatsu'
      ? 'yoshitatsu'
      : (head && s.persons[head].minor ? 'minor' : 'adult');
    const auth = enabled ? houseAuthority(s, cfg, 'saito') : null;
    rows.push({
      month: ev.month,
      ym: fmt(ev.month),
      period,
      origin: ev.origin,
      target: ev.target,
      score: ev.score,
      selected: ev.reason === 'selected',
      leader: ev.terms.leader,
      consent: ev.terms.consent,
      lower: auth?.lower ?? null,
      upper: auth?.upper ?? null,
      flatConsent: enabled ? flatVassalConsent(s, 'saito', p, ev.terms.leader) : 0,
    });
  };

  for (let m = START; m <= END; m++) {
    if (scenario === 'early' && m === monthIndex(1561, 5) && e.state.persons['saito-yoshitatsu'].alive) {
      e.state.persons['saito-yoshitatsu'].mortality_load = 10_000;
    }
    const prevLen = e.chronicle.length;
    const headBefore = e.state.factions.saito.head;
    e.stepMonth(m);
    for (const inc of e.chronicle.slice(prevLen)) {
      if (inc.kind === 'succession' && inc.roles.faction === 'saito' && successionMonth === null) {
        successionMonth = fmt(m);
      }
      if (inc.kind === 'invasion_launched' && inc.roles.attacker === 'saito' && inc.region_id === 'owari') {
        const decider = headBefore ?? e.state.factions.saito.head;
        const isMinor = decider ? !!e.state.persons[decider]?.minor : false;
        const key = decider === 'saito-yoshitatsu' ? 'yoshitatsu' : isMinor ? 'minor' : 'adult';
        launchedOwari[key]++;
      }
    }
  }
  minoControllerEnd = e.state.regions.mino.controller;

  const owariRows = rows.filter((r) => r.target === 'owari');
  const selectedOwari = owariRows.filter((r) => r.selected);
  const selectedByPeriod = { yoshitatsu: 0, minor: 0, adult: 0 };
  for (const r of selectedOwari) selectedByPeriod[r.period]++;

  const lowerScoreOf = (r: CandidateRow) =>
    r.lower === null ? r.score : r.score - r.consent - Math.floor((r.leader * (100 - r.lower)) / 100);
  const flatScoreOf = (r: CandidateRow) => r.score - r.consent + r.flatConsent;

  const lowerFlipsOnSelectedOwari = enabled
    ? selectedOwari.filter((r) => lowerScoreOf(r) < cfg.INVASION_THRESHOLD).length
    : 0;

  const saitoLog = e.decisionLog
    .map((d) => ({ month: d.month_index, entry: d.factions.find((f) => f.faction === 'saito') }))
    .filter((x) => x.entry !== undefined);
  const undeterminedMonths = saitoLog.filter((x) => x.entry!.authority_undetermined).length;

  // 候補ごと（尾張）: 掌握あり vs 兵数比だけ
  const owariGaps = enabled ? owariRows.map((r) => r.score - flatScoreOf(r)) : [];
  const owariThresholdDiff = enabled
    ? owariRows.filter((r) => (r.score >= cfg.INVASION_THRESHOLD) !== (flatScoreOf(r) >= cfg.INVASION_THRESHOLD)).length
    : 0;

  // 勢力ごと（全候補の最上位）: 掌握あり vs 兵数比だけ
  const byMonth = new Map<number, CandidateRow[]>();
  for (const r of rows) {
    const arr = byMonth.get(r.month) ?? [];
    arr.push(r);
    byMonth.set(r.month, arr);
  }
  const topChanges: {
    ym: string;
    period: string;
    target: string;
    direction: 'grip_selects' | 'grip_rejects';
    flatScore: number;
    gripScore: number;
    nextScore: number | null;
    lowerScore: number;
    lowerFlips: boolean;
  }[] = [];
  if (enabled) {
    for (const [, list] of [...byMonth.entries()].sort((a, b) => a[0] - b[0])) {
      const sorted = [...list].sort((a, b) =>
        b.score - a.score || (a.target + a.origin).localeCompare(b.target + b.origin));
      const top = sorted[0];
      const flat = flatScoreOf(top);
      const gripPass = top.score >= cfg.INVASION_THRESHOLD;
      const flatPass = flat >= cfg.INVASION_THRESHOLD;
      if (gripPass !== flatPass) {
        const lower = lowerScoreOf(top);
        topChanges.push({
          ym: top.ym,
          period: top.period,
          target: top.target,
          direction: gripPass ? 'grip_selects' : 'grip_rejects',
          flatScore: flat,
          gripScore: top.score,
          nextScore: sorted.length > 1 ? sorted[1].score : null,
          lowerScore: lower,
          lowerFlips: gripPass !== (lower >= cfg.INVASION_THRESHOLD),
        });
      }
    }
  }

  const adultOwariMax = owariRows
    .filter((r) => r.period === 'adult')
    .reduce((mx, r) => Math.max(mx, r.score), -Infinity);

  const firstSelected = selectedOwari[0]
    ? {
      ym: selectedOwari[0].ym,
      upperScore: selectedOwari[0].score,
      lowerScore: lowerScoreOf(selectedOwari[0]),
      authority: { lower: selectedOwari[0].lower, upper: selectedOwari[0].upper },
    }
    : null;

  return {
    scenario,
    percent: p,
    successionMonth,
    selectedOwariByPeriod: selectedByPeriod,
    launchedOwariByPeriod: launchedOwari,
    adultOwariMax: Number.isFinite(adultOwariMax) ? adultOwariMax : null,
    minoControllerEnd,
    undeterminedMonths,
    lowerFlipsOnSelectedOwari,
    firstSelected,
    gripVsFlat: enabled ? {
      owariDeltaRange: owariGaps.length ? [Math.min(...owariGaps), Math.max(...owariGaps)] : null,
      owariCandidateThresholdDiff: owariThresholdDiff,
      factionTopChanges: topChanges,
    } : null,
  };
}

function runE4() {
  const empty = structuredClone(national);
  delete empty.regions.mino.resource_bases;
  const base = new IncidentEngine(empty, {
    amplitude: 0, worldSeed: 0, config: new IncidentConfig({ HOUSE_CONSENT_ENABLED: 0 }),
  });
  base.run();
  const baseHash = canonicalStateHash(base.state);
  const baseChron = JSON.stringify(base.chronicle);
  return PERCENTS.map((p) => {
    const e = new IncidentEngine(empty, {
      amplitude: 0, worldSeed: 0, config: new IncidentConfig({ HOUSE_CONSENT_ENABLED: 1, ATTESTED_BASE_PERCENT: p }),
    });
    e.run();
    return {
      percent: p,
      chronicleIdentical: JSON.stringify(e.chronicle) === baseChron,
      stateIdentical: canonicalStateHash(e.state) === baseHash,
    };
  });
}

function runE6() {
  const registry = buildRegistry(mergePatternData(patternBase, patternExtra));
  const classificationCases = parseNamingEvalCases(mergeEvalCases(evalBase, evalExtra));
  const traceTargets = parseTraceTargets(targetData);
  return PERCENTS.map((p) => {
    const report = evaluateFourAxes(national, validateReference(structuredClone(referenceData) as any), {
      registry,
      classificationCases,
      traceTargets,
      seeds: [0],
      amplitudes: [0],
      config: new IncidentConfig({ HOUSE_CONSENT_ENABLED: 1, ATTESTED_BASE_PERCENT: p }),
    });
    const z = report.generation.trace.amplitude_zero;
    const factRates = report.generation.by_amplitude['0'].reference_fact_rates as Record<string, number>;
    return {
      percent: p,
      tracePassed: z.passed,
      traceScore: `${Object.values(z.targets).filter((t) => t.passed).length}/${report.generation.trace.denominator}`,
      referenceFactsAllPassed: Object.values(factRates).every((v) => v === 1),
      referenceFactCount: `${Object.values(factRates).filter((v) => v === 1).length}/${Object.keys(factRates).length}`,
      invariantViolations: report.world.invariant_violation_count,
      anonIdentical: report.world.anonymous_control_amp0_identical,
      timeShiftIdentical: report.world.time_shift_amp0_identical,
    };
  });
}

function runE7() {
  const runOwari = (s: State, cfg: IncidentConfig) => {
    const e = new IncidentEngine(s, { amplitude: 0, worldSeed: 0, config: cfg });
    return { state: e.run(), events: e.chronicle };
  };
  return PERCENTS.map((p) => {
    const cfg = new IncidentConfig({ HOUSE_CONSENT_ENABLED: 1, ATTESTED_BASE_PERCENT: p });
    const base = runOwari(owari, cfg);
    const res = evaluateOwari(base.state, base.events);

    const noKill = runOwari(owari, new IncidentConfig({ HOUSE_CONSENT_ENABLED: 1, ATTESTED_BASE_PERCENT: p, LORD_KILL_ENABLED: 0 }));
    const later = evaluateOwari(noKill.state, noKill.events).kiyosu;
    const c1 = res.kiyosu != null && (later ?? Infinity) > res.kiyosu;

    const swapped = runOwari(exchangeResources(owari), cfg);
    const absorbed = (ev: typeof base.events) =>
      ev.some((i) => i.kind === 'house_absorbed' && i.roles.attacker === 'oda' && i.roles.defender === 'oda_yamato');
    const c2 = absorbed(base.events) && !absorbed(swapped.events)
      && res.projected.controller === 'oda'
      && evaluateOwari(swapped.state, swapped.events).projected.controller === 'oda_yamato';

    const anon = anonymizedWorld(owari);
    const restoredAnon = restoreIds(runOwari(anon.world, cfg), anon.maps);
    const { meta: _a, ...actualState } = stripDisplay(restoredAnon.state) as any;
    const { meta: _b, ...expectedState } = stripDisplay(base.state) as any;
    const c3Anon = JSON.stringify(stripDisplay(restoredAnon.events)) === JSON.stringify(stripDisplay(base.events))
      && JSON.stringify(actualState) === JSON.stringify(expectedState);
    const restoredTime = restoreMonths(runOwari(timeShiftedWorld(owari).world, cfg));
    const c3Time = JSON.stringify(restoredTime) === JSON.stringify(base);

    return {
      percent: p,
      checks: res.checks,
      allABPassed: Object.values(res.checks).every(Boolean),
      kiyosu: res.kiyosu ? fmt(res.kiyosu) : null,
      iwakura: res.iwakura ? fmt(res.iwakura) : null,
      C1: c1,
      C2: c2,
      C3: c3Anon && c3Time,
    };
  });
}

function runE8() {
  const buildSynthetic = (p: number | null, odaBases: number) => {
    const w = structuredClone(national);
    // 織田には自律領主がいないので、拠点を持つ合成の家臣を足す（1拠点・2拠点の両方を計測）
    const synStats = { ambition: 55, leadership: 70, valor: 65, intellect: 65, politics: 70, loyalty: 80 };
    for (let i = 1; i <= odaBases; i++) {
      w.persons[`oda-syn-lord-${i}`] = {
        alive: true, faction: 'oda', role: 'lord', active_campaign_id: null, stats: { ...synStats },
      };
    }
    if (p !== null) {
      const maxBases = Math.floor(90 / p);
      for (const [fid, f] of Object.entries(w.factions)) {
        if (!f.exists || f.stub || f.nominal_house) continue;
        const own = Object.keys(w.regions)
          .filter((r) => w.regions[r].controller === fid)
          .sort((a, b) => w.regions[b].kokudaka - w.regions[a].kokudaka || a.localeCompare(b));
        const lords = Object.keys(w.persons)
          .filter((pid) => w.persons[pid].faction === fid && w.persons[pid].alive && w.persons[pid].role === 'lord' && f.head !== pid)
          .sort();
        if (own.length > 0 && lords.length > 0) {
          w.regions[own[0]].resource_bases = lords.slice(0, maxBases);
        }
      }
    } else {
      delete w.regions.mino.resource_bases;
    }
    return w;
  };
  const runOne = (p: number | null, odaBases: number) => {
    const w = buildSynthetic(p, odaBases);
    const cfg = new IncidentConfig(
      p === null ? { HOUSE_CONSENT_ENABLED: 0 } : { HOUSE_CONSENT_ENABLED: 1, ATTESTED_BASE_PERCENT: p },
    );
    const e = new IncidentEngine(w, { amplitude: 0, worldSeed: 0, config: cfg });
    e.run();
    const launches: Record<string, number> = {};
    for (const i of e.chronicle) {
      if (i.kind === 'invasion_launched') {
        const a = i.roles.attacker as string;
        launches[a] = (launches[a] ?? 0) + 1;
      }
    }
    return {
      odaBases,
      percent: p,
      launches,
      takedaNonZero: (launches.takeda ?? 0) > 0,
      odaNonZero: (launches.oda ?? 0) > 0,
    };
  };
  return {
    odaOneBase: [runOne(null, 1), ...PERCENTS.map((p) => runOne(p, 1))],
    odaTwoBases: [runOne(null, 2), ...PERCENTS.map((p) => runOne(p, 2))],
  };
}

function runE11() {
  const w = makeSaitoWorld('strong');
  const cfg = new IncidentConfig({ HOUSE_CONSENT_ENABLED: 1, ATTESTED_BASE_PERCENT: 20 });
  const engine = new IncidentEngine(w, { amplitude: 0, worldSeed: 0, config: cfg });
  const targetMonth = monthIndex(1563, 2);
  engine.run(null, targetMonth - 1);

  const baseState = structuredClone(engine.state);
  delete baseState.regions.mino.resource_bases;
  baseState.regions.mino.resource_holder = { kind: 'head' };
  const minoMobile = baseState.regions.mino.mobilizable_troops;
  baseState.regions.mino.garrison = 600 - minoMobile;
  const vassals = [
    ['hida', 'ando-morinari'],
    ['dewa', 'inaba-yoshimichi'],
  ] as const;
  for (const [rid, pid] of vassals) {
    baseState.regions[rid].controller = 'saito';
    baseState.regions[rid].occupier = null;
    baseState.regions[rid].occupying_campaign_id = null;
    baseState.regions[rid].occupation_months = 0;
    baseState.regions[rid].garrison = 200;
    baseState.regions[rid].mobilizable_troops = 0;
    baseState.regions[rid].resource_holder = { kind: 'person', person: pid };
    delete baseState.regions[rid].resource_bases;
  }
  baseState.factions.saito.maintainable_troops = 2000;

  const preEvals: InvasionEvaluation[] = [];
  evaluateDecisions(
    structuredClone(baseState), new IncidentConfig({ HOUSE_CONSENT_ENABLED: 0 }),
    new PurposeRNG(0), 0, targetMonth, undefined, (ev) => {
      if (ev.attacker === 'saito' && ev.target === 'owari') preEvals.push(ev);
    },
  );
  const preScore = preEvals[0].score;
  const leaderScore = preEvals[0].terms.leader;
  const headGrip = Math.floor((95 + 80) / 2);

  const rows = [0, 20, 40, 60, 80, 100].map((gripVal) => {
    const s = structuredClone(baseState);
    for (const [, pid] of vassals) {
      s.persons[pid].stats.leadership = gripVal;
      s.persons[pid].stats.politics = gripVal;
    }
    const evals: InvasionEvaluation[] = [];
    const [, trace] = evaluateDecisions(s, cfg, new PurposeRNG(0), 0, targetMonth, undefined, (ev) => {
      if (ev.attacker === 'saito' && ev.target === 'owari') evals.push(ev);
    });
    const entry = trace.find((t) => t.faction === 'saito')!;
    const expectedShare = Math.floor((100 * 600 * (100 + headGrip)) / (600 * (100 + headGrip) + 400 * (100 + gripVal)));
    const expectedConsent = -Math.floor((leaderScore * (100 - expectedShare)) / 100);
    return {
      vassalGrip: gripVal,
      authority: entry.authority,
      undetermined: !!entry.authority_undetermined,
      expectedShare,
      score: evals[0].score,
      expectedScore: preScore + expectedConsent,
      matchesHandCalc: entry.authority?.lower === expectedShare && entry.authority?.upper === expectedShare
        && evals[0].score === preScore + expectedConsent && !entry.authority_undetermined,
      selected: entry.reason === 'invade',
    };
  });
  return {
    month: fmt(targetMonth),
    preScore,
    leaderScore,
    rows,
    passed: rows.every((r) => r.matchesHandCalc) && rows.some((r) => r.selected) && rows.some((r) => !r.selected),
  };
}

function runE9() {
  const three = ['ando-morinari', 'inaba-yoshimichi', 'ujiie-naomoto'];
  const out: Record<string, ReturnType<typeof runSaitoScenario>[]> = {};
  for (const sc of ['base', 'ambitious', 'strong'] as const) {
    out[sc] = PERCENTS.map((p) => runSaitoScenario(sc, p, three));
  }
  return out;
}

function runE10() {
  const summarize = (amp: number, p: number | null, seedStart: number, seedEnd: number) => {
    const cfg = new IncidentConfig(
      p === null ? { HOUSE_CONSENT_ENABLED: 0 } : { HOUSE_CONSENT_ENABLED: 1, ATTESTED_BASE_PERCENT: p },
    );
    let yoshitatsuOwari = 0;
    let tatsuokiOwari = 0;
    let saitoAllLaunches = 0;
    let minoOdaEnd = 0;
    let minoTakedaEnd = 0;
    let minoSaitoEnd = 0;
    let minoCapturedByOdaRuns = 0;
    let headBattleDeaths = 0;
    let saitoHeadBattleDeaths = 0;
    let saitoUndeterminedMonths = 0;

    for (let seed = seedStart; seed <= seedEnd; seed++) {
      const e = new IncidentEngine(national, { amplitude: amp, worldSeed: seed, config: cfg });
      let odaTookMino = false;
      for (let m = START; m <= END; m++) {
        const headBefore = e.state.factions.saito.head;
        const headsBefore = new Set(Object.values(e.state.factions).map((f) => f.head).filter(Boolean));
        const prevLen = e.chronicle.length;
        e.stepMonth(m);
        for (const inc of e.chronicle.slice(prevLen)) {
          if (inc.kind === 'invasion_launched' && inc.roles.attacker === 'saito') {
            saitoAllLaunches++;
            if (inc.region_id === 'owari') {
              if (headBefore === 'saito-yoshitatsu') yoshitatsuOwari++;
              else tatsuokiOwari++;
            }
          }
          if (inc.kind === 'control_changed' && inc.region_id === 'mino' && inc.roles.attacker === 'oda') {
            odaTookMino = true;
          }
          if (inc.kind === 'person_died' && ['battle', 'wipeout'].includes(String(inc.outcome.reason))) {
            const pid = inc.roles.person as string;
            if (headsBefore.has(pid)) headBattleDeaths++;
            if (pid === headBefore) saitoHeadBattleDeaths++;
          }
        }
      }
      if (odaTookMino) minoCapturedByOdaRuns++;
      const ctrl = e.state.regions.mino.controller;
      if (ctrl === 'saito') minoSaitoEnd++;
      else if (ctrl === 'oda') minoOdaEnd++;
      else if (ctrl === 'takeda') minoTakedaEnd++;
      for (const d of e.decisionLog) {
        const entry = d.factions.find((f) => f.faction === 'saito');
        if (entry?.authority_undetermined) saitoUndeterminedMonths++;
      }
    }
    return {
      amplitude: amp,
      percent: p,
      seeds: `${seedStart}-${seedEnd}`,
      yoshitatsuOwari,
      tatsuokiOwari,
      saitoAllLaunches,
      minoEnd: { saito: minoSaitoEnd, oda: minoOdaEnd, takeda: minoTakedaEnd },
      minoCapturedByOdaRuns,
      headBattleDeaths,
      saitoHeadBattleDeaths,
      saitoUndeterminedMonths,
    };
  };

  const results = [];
  for (const amp of [10, 20, 40]) {
    for (const p of [null, ...PERCENTS]) {
      results.push(summarize(amp, p, 0, 9));
      results.push(summarize(amp, p, 10, 19));
    }
  }
  return results;
}

export function main(argv: string[]) {
  const onlyIdx = argv.indexOf('--only');
  const only = onlyIdx >= 0 && argv[onlyIdx + 1]
    ? new Set(argv[onlyIdx + 1].split(',').map((s) => s.trim()))
    : null;
  const want = (id: string) => only === null || only.has(id);

  const report: Record<string, unknown> = {};
  if (want('E1')) report.E1 = [null, ...PERCENTS].map((p) => runSaitoScenario('base', p));
  if (want('E2')) report.E2 = [null, ...PERCENTS].map((p) => runSaitoScenario('ambitious', p));
  if (want('E3')) report.E3 = [null, ...PERCENTS].map((p) => runSaitoScenario('strong', p));
  if (want('E4')) report.E4 = runE4();
  if (want('E5')) report.E5 = [null, ...PERCENTS].map((p) => runSaitoScenario('early', p));
  if (want('E6')) report.E6 = runE6();
  if (want('E7')) report.E7 = runE7();
  if (want('E8')) report.E8 = runE8();
  if (want('E11')) report.E11 = runE11();
  if (want('E9')) report.E9 = runE9();
  if (want('E10')) report.E10 = runE10();

  console.log(JSON.stringify(report, null, 2));
}
