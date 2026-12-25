// #264（DESIGN_11 §11-91）: 第三国への侵攻による同盟解消の測定。ui/ で実行する。
// node scripts/run-ts.mjs scripts/measure-third-party-dissolution.ts national
// node scripts/run-ts.mjs scripts/measure-third-party-dissolution.ts owari
// node scripts/run-ts.mjs scripts/measure-third-party-dissolution.ts spread
import { isDeepStrictEqual } from 'node:util';
import owariWorld from '@data/owari/world_1552.json';
import { worlds } from '../src/data/worlds.ts';
import { IncidentConfig, IncidentEngine, type ConfigValues, type Incident, type State } from '../src/engine/incident/index.ts';
import { historyDeviations } from '../src/engine/integration/digest.ts';
import { evaluate, exchangeResources } from '../src/engine/integration/projection.ts';
import { monthLabel } from '../src/engine/integration/text.ts';
import { anonymizedWorld, restoreIds, restoreMonths, stripDisplay, timeShiftedWorld } from '../src/engine/integration/transforms.ts';
import { national } from './measure-front-continuity.ts';

const SEEDS = Array.from({ length: 20 }, (_, i) => i);
const SPREAD_AMPLITUDE = 20;
const UNHISTORICAL_LAYER = 3;
const VIOLENT = ['battle', 'wipeout', 'lord_killed', 'rebellion'];

const POINTS: [string, Partial<ConfigValues>][] = [
  ['current', { ALLIANCE_THIRD_PARTY_DISSOLUTION: 0, ALLIANCE_MUTUAL_MOTIVE: 0, ALLIANCE_REFUSAL_MEMORY: 0 }],
  ['third_party', { ALLIANCE_THIRD_PARTY_DISSOLUTION: 1, ALLIANCE_MUTUAL_MOTIVE: 0, ALLIANCE_REFUSAL_MEMORY: 0 }],
  ['third_party_motive', {
    ALLIANCE_THIRD_PARTY_DISSOLUTION: 1,
    ALLIANCE_MUTUAL_MOTIVE: 1,
    ALLIANCE_REFUSAL_MEMORY: 1,
  }],
];

const pairKey = (a: string, b: string) => [a, b].sort().join('×');
const date = (m?: number | null) => (m == null ? null : monthLabel(m));

function count<T>(items: T[], key: (x: T) => string) {
  const out: Record<string, number> = {};
  for (const item of items) out[key(item)] = (out[key(item)] ?? 0) + 1;
  return out;
}

function topPairs(incidents: Incident[], limit = 10) {
  const map = count(incidents, (i) => {
    const f = i.roles.factions;
    return Array.isArray(f) ? f.join('×') : String(f);
  });
  return Object.entries(map).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, limit);
}

