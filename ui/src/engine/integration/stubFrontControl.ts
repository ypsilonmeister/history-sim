import { monthIndex, type IncidentEngine } from '../incident/index.ts';

const west = ['mikawa', 'owari', 'mino'];
const end = monthIndex(1562, 12);
type Route = { month: number; origin: string; target: string };

export function observeStubFront(engine: IncidentEngine) {
  const stubFrontRejections: Route[] = [];
  engine.ctx.stubFrontRejectionProbe = (month, attacker, origin, target) => {
    if (month <= end && attacker === 'takeda' && west.includes(target)) {
      stubFrontRejections.push({ month, origin, target });
    }
  };
  return () => ({
    stubFrontRejections,
    westLaunches: engine.chronicle.flatMap((incident): Route[] => {
      const { month_index: month, region_id: target } = incident;
      if (month > end || incident.kind !== 'invasion_launched' || incident.roles.attacker !== 'takeda'
        || target === null || !west.includes(target)) return [];
      const { origin } = incident.pre_state_ref;
      if (typeof origin !== 'string' || !origin) throw new Error(`Missing origin for ${incident.incident_id}`);
      return [{ month, origin, target }];
    }),
  });
}

type Run = ReturnType<ReturnType<typeof observeStubFront>> & { seed: number; held: string[] };

export function compareStubFrontControl(normal: Run[], control: Run[]) {
  const seeds = Array.from({ length: 20 }, (_, seed) => seed);
  for (const runs of [normal, control]) {
    if (runs.length !== seeds.length || !seeds.every(seed => runs.some(run => run.seed === seed))) {
      throw new Error('Expected exactly one run per seed 0–19');
    }
    for (const run of runs) {
      for (const routes of [run.westLaunches, run.stubFrontRejections]) {
        if (!Array.isArray(routes) || routes.some(({ month, origin, target }) =>
          !Number.isSafeInteger(month) || month > end || typeof origin !== 'string' || !origin || !west.includes(target))) {
          throw new Error(`Invalid route observations for seed ${run.seed}`);
        }
      }
    }
  }
  const same = (a: Route, b: Route) => a.month === b.month && a.origin === b.origin && a.target === b.target;
  return seeds.map(seed => {
    const { westLaunches, stubFrontRejections } = normal.find(run => run.seed === seed)!;
    const { held, westLaunches: controlLaunches } = control.find(run => run.seed === seed)!;
    const matches = controlLaunches.filter(launch => stubFrontRejections.some(rejection => same(launch, rejection))
      && !westLaunches.some(normalLaunch => same(launch, normalLaunch)));
    return { seed, held, matches, controlLaunches, stubFrontRejections,
      passed: held.some(region => west.includes(region)) && matches.length > 0 };
  });
}
