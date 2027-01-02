// #264 §11-112。引数なしで全条件、条件名または dist-条件名で個別に実行する。
import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { worlds } from '../src/data/worlds.ts';
import { IncidentConfig, IncidentEngine, monthIndex, type State } from '../src/engine/incident/index.ts';
import { allianceTerms } from '../src/engine/incident/repertoire.ts';
import { relationKind } from '../src/engine/incident/relations.ts';
import { anonymizedWorld, restoreIds, restoreMonths, stripDisplay, timeShiftedWorld } from '../src/engine/integration/transforms.ts';
import { evaluate, exchangeResources } from '../src/engine/integration/projection.ts';
import { owariRunner, initial } from '../src/integration/owariRun.ts';
import { runWithNaming } from '../src/engine/integration/runner.ts';
import { assignTargets } from '../src/engine/integration/trace.ts';
import { monthLabel } from '../src/engine/integration/text.ts';
import { historyDeviations } from '../src/engine/integration/digest.ts';
import { matchKeys } from '../src/engine/integration/compare.ts';
import { national } from './measure-front-continuity.ts';
import { RULE_VERSION, type ConfigValues } from '../src/engine/incident/index.ts';
import { isFactionHead } from '../src/engine/incident/state.ts';

const settings = (war = 0, front = 0, soften = 0, duration = 36, penalty = 0) => ({
  WAR_STALEMATE_MONTHS: war, FRONT_SUPPRESSION_RECENT_MONTHS: front, HOSTILE_SOFTEN_MONTHS: soften,
  TRUCE_DURATION_MONTHS: duration, UNMOTIVATED_INFILTRATION_PENALTY: penalty,
});
const points = {
  current: settings(), truce_front: settings(36, 12), soften_only: settings(0, 0, 36), combined: settings(36, 12, 36),
};

function distribution(overrides: Partial<ConfigValues>) {
  const seeds = Array.from({ length: 20 }, (_, seed) => {
    let deaths = 0;
    const { report, run } = national(overrides, engine => {
      engine.ctx.invasionProbe = (e, state) => {
        if (e.kind === 'death' && ['battle', 'wipeout', 'lord_killed'].includes(String(e.record.outcome.reason))
          && isFactionHead(state, String(e.record.roles.person))) deaths++;
      };
    }, 20, seed);
    const changes = run.chronicle.filter(i => i.kind === 'relation_changed');
    const { passed, required } = report.summary;
    return { seed, passed, required, deaths,
      truces: changes.filter(i => i.outcome.relation === 'truce').length,
      softened: changes.filter(i => i.outcome.previous === 'hostile' && i.outcome.relation === null).length };
  });
  const total = (key: keyof typeof seeds[number]) => seeds.reduce((sum, row) => sum + row[key], 0);
  return { seeds, passed: total('passed') / seeds.length, required: total('required') / seeds.length,
    deaths: total('deaths'), truces: total('truces'), softened: total('softened') };
}

export function main(args: string[]) {
  if (!args.length || args.includes('controls')) {
    for (const [id, def] of Object.entries(worlds())) {
      if (def.createDriver) continue; // separate institutional research scenario, not a base control
      console.log(JSON.stringify({ id, current: controls(def.world, {}, id), combined: controls(def.world, points.combined) }));
    }
  }
  const conditions = {
    ...points, truce_only: settings(36), combined_unmotivated: settings(36, 12, 36, 36, 60),
    war24: settings(24, 12), war48: settings(48, 12), duration24: settings(36, 12, 0, 24),
    soften24: settings(0, 0, 24), soften48: settings(0, 0, 48),
  };
  for (const [condition, point] of Object.entries(conditions)) {
    if (!args.length || args.includes(condition)) console.log(JSON.stringify({ condition, RULE_VERSION, ...measure(point) }));
  }
  for (const [name, point] of Object.entries(points)) {
    const condition = 'dist-' + name;
    if (!args.length || args.includes(condition)) console.log(JSON.stringify({ condition, RULE_VERSION, ...distribution(point) }));
  }
}

// c209847 で各世界の [最終状態, 年代記] を JSON.stringify した SHA-256。
const baseline: Record<string, string> = {
  okehazama_world: 'f7003cbfe1a524d14b8e49fd6e654677e4805e97ad254a38e48b9961d93140fd',
  owari_1552: 'cdbbd55ae403982e2e8a75ee77d07d850fcdadbab15c337e645e8e9f19f3bcdd',
  national_1560: '436521d0cb135988f2148a8a51aa70e093a3193e01e996427e6f99e44170caac',
};

function controls(world: State, point: Partial<ConfigValues>, id?: string) {
  const run = (state: State) => {
    const e = new IncidentEngine(state, { config: new IncidentConfig(point) });
    return { state: e.run(), events: e.chronicle };
  };
  const base = run(world);
  const anon = anonymizedWorld(world);
  const restored = restoreIds(run(anon.world), anon.maps);
  const { meta: _a, ...actual } = stripDisplay(restored.state);
  const { meta: _b, ...expected } = stripDisplay(base.state);
  const e = new IncidentEngine(world, { config: new IncidentConfig(point) });
  const cut = base.events[Math.floor(base.events.length / 2)].month_index;
  e.run(null, cut);
  const resumed = IncidentEngine.fromSnapshot(e.toSnapshot(false));
  return {
    off: id ? createHash('sha256').update(JSON.stringify([base.state, base.events])).digest('hex') === baseline[id] : undefined,
    anonymous: isDeepStrictEqual(actual, expected) && isDeepStrictEqual(stripDisplay(restored.events), stripDisplay(base.events)),
    shifted: isDeepStrictEqual(restoreMonths(run(timeShiftedWorld(world).world)), base),
    resumed: isDeepStrictEqual(resumed.run(), base.state) && isDeepStrictEqual([...e.chronicle, ...resumed.chronicle], base.events),
  };
}

