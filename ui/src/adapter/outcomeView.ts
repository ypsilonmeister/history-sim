/**
 * 手入れで「当主・家・支配」がどう変わったかの要約（React に依存しない）。
 * 出来事の列ではなく同じ月の盤面どうしを比べるので、時期がずれただけの違いは残らない。
 */
import type { Incident, Intervention, State } from '../engine/incident/index.ts';
import type { ChronicleDiff } from '../engine/integration/compare.ts';
import { factionFullLabel, personLabel, regionLabel } from '../engine/integration/text.ts';

/** 名跡継承で勢力名が変わるので、比べる月も受け取る。 */
export type OutcomeState = Pick<State, 'factions' | 'persons' | 'regions' | 'lineage'> & { current_month?: number | null };

export interface OutcomeSummary {
  /** 当主の違いと、家の存続・断絶。 */
  houses: string[];
  /** 家ごとの支配の違い。 */
  lands: string[];
  /** 人物の生死の違い。 */
  people: string[];
}

export const isSameOutcome = (s: OutcomeSummary) => !s.houses.length && !s.lands.length && !s.people.length;

const NAMED_REGIONS = 4;
const regionNames = (ids: string[]) => {
  const head = ids.slice(0, NAMED_REGIONS).map(regionLabel).join('・');
  return ids.length > NAMED_REGIONS ? `${head} ほか${ids.length - NAMED_REGIONS}` : head;
};

/** 手を入れた人物・勢力・地域。要約の先頭に出す。 */
function focusOf(base: OutcomeState, interventions: readonly Intervention[]) {
  const persons = new Set<string>();
  const factions = new Set<string>();
  const add = (faction: string | null | undefined) => { if (faction) factions.add(faction); };
  for (const iv of interventions) {
    if (iv.person_id) {
      persons.add(iv.person_id);
      add(base.persons[iv.person_id]?.faction);
    }
    iv.between?.forEach(add);
    if (iv.target_type === 'faction') add(iv.target_id);
    if (iv.target_type === 'region' && iv.target_id) add(base.regions[iv.target_id]?.controller);
  }
  return { persons, factions };
}

/** 重みの大きい順。同じ重みは元の並びを保つ。 */
const ranked = <T>(rows: { weight: number; value: T }[]) =>
  [...rows].sort((a, b) => b.weight - a.weight).map((r) => r.value);

export function summarizeOutcome(
  base: OutcomeState, now: OutcomeState, interventions: readonly Intervention[],
): OutcomeSummary {
  const focus = focusOf(base, interventions);
  const factionIds = [...new Set([...Object.keys(base.factions), ...Object.keys(now.factions)])];
  const name = (id: string) => factionFullLabel(id, id in now.factions ? now : base);

  const held = (state: OutcomeState) => {
    const out = new Map<string, string[]>();
    for (const [region, { controller }] of Object.entries(state.regions)) {
      if (!controller) continue;
      const list = out.get(controller);
      if (list) list.push(region);
      else out.set(controller, [region]);
    }
    return out;
  };
  const before = held(base);
  const after = held(now);
  /** 支配する地域が多い家ほど先に出す。 */
  const size = (id: string) => Math.max(before.get(id)?.length ?? 0, after.get(id)?.length ?? 0);
  const weight = (id: string) => (focus.factions.has(id) ? 1000 : 0) + size(id);

  const houses: { weight: number; value: string }[] = [];
  const lands: { weight: number; value: string }[] = [];
  for (const id of factionIds) {
    const was = base.factions[id];
    const is = now.factions[id];
    const lived = was?.exists === true;
    const lives = is?.exists === true;
    if (lived !== lives) {
      const text = lives
        ? (was ? `${name(id)}が存続（手を入れなければ断絶）` : `${name(id)}が新しく立つ（手を入れなければ現れない）`)
        : (is ? `${name(id)}が断絶（手を入れなければ存続）` : `${name(id)}は現れない（手を入れなければ立つ）`);
      // 家そのものの有無は、当主の交代より先に出す
      houses.push({ weight: weight(id) + 500, value: text });
    } else if (lived && lives && was.head !== is.head) {
      const who = (state: OutcomeState, head: string | null) => (head ? personLabel(state, head) : '不在');
      houses.push({ weight: weight(id), value: `${name(id)}の当主が${who(now, is.head)}（手を入れなければ${who(base, was.head)}）` });
    }

    const had = before.get(id) ?? [];
    const has = after.get(id) ?? [];
    const gained = has.filter((r) => !had.includes(r));
    const lost = had.filter((r) => !has.includes(r));
    if (gained.length || lost.length) {
      const parts = [
        `${name(id)}の支配 ${has.length}（手を入れなければ ${had.length}）`,
        gained.length ? `持つ: ${regionNames(gained)}` : '',
        lost.length ? `持たない: ${regionNames(lost)}` : '',
      ];
      lands.push({ weight: (focus.factions.has(id) ? 1000 : 0) + gained.length + lost.length, value: parts.filter(Boolean).join('｜') });
    }
  }

  /** どちらかの世界で当主の人物。 */
  const heads = new Set([...Object.values(base.factions), ...Object.values(now.factions)].map((f) => f.head));
  const people: { weight: number; value: string }[] = [];
  for (const [id, is] of Object.entries(now.persons)) {
    const was = base.persons[id];
    // 片方の世界にしかいない人物（生まれなかった子）は、生死の違いに数えない
    if (!was || was.alive === is.alive) continue;
    const faction = is.faction ?? was.faction;
    people.push({
      weight: (focus.persons.has(id) ? 1000 : 0) + (heads.has(id) ? 500 : 0) + (faction ? size(faction) : 0),
      value: `${personLabel(now, id)}が${is.alive ? '生存（手を入れなければ死亡）' : '死亡（手を入れなければ生存）'}`,
    });
  }

  return { houses: ranked(houses), lands: ranked(lands), people: ranked(people) };
}

export interface FoldedDiff extends ChronicleDiff {
  /** 時期がずれただけで、同じ顔ぶれ・場所の出来事の組の数。 */
  shifted: number;
}

const signature = (i: Incident) => JSON.stringify([i.kind, i.region_id ?? null, Object.entries(i.roles).sort()]);

/** 「起きなくなった」と「起きるようになった」が時期違いの同じ出来事なら、1組にまとめて畳む。 */
export function foldMonthShifts({ added, removed, changed }: ChronicleDiff): FoldedDiff {
  const waiting = new Map<string, Incident[]>();
  for (const i of removed) {
    const key = signature(i);
    const list = waiting.get(key);
    if (list) list.push(i);
    else waiting.set(key, [i]);
  }
  const paired = new Set<Incident>();
  let shifted = 0;
  const rest = added.filter((i) => {
    const other = waiting.get(signature(i))?.shift();
    if (!other) return true;
    paired.add(other);
    shifted += 1;
    return false;
  });
  return { added: rest, removed: removed.filter((i) => !paired.has(i)), changed, shifted };
}
