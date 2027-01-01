/** 標本のうち、地図を出す前から使う部品。標本の組み立てと比較は specimens.ts（後から読む）。 */
import type { Incident, Intervention, State } from '../engine/incident/index.ts';
import { compareStr } from '../engine/incident/pycompat.ts';
import { interventionLabel } from '../engine/integration/text.ts';

export const INCIDENT_SPECIMEN_SCHEMA = 2;

export function sameOverrides(a?: Record<string, number>, b?: Record<string, number>): boolean {
  const ka = Object.keys(a ?? {});
  const kb = Object.keys(b ?? {});
  return ka.length === kb.length && ka.every((k) => a![k] === b![k]);
}

/** 手入れの表記。変更前の値は年代記の差分から引く。 */
export function describeInterventions(chronicle: Incident[], state: State, interventions: Intervention[]) {
  return interventions.map((iv) => {
    const record = chronicle.find((i) => i.kind === 'intervention' && i.month_index === iv.month_index
      && i.state_diffs.some((d) => (iv.kind === 'set_stat' ? d.path === `persons.${iv.person_id}.stats.${iv.stat}`
        : iv.kind === 'set_relation' ? d.path === 'relations'
          && String(i.roles.factions) === String([...iv.between!].sort(compareStr))
          : d.path === `${iv.target_type}s.${iv.target_id}.${iv.field}`)));
    return { monthIndex: iv.month_index, label: interventionLabel(iv, state, record?.state_diffs[0]?.before), intervention: iv };
  });
}
