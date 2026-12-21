import type { Intervention } from '../engine/incident/index.ts';
import { compareStr } from '../engine/incident/pycompat.ts';

function slot(iv: Intervention) {
  if (iv.kind === 'set_relation') {
    return JSON.stringify([iv.month_index, iv.kind, [...(iv.between ?? [])].sort(compareStr)]);
  }
  return [iv.month_index, iv.kind, iv.person_id, iv.stat, iv.target_type, iv.target_id, iv.field].join('|');
}

/** 同じ月の同じ対象への手入れは最新の値で上書きする。 */
export function upsertIntervention(previous: readonly Intervention[], iv: Intervention): Intervention[] {
  const key = slot(iv);
  return [...previous.filter((x) => slot(x) !== key), iv].sort((a, b) => a.month_index - b.month_index);
}
