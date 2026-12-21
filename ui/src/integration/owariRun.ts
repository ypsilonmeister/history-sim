import world from '@data/owari/world_1552.json';
import { IncidentEngine, IncidentConfig, type ConfigValues, type State } from '../engine/incident/index.ts';

export const initial = world as unknown as State;

export function owariRunner(options: Partial<ConfigValues> = {}) {
  return (s = initial, worldSeed = 0, enabled = 1, amplitude = 0) => {
    const config = new IncidentConfig({ ...options, LORD_KILL_ENABLED: enabled });
    const e = new IncidentEngine(s, { worldSeed, amplitude, config });
    return { state: e.run(), events: e.chronicle };
  };
}