function item21Stats(chronicle: Incident[], timeline: ReturnType<typeof national>['run']['timeline'], first: number, last: number) {
  const thirdDissolves = chronicle.filter(
    (i) => i.kind === 'alliance_dissolved' && i.outcome.reason === 'third_party_aggression',
  );
  const htDissolve = thirdDissolves.find((i) => {
    const f = i.roles.factions;
    return Array.isArray(f) && pairKey(f[0], f[1]) === 'hojo×takeda';
  });
  const takedaImagawaAttack = chronicle.find(
    (i) => (i.kind === 'battle' || i.kind === 'control_changed')
      && i.roles.attacker === 'takeda' && i.roles.defender === 'imagawa',
  );
  let firstHostileMonth: number | null = null;
  let reformedCount = 0;
  let sawHostile = false;
  let kiyosuBroken = false;
  for (let m = first; m <= last; m++) {
    const st = timeline.getStateAtMonth(m);
    const relHT = st.relations.find((r) => r.between.includes('hojo') && r.between.includes('takeda'))?.kind ?? null;
    if (relHT === 'hostile' && firstHostileMonth === null) {
      firstHostileMonth = m;
      sawHostile = true;
    }
    if (sawHostile && relHT === 'alliance') {
      reformedCount++;
      sawHostile = false;
    }
  }
  const htReforms = chronicle.filter((i) => {
    const f = i.roles.factions;
    return i.kind === 'alliance_formed' && Array.isArray(f) && pairKey(f[0], f[1]) === 'hojo×takeda';
  });
  const htRejected = chronicle.filter((i) => {
    const f = i.roles.factions;
    return i.kind === 'alliance_rejected' && Array.isArray(f) && pairKey(f[0], f[1]) === 'hojo×takeda';
  });
  const htBattles = chronicle.filter((i) => {
    if (i.kind !== 'battle') return false;
    const a = String(i.roles.attacker ?? '');
    const d = String(i.roles.defender ?? '');
    return pairKey(a, d) === 'hojo×takeda';
  });
  // 清洲同盟の存続チェック
  const endState = timeline.getStateAtMonth(last);
  const kiyosuAtEnd = endState.relations.find((r) => r.between.includes('oda') && r.between.includes('matsudaira'))?.kind ?? null;
  const kiyosuDissolved = chronicle.filter((i) => {
    const f = i.roles.factions;
    return (i.kind === 'alliance_dissolved' || i.kind === 'alliance_broken')
      && Array.isArray(f) && pairKey(f[0], f[1]) === 'matsudaira×oda';
  });
  kiyosuBroken = kiyosuDissolved.length > 0;
  return {
    takedaImagawaFirstAttack: takedaImagawaAttack
      ? `${date(takedaImagawaAttack.month_index)} ${takedaImagawaAttack.kind}@${takedaImagawaAttack.region_id}`
      : null,
    htThirdPartyDissolved: htDissolve ? date(htDissolve.month_index) : null,
    firstHostileMonth: date(firstHostileMonth),
    firstDirectBattle: htBattles.length
      ? `${date(htBattles[0].month_index)} ${htBattles[0].roles.attacker}->${htBattles[0].roles.defender}@${htBattles[0].region_id}`
      : null,
    htBattlesCount: htBattles.length,
    htReformedEvents: htReforms.map((i) => date(i.month_index)),
    htReformedAfterHostile: reformedCount,
    htRejectedCount: htRejected.length,
    htRejectedDetails: htRejected.map((i) => `${date(i.month_index)} ${i.outcome.reason}`),
    kiyosuAtEnd,
    kiyosuBroken,
    thirdPartyDissolvesAll: thirdDissolves.map((i) => ({
      month: date(i.month_index),
      observer: i.roles.faction,
      pair: i.roles.factions,
      aggressor: i.roles.aggressor,
      victim: i.roles.victim,
      trigger_kind: i.outcome.trigger_kind,
      tie: i.outcome.tie,
      region: i.region_id,
      causal_links: i.causal_links,
    })),
  };
}

function summarizeNational(overrides: Partial<ConfigValues>) {
  const def = worlds().national_1560;
  const { report, run, facts } = national(overrides);
  const statuses = Object.entries(report.statuses);
  const unhistorical = historyDeviations(run, def.reference, def.registry, def.traceTargets)
    .filter((d) => d.rank[0] === UNHISTORICAL_LAYER).length;
  const formed = run.chronicle.filter((i) => i.kind === 'alliance_formed');
  const rejected = run.chronicle.filter((i) => i.kind === 'alliance_rejected');
  const allDissolved = run.chronicle.filter((i) => i.kind === 'alliance_dissolved');
  const i21 = item21Stats(run.chronicle, run.timeline, run.first, run.last);
  return {
    spine: `${report.summary.passed}/${statuses.length}`,
    required: report.summary.required,
    passedIds: statuses.filter(([, s]) => s === '合格（発生）').map(([id]) => id.slice(-2)),
    statuses: report.statuses,
    facts: `${Object.values(facts).filter(Boolean).length}/${Object.keys(facts).length}`,
    factsMap: facts,
    targets: `${report.targets}/${report.totalTargets}`,
    unhistorical,
    battles: report.battles,
    suruga: report.suruga,
    nobunaga: report.nobunaga,
    allianceFormed: formed.length,
    allianceFormedTop: topPairs(formed),
    allianceRejected: rejected.length,
    allianceRejectedTop: topPairs(rejected),
    allianceDissolvedTotal: allDissolved.length,
    allianceDissolvedByReason: count(allDissolved, (i) => String(i.outcome.reason ?? 'weakened')),
    item21: i21,
  };
}

