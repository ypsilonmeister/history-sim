/** 年代記・標本・ダイジェストで共通に使う日本語の表記。 */
import type { Incident, Intervention, State, StateDiff } from '../incident/index.ts';

const REGIONS: Record<string, string> = { suruga: '駿河', mikawa: '三河', owari: '尾張', mino: '美濃' };
const FACTION_NAMES: Record<string, string> = { oda: '織田', imagawa: '今川', saito: '斎藤', matsudaira: '松平' };

export const regionLabel = (id: string | null | undefined) => (id ? REGIONS[id] ?? id : '所在不明');
export const factionLabel = (id: string | null | undefined) => (id ? FACTION_NAMES[id] ?? id : 'なし');
export const personLabel = (state: Pick<State, 'persons'>, id: string | null | undefined) =>
  (id ? state.persons[id]?.name ?? id : '不明');

export const monthLabel = (index: number) => `${Math.floor((index - 1) / 12)}-${String(((index - 1) % 12) + 1).padStart(2, '0')}`;

export const KIND_LABELS: Record<string, string> = {
  battle: '合戦', person_died: '死亡', faction_extinct: '勢力断絶', control_changed: '支配変化',
  invasion_launched: '出陣', retreat: '撤退', succession: '継承', supply_exhausted: '兵站切れ',
  intervention: '手入れ', intent_rejected: '出陣見送り', conflict_resolved: '作戦競合の解消',
  person_born: '誕生', birth_cancelled: '出生の取り消し',
};

export const OUTCOME_LABELS: Record<string, string> = {
  attacker_victory: '攻撃側の勝利', defender_victory: '守備側の勝利', stalemate: '引き分け',
};

export const REASON_LABELS: Record<string, string> = {
  battle: '戦死', wipeout: '全滅に伴う戦死', intervention: '手入れによる死亡',
};

export const STAT_LABELS: Record<string, string> = {
  ambition: '野心', leadership: '統率', valor: '武勇', intellect: '知略', politics: '政治', loyalty: '忠誠',
};

export const FIELD_LABELS: Record<string, string> = {
  population: '人口', kokudaka: '石高', devastation: '荒廃', garrison: '守備兵', mobilizable_troops: '動員可能兵',
  supply_stock: '備蓄兵糧', treasury_supply: '蔵の兵糧', maintainable_troops: '維持可能兵', exhaustion: '疲弊',
  troops_active: '作戦兵力', supply_carried: '携行兵糧',
};

/** 1件の出来事の要約（命名を使わない生成名）。 */
export function incidentTitle(incident: Incident, state: Pick<State, 'persons'>): string {
  const { kind, roles, outcome } = incident;
  const region = regionLabel(incident.region_id);
  switch (kind) {
    case 'battle':
      return `${region}の合戦（${factionLabel(roles.attacker)}対${factionLabel(roles.defender)}・${OUTCOME_LABELS[String(outcome.battle_outcome)] ?? '結果不明'}${
        typeof outcome.attacker_losses === 'number' ? `・損害 ${outcome.attacker_losses}/${outcome.defender_losses}` : ''}）`;
    case 'person_died':
      return `${personLabel(state, roles.person)}の${REASON_LABELS[String(outcome.reason)] ?? '死亡'}`;
    case 'faction_extinct':
      return `${factionLabel(roles.faction)}家の断絶`;
    case 'control_changed':
      return `${region}の支配変化${incident.state_diffs.filter((d) => d.path.endsWith('.controller'))
        .map((d) => `（${factionLabel(d.before as string | null)}→${factionLabel(d.after as string | null)}）`).join('')}`;
    case 'invasion_launched':
      return `${factionLabel(roles.attacker)}が${region}へ出陣`;
    case 'retreat':
      return `${factionLabel(roles.attacker)}の撤退（${region}）`;
    case 'succession':
      return `${factionLabel(roles.faction)}家の継承: ${personLabel(state, roles.successor)}`;
    case 'supply_exhausted':
      return `${factionLabel(roles.attacker)}の兵站切れ`;
    default:
      return `${KIND_LABELS[kind] ?? kind}${incident.region_id ? `（${region}）` : ''}`;
  }
}

/** 手入れの記録（state_diffs）の表記。path は「区分.対象.項目」。 */
export function diffLabel({ path, before, after }: StateDiff, state: Pick<State, 'persons'>): string {
  const parts = path.split('.');
  const [section, id] = parts;
  const field = parts[parts.length - 1];
  const target = section === 'persons' ? personLabel(state, id) : section === 'regions' ? regionLabel(id)
    : section === 'factions' ? `${factionLabel(id)}家` : `作戦 ${id}`;
  return `${target} ${STAT_LABELS[field] ?? FIELD_LABELS[field] ?? field} ${before} → ${after}`;
}

/** 手入れ1件の表記。before があれば変更前後を併記する。 */
export function interventionLabel(
  iv: Intervention, state: Pick<State, 'persons'>, before?: unknown,
): string {
  const change = (value: unknown) => (before === undefined ? `→ ${value}` : `${before} → ${value}`);
  if (iv.kind === 'kill_person') return `${monthLabel(iv.month_index)} 投入: ${personLabel(state, iv.person_id)}を死亡させる`;
  if (iv.kind === 'set_stat') {
    return `${monthLabel(iv.month_index)} 投入: ${personLabel(state, iv.person_id)} ${STAT_LABELS[iv.stat!] ?? iv.stat}(${iv.stat}) ${change(iv.value)}`;
  }
  const target = iv.target_type === 'region' ? regionLabel(iv.target_id)
    : iv.target_type === 'faction' ? `${factionLabel(iv.target_id)}家` : `作戦 ${iv.target_id}`;
  return `${monthLabel(iv.month_index)} 投入: ${target} ${FIELD_LABELS[iv.field!] ?? iv.field} ${change(iv.value)}`;
}

type Named = { persons: Record<string, { name?: string }> };

/** 命名の差分1件を「項目: 期待=… / 実測=…」にする。項目は期待値の形から決める。 */
export function formatDiff(expected: unknown, observed: unknown, state: Named): string {
  const word = (v: unknown) => {
    const s = String(v);
    return OUTCOME_LABELS[s] ?? state.persons[s]?.name ?? FACTION_NAMES[s] ?? REGIONS[s] ?? s;
  };
  const e = expected as any;
  const o = observed as any;
  if (e?.target_person) {
    const actual = o === 'alive' || o === 'no_death_record' ? '生存'
      : Array.isArray(o) ? o.map((d) => `${REASON_LABELS[d.reason] ?? d.reason}（別の経緯）`).join('、') : word(o);
    return `結果: 期待=${word(e.target_person)}の戦死 / 実測=${actual}`;
  }
  if (e?.exact_regions) return `場所: 期待=${e.exact_regions.map(word).join('・')} / 実測=${(o as unknown[]).map(word).join('・')}`;
  if (e?.start_month_index !== undefined) {
    return `時期: 期待=${monthLabel(e.start_month_index)}〜${monthLabel(e.end_month_index)} / 実測=${
      typeof o?.month_index === 'number' ? monthLabel(o.month_index) : '不明'}`;
  }
  if (e?.persons_alive) return '前提: 期待=当事者が生存し敵対している / 実測=満たしていない';
  const label = OUTCOME_LABELS[String(e)] ? '勝敗' : state.persons[String(e)] ? '指揮官' : '当事者';
  return `${label}: 期待=${word(e)} / 実測=${word(o)}`;
}
