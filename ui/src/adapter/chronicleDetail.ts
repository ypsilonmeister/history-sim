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

/** 1つの束に入れる期間。束の最初の合戦からこの月数を超えれば別の行にする。 */
const REPULSE_SPAN_MONTHS = 12;

export type ChronicleRow =
  | { type: 'incident'; incident: Incident }
  /** 撃退に終わった出兵。battles は同じ攻め手・守り手・地域の合戦（古い順）。 */
  | { type: 'repulsed'; battles: Incident[] };

/**
 * 撃退に終わった出兵の「出陣・合戦・撤退」を合戦の1行にまとめ、同じ攻めの繰り返しは1つに束ねる（Issue #307）。
 * 束は最後の合戦の位置に置く。keep が真の出来事（命名・手入れとの差など）は畳まない。
 * 束は、最初の合戦から1年を超えるか、その地域の支配が変わるか、同じ攻めが撃退以外の結果になると切る。
 */
export function foldRepulsed(entries: Incident[], keep: (i: Incident) => boolean): ChronicleRow[] {
  const repulsed = new Set(entries
    .filter((i) => i.kind === 'battle' && i.campaign_id && i.outcome.objective_outcome === 'repulsed' && !keep(i))
    .map((i) => i.campaign_id));
  const open = new Map<string, Incident[]>();
  const rows: ChronicleRow[] = [];
  const keyOf = (i: Incident) => `${i.roles.attacker}|${i.roles.defender}|${i.region_id}`;
  for (const i of entries) {
    if (i.kind === 'control_changed') {
      for (const [key, battles] of open) if (battles[0].region_id === i.region_id) open.delete(key);
    }
    const folded = !!i.campaign_id && repulsed.has(i.campaign_id) && !keep(i);
    if (folded && (i.kind === 'invasion_launched' || i.kind === 'retreat')) continue;
    if (folded && i.kind === 'battle') {
      const key = keyOf(i);
      const battles = open.get(key);
      if (battles && i.month_index - battles[0].month_index < REPULSE_SPAN_MONTHS) {
        rows.splice(rows.findIndex((r) => r.type === 'repulsed' && r.battles === battles), 1);
        battles.push(i);
        rows.push({ type: 'repulsed', battles });
      } else {
        const next = [i];
        open.set(key, next);
        rows.push({ type: 'repulsed', battles: next });
      }
      continue;
    }
    if (i.kind === 'battle') open.delete(keyOf(i));
    rows.push({ type: 'incident', incident: i });
  }
  return rows;
}
