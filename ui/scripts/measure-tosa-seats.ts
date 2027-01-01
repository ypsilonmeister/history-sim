// #430: evaluate local Tosa seats (Chosokabe Okou & Motoyama) with conserved resources from parent tosa.
// cd ui && node scripts/run-ts.mjs scripts/measure-tosa-seats.ts [--full] [--open] [--legacy] [--initial] [--shares]
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { worlds } from '../src/data/worlds.ts';
import {
  IncidentConfig, IncidentEngine, validateInvariants, RULE_VERSION, canonicalStateHash, monthIndex, type State,
} from '../src/engine/incident/index.ts';
import { runWithNaming } from '../src/engine/integration/runner.ts';
import { assignTargets } from '../src/engine/integration/trace.ts';
import { checkReferenceFacts } from '../src/engine/integration/referenceFacts.ts';
import { observe } from '../src/spine/observe.ts';
import { score } from '../src/spine/score.ts';
import { controlReversalDiagnostics } from '../src/spine/controlReversals.ts';

const baseRevision = 'cf968d5';
const base = JSON.parse(
  execFileSync('git', ['show', `${baseRevision}:data/national/world_1560.json`], { encoding: 'utf8' }),
) as State;
const def = worlds().national_1560;

const TOSA_SEATS = ['tosa_okou', 'tosa_motoyama'] as const;
const TOSA_ALL = new Set(['tosa', 'tosa_okou', 'tosa_motoyama']);
const TARGET_FACTIONS = new Set(['chosokabe', 'motoyama']);
const resources = ['population', 'kokudaka', 'garrison', 'mobilizable_troops', 'supply_stock'] as const;

const names = [
  'baseline',
  'pair-stub',
  'pair-normal-neutral',
  'pair-normal-hostile',
  'pair-normal-war',
  'parent-edge-normal-war',
] as const;
type Variant = typeof names[number];

function input(name: Variant, sharePercent = 20): State {
  const w = structuredClone(base);
  if (name === 'baseline') return w;
  const p = w.regions.tosa;
  const okou = w.regions.tosa_okou;
  const moto = w.regions.tosa_motoyama;

  for (const k of resources) {
    const n = p[k];
    if (n == null) throw Error(`${k} missing on tosa`);
    const s = Math.floor((n * sharePercent) / 100);
    okou[k] = s;
    moto[k] = s;
    p[k] = n - 2 * s;
  }
  if (p.appraised_kokudaka != null) {
    const s = Math.floor((p.appraised_kokudaka * sharePercent) / 100);
    okou.appraised_kokudaka = s;
    moto.appraised_kokudaka = s;
    p.appraised_kokudaka = p.appraised_kokudaka - 2 * s;
  }

  okou.neighbors = ['tosa_motoyama'];
  moto.neighbors = ['tosa_okou'];
  if (name === 'parent-edge-normal-war') {
    okou.neighbors.push('tosa');
    moto.neighbors.push('tosa');
    p.neighbors = [...p.neighbors, 'tosa_okou', 'tosa_motoyama'];
  }

  if (name === 'pair-normal-hostile') {
    w.relations.push({ between: ['chosokabe', 'motoyama'], kind: 'hostile' });
  } else if (name === 'pair-normal-war' || name === 'parent-edge-normal-war') {
    w.relations.push({ between: ['chosokabe', 'motoyama'], kind: 'war' });
  }

  if (name !== 'pair-stub') {
    delete w.factions.chosokabe.stub;
    delete w.factions.motoyama.stub;
  }
  validateInvariants(w);
  return w;
}

const legacy = new IncidentConfig({
  ALLIANCE_MUTUAL_MOTIVE: 0, ALLIANCE_REFUSAL_MEMORY: 0, ALLIANCE_THIRD_PARTY_DISSOLUTION: 0,
  INFILTRATION_THRESHOLD: 120, REAR_LEVY_ENABLED: 0, DEFENSE_RELIEF_ENABLED: 0, SEAT_RESIST_ENABLED: 0,
  INTRIGUE_PERSON_GATE: 0, LOYALTY_DEFEAT_BYSTANDER_RELIEF_PERCENT: 0, INFILTRATION_WAR_BONUS: 0,
  INFILTRATION_RESIST_MEMORY: 0, INFILTRATION_CONTROL_COOLDOWN_MONTHS: 0, HOSTILE_SOFTEN_MONTHS: 0,
  MUTUAL_PEACE: 0, LANDLESS_DISPERSAL_MONTHS: 0, PREPARED_RELIEF_ENABLED: 0,
  UNMOTIVATED_INVASION_PENALTY: 0, PASSAGE_REQUEST: 0, DEFENDER_SINGLE_REGION_ENABLED: 0,
  SIEGE_MONTHS: 0, SIEGE_GARRISON_RATIO: 0, NON_COMBATANT_WIFE_ENABLED: 0,
  LORD_COMMAND_CAP_PERCENT: 0, SIEGE_SUPPLY_ENABLED: 0, PEACE_HOLDS: 0,
});

