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
