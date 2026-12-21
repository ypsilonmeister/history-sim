import { IncidentEngine, IncidentConfig } from '../src/engine/incident/engine.ts';
import type { ConfigValues } from '../src/engine/incident/types.ts';
import { configOverrides } from './cli-common.ts';
import { isDeepStrictEqual } from 'node:util';
import { initial, owariRunner } from '../src/integration/owariRun.ts';
import { anonymizedWorld, restoreIds, restoreMonths, stripDisplay, timeShiftedWorld } from '../src/engine/integration/transforms.ts';
import { evaluate, exchangeResources } from '../src/engine/integration/projection.ts';

import { factionPower, internalShare, share } from '../src/engine/incident/authority.ts';
import national from '@data/national/world_1560.json';
import reference from '@data/owari/reference.json';
function* grid() {
  for (const NOMINAL_DEFIANCE_PENALTY of [60, 100, 140])
    for (const NOMINAL_CAUSE_BONUS of [0, 20, 40])
      for (const NOMINAL_CAUSE_MONTHS of [12, 24, 36])
        for (const NOMINAL_LEAN_LIMIT of [150, 300, 600])
          for (const LORD_KILL_MARGIN of [0, 20, 40])
            for (const LOYALTY_BASE_DECAY of [1, 2])
              for (const REBELLION_BASE_PERCENT of [20, 25, 33])
                yield {
                  NOMINAL_DEFIANCE_PENALTY,
                  NOMINAL_CAUSE_BONUS,
                  NOMINAL_CAUSE_MONTHS,
                  NOMINAL_LEAN_LIMIT,
                  LORD_KILL_MARGIN,
                  LOYALTY_BASE_DECAY,
                  REBELLION_BASE_PERCENT,
                };
}

const write = (value: unknown) => console.log(JSON.stringify(value));

function simulate(options: Partial<ConfigValues>, amplitude = 0, worldSeed = 0, monthly = false, state = initial) {
  const e = new IncidentEngine(state, { config: new IncidentConfig(options), amplitude, worldSeed });
  const s = e.state;
  let missing = 0,
    hits = 0,
    count = 0;
  const decisions: unknown[] = [];
  if (monthly) e.ctx.invasionDecisionProbe = (candidate) => decisions.push(candidate);
  for (let m = 18628; m <= 18724; m++) {
    e.stepMonth(m);
    for (const item of reference.historical_series)
      if (m >= item.window[0] && m <= item.window[1]) {
        count++;
        if (s.regions[item.params.region].controller === item.params.controller) hits++;
      }
    const interval = internalShare(s, 'oda', 'oda-nobuyuki');
    if (!interval || (interval[0] < e.config.REBELLION_BASE_PERCENT && interval[1] >= e.config.REBELLION_BASE_PERCENT))
      missing++;
    if (monthly)
      write({
        month: m,
        authority: share(factionPower(s, 'oda'), factionPower(s, 'oda_yamato')),
        interval,
        lean: s.factions.shiba.nominal_house?.lean,
        loyalty: s.persons['oda-nobuyuki'].stats.loyalty,
        decisions: decisions.splice(0),
      });
  }
  const result = evaluate(s, e.chronicle);
  const outcomes = Object.entries(result.checks).filter(([id, v]) => id.startsWith('A') && v).length / 5;
  const alliances = e.chronicle.filter(
    (i) =>
      i.kind === 'alliance_formed' &&
      i.roles.factions?.includes('oda') &&
      ['oda_ise', 'oda_yamato'].some((id) => i.roles.factions?.includes(id)),
  ).length;
  return {
    ...result,
    absorbedYamato: e.chronicle.some(
      (i) => i.kind === 'house_absorbed' && i.roles.attacker === 'oda' && i.roles.defender === 'oda_yamato',
    ),
    missing,
    alliances,
    outcomes,
    series: hits / count,
    survivalRate: result.survival / Object.keys(s.factions).length,
  };
}