function runOwari(overrides: Partial<ConfigValues>, state = owariWorld as unknown as State, lordKill = 1, amplitude = 0, worldSeed = 0) {
  const config = new IncidentConfig({ ...overrides, LORD_KILL_ENABLED: lordKill });
  const engine = new IncidentEngine(state, { config, amplitude, worldSeed });
  return { state: engine.run(), events: engine.chronicle };
}

function summarizeOwari(overrides: Partial<ConfigValues>) {
  const initial = owariWorld as unknown as State;
  const base = runOwari(overrides, initial, 1, 0, 0);
  const result = evaluate(base.state, base.events);
  const capture = (enabled: number, amplitude = 0, seed = 0) => {
    const { state, events } = runOwari(overrides, initial, enabled, amplitude, seed);
    return evaluate(state, events).kiyosu;
  };
  const later = capture(0);
  const distribution = [0, 10, 20, 40].map((amplitude) => {
    const seeds = amplitude === 0 ? [0] : SEEDS;
    let comparable = 0, reversals = 0, ties = 0;
    for (const seed of seeds) {
      const first = capture(1, amplitude, seed);
      const control = capture(0, amplitude, seed);
      if (first !== undefined) comparable++;
      if ((control ?? Infinity) < (first ?? Infinity)) reversals++;
      if (first !== undefined && first === control) ties++;
    }
    return { amplitude, runs: seeds.length, comparable, reversals, ties };
  });
  const swapped = runOwari(overrides, exchangeResources(initial));
  const absorbed = ({ events }: typeof base) => events.some((i) => i.kind === 'house_absorbed'
    && i.roles.attacker === 'oda' && i.roles.defender === 'oda_yamato');
  const anon = anonymizedWorld(initial);
  const restored = restoreIds(runOwari(overrides, anon.world), anon.maps);
  const { meta: _a, ...actual } = stripDisplay(restored.state);
  const { meta: _b, ...expected } = stripDisplay(base.state);
  return {
    base,
    report: {
      checks: result.checks,
      allPassed: Object.values(result.checks).every(Boolean),
      kiyosu: date(result.kiyosu),
      rebellion: date(result.rebellion),
      iwakura: date(result.iwakura),
      C1: { control: date(later), passed: result.kiyosu !== undefined && (later ?? Infinity) > result.kiyosu, distribution },
      C2: {
        absorbed: [absorbed(base), absorbed(swapped)],
        controller: [result.projected.controller, evaluate(swapped.state, swapped.events).projected.controller],
        passed: absorbed(base) && !absorbed(swapped),
      },
      C3: {
        anonymous: isDeepStrictEqual(stripDisplay(restored.events), stripDisplay(base.events))
          && isDeepStrictEqual(actual, expected),
        shifted: isDeepStrictEqual(restoreMonths(runOwari(overrides, timeShiftedWorld(initial).world)), base),
      },
    },
  };
}

