/** 年代記の「ログ詳細」の振り分け。表示だけを絞り、出来事の記録は変えない。 */
import type { Incident } from '../engine/incident/index.ts';

/** 詳細オフでは常に出さない kind（結果を生まなかった試み・途中経過・内部の記録）。 */
export const DETAIL_ONLY_KINDS: ReadonlySet<string> = new Set([
  'intent_rejected', 'alliance_rejected', 'defection_failed', 'intrigue_failed',
  'infiltration_started', 'infiltration_progressed', 'infiltration_stalled', 'infiltration_aborted',
  'infiltration_retargeted', 'loyalty_wavered', 'conflict_resolved', 'birth_cancelled',
]);

/** 勢力間関係が変わったときだけ詳細オフでも出す kind。 */
export const EXPOSURE_KINDS: ReadonlySet<string> = new Set(['intrigue_exposed', 'infiltration_exposed']);

export const isDetailOnly = (incident: Incident) => DETAIL_ONLY_KINDS.has(incident.kind)
  || (EXPOSURE_KINDS.has(incident.kind) && !incident.state_diffs.some((d) => d.path === 'relations'));

export const chronicleEntries = (chronicle: Incident[], detail: boolean) =>
  (detail ? chronicle : chronicle.filter((i) => !isDetailOnly(i)));
