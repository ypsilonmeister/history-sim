/** 月次判断後に対象の命令を一つだけ除く。手動対照実験の Vitest 専用。 */
import { expect, vi } from 'vitest';
import type { AnyIntent, IncidentEngine } from '../src/engine/incident/index.ts';
import * as processes from '../src/engine/incident/processes.ts';
import type { Campaign } from './horizon.ts';

function matches(i: AnyIntent, x: Campaign) {
  if (i.kind === 'infiltration') {
    return x.kind === 'infiltration' && i.actor_id === x.actor && i.target_region === x.region;
  }
  return (i.kind === undefined || i.kind === 'invasion') && !i.scheduled && x.kind === 'invasion'
    && i.attacker_id === x.actor && i.target_region === x.region;
}

export function skipOnce(engine: IncidentEngine, x: Campaign) {
  const decide = processes.evaluateDecisions;
  const spy = vi.spyOn(processes, 'evaluateDecisions').mockImplementationOnce((...args) => {
    const [intents, trace, goals] = decide(...args);
    const rest = intents.filter(i => !matches(i, x));
    expect(intents.length - rest.length).toBe(1);
    return [rest, trace, goals];
  });
  try {
    engine.stepMonth(x.month);
    expect(spy).toHaveBeenCalledTimes(1);
  } finally {
    spy.mockRestore();
  }
}
