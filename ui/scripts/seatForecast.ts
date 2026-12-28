import type { ConfigValues, State } from '../src/engine/incident/index.ts';
import { seatOf } from '../src/engine/incident/relations.ts';

// §11-106 の完了時判定を、判断時の情報だけで評価する。
export function seatForecast(state: State, cfg: ConfigValues, actor: string, region: string, index: number) {
  let seat = false, resists = false;
  const r = state.regions[region];
  const f = r.controller && state.factions[r.controller];
  if (f && seatOf(f) === region) {
    seat = true;
    const h = f.head && state.persons[f.head];
    resists = !!(cfg.SEAT_RESIST_ENABLED && r.occupier === null && h && h.alive && !h.minor
      && h.stats.leadership + h.stats.politics >= 100 && !(state.seat_wins ?? []).some(w =>
        w.actor === actor && w.other === r.controller && w.region === region && index - w.month_index <= cfg.REASON_WINDOW_MONTHS));
  }
  return { seat, resists };
}