function summarizeSpread(overrides: Partial<ConfigValues>) {
  const rows = SEEDS.map((seed) => {
    const { report, run } = national(overrides, undefined, SPREAD_AMPLITUDE, seed);
    const i21 = item21Stats(run.chronicle, run.timeline, run.first, run.last);
    const status21 = report.statuses['spine-21'];
    const hostileBucket = i21.firstHostileMonth === null
      ? 'none'
      : status21 === '合格（発生）' ? 'in_window' : 'early_or_outside';
    const headDeaths = run.chronicle.filter((e) => e.kind === 'person_died' && VIOLENT.includes(e.outcome.reason as string)
      && e.state_diffs.some((d) => d.path === `persons.${e.roles.person}.role` && d.after === 'former_head'))
      .map((e) => e.roles.person as string).sort();
    return {
      seed,
      spine: report.summary.passed,
      required: report.summary.required,
      status21,
      hostileBucket,
      takedaImagawaAttacked: i21.takedaImagawaFirstAttack !== null,
      htDissolved: i21.htThirdPartyDissolved !== null,
      dissolvePairs: i21.thirdPartyDissolvesAll.map((d) => ({
        pair: pairKey(String((d.pair as string[])[0]), String((d.pair as string[])[1])),
        trigger_kind: d.trigger_kind,
        tie: d.tie,
        month: d.month,
      })),
      formed: run.chronicle.filter((i) => i.kind === 'alliance_formed').length,
      rejected: run.chronicle.filter((i) => i.kind === 'alliance_rejected').length,
      headDeaths,
    };
  });
  const mean = (f: (r: (typeof rows)[number]) => number) =>
    Number((rows.reduce((a, r) => a + f(r), 0) / rows.length).toFixed(2));
  const min = (f: (r: (typeof rows)[number]) => number) => Math.min(...rows.map(f));
  const max = (f: (r: (typeof rows)[number]) => number) => Math.max(...rows.map(f));
  const attackedSeeds = rows.filter((r) => r.takedaImagawaAttacked);
  return {
    hostileBuckets: count(rows, (r) => r.hostileBucket),
    takedaImagawaAttackedSeeds: attackedSeeds.length,
    htDissolvedWhenAttacked: attackedSeeds.filter((r) => r.htDissolved).length,
    htDissolvedTotalSeeds: rows.filter((r) => r.htDissolved).length,
    dissolveTotal: rows.reduce((a, r) => a + r.dissolvePairs.length, 0),
    dissolveByPair: count(rows.flatMap((r) => r.dissolvePairs), (d) => `${d.pair} (${d.trigger_kind}/${d.tie})`),
    spine: { mean: mean((r) => r.spine), min: min((r) => r.spine), max: max((r) => r.spine) },
    required: { mean: mean((r) => r.required), min: min((r) => r.required), max: max((r) => r.required) },
    headDeathTotal: rows.reduce((a, r) => a + r.headDeaths.length, 0),
    headDeaths: count(rows.flatMap((r) => r.headDeaths), (id) => id),
    formedMean: mean((r) => r.formed),
    rejectedMean: mean((r) => r.rejected),
  };
}

export function main([face, only]: string[]) {
  if (face === 'national') {
    const out = POINTS.map(([name, overrides]) => ({ name, overrides, result: summarizeNational(overrides) }));
    console.log(JSON.stringify(out, null, 2));
    return;
  }
  if (face === 'owari') {
    const cur = summarizeOwari(POINTS[0][1]);
    const tp = summarizeOwari(POINTS[1][1]);
    const tpm = summarizeOwari(POINTS[2][1]);
    console.log(JSON.stringify({
      thirdPartyEqualsCurrentChronicleAndState: isDeepStrictEqual(tp.base, cur.base),
      thirdPartyMotiveEqualsCurrentChronicleAndState: isDeepStrictEqual(tpm.base, cur.base),
      results: [
        { name: 'current', report: cur.report },
        { name: 'third_party', report: tp.report },
        { name: 'third_party_motive', report: tpm.report },
      ],
    }, null, 2));
    return;
  }
  if (face === 'spread') {
    const targets = POINTS.slice(0, 2).filter(([name]) => !only || name === only);
    if (targets.length === 0) throw new Error(`unknown spread target: ${only}`);
    const out = targets.map(([name, overrides]) => ({ name, overrides, result: summarizeSpread(overrides) }));
    console.log(JSON.stringify(out, null, 2));
    return;
  }
  throw new Error('usage: measure-third-party-dissolution.ts <national|owari|spread>');
}