function owari(point: Partial<ConfigValues>) {
  const run = owariRunner(point);
  const base = run();
  const result = evaluate(base.state, base.events);
  const swapped = run(exchangeResources(initial));
  const absorbed = ({ events }: typeof base) => events.some(i => i.kind === 'house_absorbed'
    && i.roles.attacker === 'oda' && i.roles.defender === 'oda_yamato');
  const control = run(initial, 0, 0);
  const later = evaluate(control.state, control.events).kiyosu;
  const { anonymous, shifted } = controls(initial, point);
  return { checks: result.checks, C1: result.kiyosu !== undefined && (later ?? Infinity) > result.kiyosu,
    C2: absorbed(base) && !absorbed(swapped) && result.projected.controller === 'oda'
      && evaluate(swapped.state, swapped.events).projected.controller === 'oda_yamato',
    C3: anonymous && shifted };
}

function measure(point: ReturnType<typeof settings>) {
  const config = new IncidentConfig(point);
  const routes = [['shinano_south', 'mikawa'], ['shinano_south', 'kozuke_west'], ['kai', 'suruga']]
    .map(([origin, target]) => ({ origin, target, blocked: new Set<number>(), scores: [] as { month: number; score: number }[] }));
  const route = (actor: string, from: string, to: string) =>
    routes.find(r => actor === 'takeda' && r.origin === from && r.target === to);
  const proposals: unknown[] = [];
  const { report, run, facts } = national(point, e => {
    e.ctx.stubFrontRejectionProbe = (m, a, from, to) => route(a, from, to)?.blocked.add(m);
    e.ctx.invasionDecisionProbe = ev => {
      const r = route(ev.attacker, ev.origin, ev.target);
      if (!r || ev.month < monthIndex(1560, 7)) return;
      r.scores.push({ month: ev.month, score: ev.score });
    };
    e.ctx.allianceProbe = ev => proposals.push(ev);
  });
  const events = run.chronicle;
  // 駿河の初回取得に向けた出兵は奪還に数えない。喪失がなければ奪還は対象外。
  let loss: number | undefined;
  for (let m = run.first + 1; m <= run.last; m++) {
    if (run.seriesStates[m - 1].regions.suruga.controller === 'takeda'
      && run.seriesStates[m].regions.suruga.controller !== 'takeda') {
      loss = m;
      break;
    }
  }
  const front = routes.map(({ origin, target, blocked, scores }) => {
    const metrics = (from: number) => {
      const evaluations = scores.filter(x => x.month >= from);
      return {
        blocked: [...blocked].filter(m => m >= from).length, evaluated: evaluations.length,
        first: evaluations.length ? monthLabel(evaluations[0].month) : null,
        max: evaluations.length ? Math.max(...evaluations.map(x => x.score)) : null,
        launches: events.filter(i => i.kind === 'invasion_launched' && i.roles.attacker === 'takeda'
          && i.region_id === target && i.pre_state_ref.origin === origin && i.month_index >= from).length,
      };
    };
    return { target, ...metrics(monthIndex(1560, 7)), blocked: blocked.size,
      retake: target === 'suruga' && loss !== undefined ? { loss: monthLabel(loss), ...metrics(loss) } : undefined };
  });
  const monthly = (a: string, start: number) => Array.from({ length: 25 }, (_, n) => {
    const state = run.timeline.getStateAtMonth(start + n);
    return { month: monthLabel(start + n), relation: relationKind(state, a, 'hojo'),
      actor: allianceTerms(state, config, a, 'hojo'), hojo: allianceTerms(state, config, 'hojo', a) };
  });
  const changes = events.filter(i => ['relation_changed', 'alliance_formed', 'alliance_dissolved'].includes(i.kind))
    .map(i => ({ month: monthLabel(i.month_index), pair: i.roles.factions, kind: i.kind, ...i.outcome }));
  const def = worlds().national_1560;
  const layer = historyDeviations(run, def.reference, def.registry, def.traceTargets).filter(d => d.rank[0] === 3);
  const keys = matchKeys(events);
  const major = new Set(layer.map(d => d.rank[3]));
  const battles = events.filter(i => i.kind === 'battle'
    && [i.roles.attacker, i.roles.defender].sort().join() === 'takeda,uesugi');
  const mino = events.filter(i => i.region_id === 'mino' && (i.roles.actor ?? i.roles.attacker) === 'takeda');
  const oke = worlds().okehazama_world;
  const targets = assignTargets(runWithNaming(oke.world, { config, registry: oke.registry }), oke.traceTargets);
  return { point, report, facts, oke: Object.values(targets).filter(t => t.passed).length, owari: owari(point),
    front, proposals, uesugi: monthly('uesugi', monthIndex(1568, 6)), takeda: monthly('takeda', monthIndex(1570, 12)),
    changes, battles: battles.length, layer: layer.length, cluster: battles.filter(i => major.has(keys.get(i.incident_id)!)).length,
    formed: events.filter(i => i.kind === 'alliance_formed').length,
    refused: events.filter(i => i.kind === 'alliance_rejected').length,
    minoInvasion: mino.filter(i => i.kind === 'invasion_launched').length,
    minoInfiltration: mino.filter(i => i.kind === 'infiltration_started').length };
}
