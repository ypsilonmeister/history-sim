/** #503: 独立地の選択。旧本部は地理の記憶であり、旧管区や所属兵の移動権ではない。 */
import type { State, TheaterCorps } from './types.ts';
import { compareTuple, sortedKeys } from './pycompat.ts';

type CorpsTable = Record<string, TheaterCorps>;

/** 家督・実権の不連続による月末解散時に残った、同じ家臣と未占領の同じ本部だけ。
 * 安定した成人当主による通常の配置換えは旧指揮の主張にしない。次の月末で失効。 */
export function rememberReleasedHqs(s: State, prev: CorpsTable, next: CorpsTable, month: number): void {
  const held = Object.values(next);
  const released: NonNullable<State['released_corps_hqs']> = {};
  // 同月の再同期は失効の時計を進めない。新しい指揮・占領があれば旧記録を失う。
  for (const [pid, r] of Object.entries(s.released_corps_hqs ?? {})) {
    const area = s.regions[r.hq];
    if (r.released_month === month && s.persons[pid]?.alive && s.persons[pid].faction === r.faction
      && area?.controller === r.faction && area.occupier === null
      && !held.some(n => n.commander === pid || n.regions.includes(r.hq))) released[pid] = r;
  }
  for (const c of Object.values(prev)) {
    const p = s.persons[c.commander], r = s.regions[c.hq], f = s.factions[c.faction];
    const authorityDisrupted = f && (f.head === null || s.persons[f.head]?.minor || f.status === 'regency'
      || f.head_changed_month === month || f.authority_transferred_month === month);
    if (!authorityDisrupted || !p?.alive || p.faction !== c.faction || !s.factions[c.faction]?.exists
      || !r || r.controller !== c.faction || r.occupier !== null
      || held.some(n => n.commander === c.commander || n.regions.includes(c.hq))) continue;
    released[c.commander] = { faction: c.faction, hq: c.hq, released_month: month };
  }
  if (Object.keys(released).length) s.released_corps_hqs = released;
  else delete s.released_corps_hqs;
}

/** 所属・支配が一旦切れたら、同月に復帰しても以前の本部は復活しない。 */
export function forgetReleasedHqs(s: State, field: 'person' | 'region', id: string): void {
  const records = s.released_corps_hqs;
  if (!records) return;
  for (const [pid, x] of Object.entries(records)) {
    if ((field === 'person' ? pid : x.hq) === id) delete records[pid];
  }
  if (!Object.keys(records).length) delete s.released_corps_hqs;
}

/** 現在使える自領が二つ以上必要。現在の本領→本拠→従来の石高最大の順に中央を保護。 */
export function independenceSites(s: State, fid: string, pid: string, month: number) {
  const free = sortedKeys(s.regions).filter(id => s.regions[id].controller === fid && s.regions[id].occupier === null);
  const f = s.factions[fid];
  if (!f || free.length < 2) return { capital: null, site: null };
  const richest = (a: string, b: string) => compareTuple([-s.regions[a].kokudaka, a], [-s.regions[b].kokudaka, b]);
  const capital = [f.seat_region, f.home_region].find(id => id != null && free.includes(id)) ?? [...free].sort(richest)[0];
  const candidates = free.filter(id => id !== capital);
  const rank = (id: string) => [-s.regions[id].garrison, -s.regions[id].kokudaka, id];
  const order = (a: string, b: string) => compareTuple(rank(a), rank(b));
  const old = s.released_corps_hqs?.[pid];
  if (old && old.faction === fid && s.persons[pid]?.faction === fid && month - old.released_month === 1
    && candidates.includes(old.hq) && !Object.values(s.theater_corps ?? {}).some(c => c.regions.includes(old.hq))) {
    return { capital, site: old.hq };
  }
  // resource_holder は収益権であり拠点ではない。複数の確認済み拠点には既存の順位を適用する。
  const bases = candidates.filter(id => s.regions[id].resource_bases?.includes(pid));
  return { capital, site: (bases.length ? bases : candidates).sort(order)[0] };
}