const h = (x: unknown) => createHash('sha256').update(JSON.stringify(x)).digest('hex').slice(0, 16);

function run(w: State, c: number, amplitude: number, worldSeed: number) {
  const r = runWithNaming(w, {
    amplitude, worldSeed,
    config: new IncidentConfig({ PROVISIONAL_VACANCY_CLOSED: c }),
    registry: def.registry,
    captureEveryMonth: true,
  });
  if (r.abortedOnInvariantViolation || r.invariantViolations.length) {
    throw Error(JSON.stringify(r.invariantViolations));
  }
  const facts = checkReferenceFacts(r.chronicle, def.reference, (m) => r.timeline.getStateAtMonth(m));
  const o = observe(r, assignTargets(r, def.traceTargets), facts, def.traceTargets);
  const s = score(o);
  const v = controlReversalDiagnostics(o, Object.keys(w.regions), s.rows.flatMap((row) => row.signals));
  const tosaEvents = r.chronicle
    .filter((x) =>
      Object.values(x.roles).some((val) => typeof val === 'string' && TARGET_FACTIONS.has(val))
      || (x.region_id != null && TOSA_ALL.has(x.region_id)),
    )
    .map((x) => ({ m: x.month_index, k: x.kind, r: x.region_id, roles: x.roles }));

  return {
    r,
    metrics: {
      summary: s.summary,
      passed: s.rows.filter((x) => x.status === '合格（発生）').map((x) => x.id),
      reversals: v.returns,
      short: v.shortReturns,
      events: r.chronicle.length,
      hash: canonicalStateHash(r.state).slice(0, 16),
      finalTosa: {
        tosa: r.state.regions.tosa.controller,
        tosa_okou: r.state.regions.tosa_okou.controller,
        tosa_motoyama: r.state.regions.tosa_motoyama.controller,
        chosokabe: {
          exists: r.state.factions.chosokabe.exists,
          head: r.state.factions.chosokabe.head,
          held: Object.keys(r.state.regions).filter((k) => r.state.regions[k].controller === 'chosokabe'),
        },
        motoyama: {
          exists: r.state.factions.motoyama.exists,
          head: r.state.factions.motoyama.head,
          held: Object.keys(r.state.regions).filter((k) => r.state.regions[k].controller === 'motoyama'),
        },
      },
      tosaEventCount: tosaEvents.length,
      tosaEventsSample: tosaEvents.slice(0, 25),
    },
  };
}