export function measureControls(options: Partial<ConfigValues>) {
  const run = owariRunner(options);
  const base = run();
  const result = evaluate(base.state, base.events);
  const c1 = [0, 10, 20, 40].map(amplitude => {
    let comparable = 0, violations = 0;
    const runs = amplitude ? 20 : 1;
    for (let seed = 0; seed < runs; seed++) {
      const a = amplitude ? run(initial, seed, 1, amplitude) : base;
      const b = run(initial, seed, 0, amplitude);
      const first = evaluate(a.state, a.events).kiyosu;
      const later = evaluate(b.state, b.events).kiyosu;
      if (first != null) comparable++;
      if (later != null && (first == null || later <= first)) violations++;
    }
    return { amplitude, runs, comparable, violations };
  });
  const swapped = run(exchangeResources(initial));
  const absorbed = ({ events }: typeof base) => events.some(i =>
    i.kind === 'house_absorbed' && i.roles.attacker === 'oda' && i.roles.defender === 'oda_yamato');
  const c2 = absorbed(base) && !absorbed(swapped) && result.projected.controller === 'oda' &&
    evaluate(swapped.state, swapped.events).projected.controller === 'oda_yamato';
  const anon = anonymizedWorld(initial);
  const restored = restoreIds(run(anon.world), anon.maps);
  const { meta: _a, ...actual } = stripDisplay(restored.state);
  const { meta: _b, ...expected } = stripDisplay(base.state);
  const c3 = isDeepStrictEqual(stripDisplay(restored.events), stripDisplay(base.events)) &&
    isDeepStrictEqual(actual, expected) && isDeepStrictEqual(restoreMonths(run(timeShiftedWorld(initial).world)), base);
  return { checks: result.checks, c1, c2, c3 };
}

export function main(args: string[]) {
  if (args[0] === '--config') return write(measureControls(configOverrides(args[1])));
  if (args.includes('--calibrate')) {
    for (const NOMINAL_LEAN_LIMIT of [150, 300, 600]) {
      for (const REBELLION_BASE_PERCENT of [20, 25, 33]) {
        const options = { NOMINAL_LEAN_LIMIT, REBELLION_BASE_PERCENT };
        const zero = simulate(options);
        if (zero.outcomes < 1) {
          write({ options, checks: zero.checks, outcomes: zero.outcomes });
          continue;
        }
        const rows = [10, 20, 40].flatMap((amp) =>
          Array.from({ length: 10 }, (_, seed) => simulate(options, amp, seed)),
        );
        const mean = (k: 'outcomes' | 'series' | 'survivalRate') => rows.reduce((a, r) => a + r[k], 0) / rows.length;
        write({
          options,
          checks: zero.checks,
          outcomes: zero.outcomes,
          mean: mean('outcomes'),
          series: mean('series'),
          survival: mean('survivalRate'),
        });
      }
    }
    return;
  }
  if (args.includes('--sweep')) {
    const ranked = Array.from(grid(), (options) => ({ options, ...simulate(options) }));
    ranked.sort((a, b) => b.outcomes - a.outcomes || b.series - a.series || b.survivalRate - a.survivalRate);
    for (const row of ranked) write(row);
    return;
  }
  if (args.includes('--counterfactual')) {
    for (const amplitude of [0, 10, 20, 40])
      for (let seed = 0; seed < 20; seed++) {
        const baseline = simulate({}, amplitude, seed);
        const control = simulate({ LORD_KILL_ENABLED: 0 }, amplitude, seed);
        const delay =
          control.kiyosu == null
            ? 'absent'
            : baseline.kiyosu == null
              ? 'control_only'
              : control.kiyosu - baseline.kiyosu;
        write({
          amplitude,
          seed,
          group: seed < 10 ? 'calibration' : 'evaluation',
          baseline,
          control,
          delay,
          C1:
            baseline.kiyosu == null && control.kiyosu == null
              ? null
              : delay === 'absent' || (typeof delay === 'number' && delay > 0),
        });
      }
    const baseline = simulate({});
    const exchange = simulate({}, 0, 0, false, exchangeResources(initial));
    write({ baseline, exchange, C2: baseline.absorbedYamato && !exchange.absorbedYamato });
    return;
  }
  const result = simulate({}, 0, 0, true);
  const r = national.regions.owari;
  write({
    result,
    national: {
      controller: r.controller,
      head: national.factions.oda.head,
      heir: national.factions.oda.heirs[0],
      population: r.population,
      kokudaka: r.kokudaka,
      troops: r.garrison + r.mobilizable_troops,
      supply: r.supply_stock,
      relations: national.relations.filter((x) => x.between.includes('oda')),
    },
  });
}