export function main(args: string[]) {
  if (args.includes('--ceiling')) {
    // Diagnostic only (non-conservative): verify the exact popCeiling needed for a 1-region seat to reach MIN_INVASION_TROOPS=200.
    for (const pop of [2000, 5000, 5320, 5330, 6000]) {
      const w = input('pair-normal-war', 20);
      for (const rid of TOSA_SEATS) {
        w.regions[rid].population = pop;
        w.regions[rid].kokudaka = Math.floor(pop * 0.3);
        w.regions[rid].garrison = Math.floor(pop * 0.05);
        w.regions[rid].mobilizable_troops = Math.floor(pop * 0.05);
        w.regions[rid].supply_stock = 200;
      }
      validateInvariants(w);
      const e = new IncidentEngine(w, { amplitude: 0, worldSeed: 0 });
      const evaluations: unknown[] = [];
      e.ctx.invasionDecisionProbe = (x) => {
        if (TARGET_FACTIONS.has(x.attacker)) evaluations.push(x);
      };
      e.stepMonth(monthIndex(1560, 5));
      console.log(JSON.stringify({
        pop,
        mobilizable: e.state.regions.tosa_okou.mobilizable_troops,
        garrison: e.state.regions.tosa_okou.garrison,
        maintainable: e.state.factions.chosokabe.maintainable_troops,
        decisions: e.decisionLog[0]?.factions.filter((x) => TARGET_FACTIONS.has(x.faction)),
        evalCount: evaluations.length,
        evalSample: evaluations.slice(0, 2),
      }));
    }
    return;
  }

  if (args.includes('--shares')) {
    for (const variant of ['pair-normal-neutral', 'pair-normal-hostile', 'pair-normal-war'] as const) {
      for (const sharePercent of [5, 10, 15, 20, 25, 30, 40]) {
        const w = input(variant, sharePercent);
        const e = new IncidentEngine(w, { amplitude: 0, worldSeed: 0 });
        const evaluations: unknown[] = [];
        e.ctx.invasionDecisionProbe = (x) => {
          if (TARGET_FACTIONS.has(x.attacker)) evaluations.push(x);
        };
        e.stepMonth(monthIndex(1560, 5));
        console.log(JSON.stringify({
          variant, sharePercent,
          maintainable: {
            chosokabe: e.state.factions.chosokabe.maintainable_troops,
            motoyama: e.state.factions.motoyama.maintainable_troops,
          },
          decisions: e.decisionLog[0]?.factions.filter((x) => TARGET_FACTIONS.has(x.faction)),
          evaluations,
        }));
      }
    }
    return;
  }

  if (args.includes('--initial')) {
    for (const name of names) {
      const w = input(name);
      const e = new IncidentEngine(w, { amplitude: 0, worldSeed: 0 });
      const evaluations: unknown[] = [];
      e.ctx.invasionDecisionProbe = (x) => {
        if (TARGET_FACTIONS.has(x.attacker) || (x.target != null && TOSA_ALL.has(x.target))) {
          evaluations.push(x);
        }
      };
      e.stepMonth(monthIndex(1560, 5));
      console.log(JSON.stringify({
        name,
        maintainable: {
          chosokabe: e.state.factions.chosokabe.maintainable_troops,
          motoyama: e.state.factions.motoyama.maintainable_troops,
        },
        decisions: e.decisionLog[0]?.factions.filter((x) => TARGET_FACTIONS.has(x.faction) || x.faction === 'miyoshi'),
        evaluations,
      }));
    }
    return;
  }

  if (args.includes('--legacy')) {
    for (const name of names) {
      const w = input(name);
      const e = new IncidentEngine(w, { amplitude: 0, worldSeed: 0, config: legacy });
      e.run();
      console.log(JSON.stringify({
        name,
        signature: [h(e.chronicle), h(e.decisionLog), canonicalStateHash(e.state).slice(0, 16)].join(':'),
        events: e.chronicle.length,
      }));
    }
    return;
  }

  const c = args.includes('--open') ? 0 : 1;
  const conditions: [number, number][] = args.includes('--full')
    ? [[0, 0], [20, 0], [20, 7], [20, 19]]
    : [[0, 0]];

  for (const [amplitude, seed] of conditions) {
    const before = run(input('baseline'), c, amplitude, seed);
    for (const name of names) {
      const result = name === 'baseline' ? before : run(input(name), c, amplitude, seed);
      const a = before.r;
      const b = result.r;
      const outsideDiff: Record<string, number> = {};
      const tosaControl: Record<string, Record<string, number>> = {
        tosa: {}, tosa_okou: {}, tosa_motoyama: {},
      };
      let outsideAlive = 0;
      let outsideHead = 0;
      for (let m = a.first; m <= a.last; m++) {
        for (const k of Object.keys(base.regions)) {
          const ca = a.seriesStates[m].regions[k].controller;
          const cb = b.seriesStates[m].regions[k].controller;
          if (TOSA_ALL.has(k)) {
            const v = cb ?? 'none';
            tosaControl[k][v] = (tosaControl[k][v] ?? 0) + 1;
          } else if (ca !== cb) {
            outsideDiff[k] = (outsideDiff[k] ?? 0) + 1;
          }
        }
        for (const k of Object.keys(base.persons)) {
          const pf = base.persons[k].faction;
          if ((pf === null || !TARGET_FACTIONS.has(pf)) && a.seriesStates[m].persons[k].alive !== b.seriesStates[m].persons[k].alive) {
            outsideAlive++;
          }
        }
        for (const k of Object.keys(base.factions)) {
          if (!TARGET_FACTIONS.has(k) && a.seriesStates[m].factions[k].head !== b.seriesStates[m].factions[k].head) {
            outsideHead++;
          }
        }
      }
      const reasons: Record<string, Record<string, number>> = { chosokabe: {}, motoyama: {} };
      for (const m of b.decisionLog) {
        for (const f of m.factions) {
          if (TARGET_FACTIONS.has(f.faction)) {
            const k = f.reason ?? 'unreported';
            reasons[f.faction][k] = (reasons[f.faction][k] ?? 0) + 1;
          }
        }
      }
      const samePassed = JSON.stringify(before.metrics.passed) === JSON.stringify(result.metrics.passed);
      console.log(JSON.stringify({
        baseRevision, version: RULE_VERSION, c, amplitude, seed, name,
        samePassed,
        summary: result.metrics.summary,
        reversals: result.metrics.reversals,
        short: result.metrics.short,
        events: result.metrics.events,
        outsideRegionalMonthDiff: Object.values(outsideDiff).reduce((x, y) => x + y, 0),
        outsideDiff,
        outsideAlive,
        outsideHead,
        tosaControl,
        reasons,
        finalTosa: result.metrics.finalTosa,
        tosaEventCount: result.metrics.tosaEventCount,
        tosaEventsSample: result.metrics.tosaEventsSample.slice(0, 12),
      }));
    }
  }
}
