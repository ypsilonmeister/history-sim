/** 表示用メタデータ。紋・色はすべて本作オリジナル。 */
import type { Layer, Outcome, StatKey } from '../engine/types';

export interface FactionMeta { name: string; short: string; main: string; accent: string }

export const FACTIONS: Record<string, FactionMeta> = {
  oda: { name: '織田', short: '織', main: '#1d1e24', accent: '#d8b24c' },
  imagawa: { name: '今川', short: '今', main: '#9e242c', accent: '#f5efe2' },
  saito: { name: '斎藤', short: '斎', main: '#244c7c', accent: '#d0d8e4' },
  matsudaira: { name: '松平', short: '松', main: '#1e6b63', accent: '#f4f1e6' },
};

export const factionName = (id: string) => FACTIONS[id]?.name ?? id;

export const REGION_NAMES: Record<string, string> = {
  owari: '清洲・尾張', mino: '稲葉山・美濃', marune: '丸根砦', washizu: '鷲津砦', otaka: '大高城',
  narumi: '鳴海城', okazaki: '岡崎城', mikawa: '西三河', kaminogo: '上之郷城', suruga: '駿河',
};
export const regionName = (id: string) => REGION_NAMES[id] ?? id;

export const kindLabel = (kind: string) =>
  ({ war: '敵対', peace: '和睦', subordinate: '従属' } as Record<string, string>)[kind] ?? kind;

export const FLAG_LABELS: Record<string, string> = {
  otaka_supplied: '大高城への兵糧入れ',
  motoyasu_independent_base: '元康の独立拠点',
  mikawa_consolidated: '西三河の平定',
  relations_broken: '松平と今川の決裂',
  moribe_battle: '森部の交戦',
  udono_sons_captured: '鵜殿の子らの捕縛',
};

export const STAT_KEYS: StatKey[] = ['leadership', 'valor', 'intellect', 'politics', 'loyalty', 'ambition'];
export const STAT_LABELS: Record<StatKey, string> = {
  leadership: '統率', valor: '武勇', intellect: '知略', politics: '政治', loyalty: '忠誠', ambition: '野望',
};

export const ROLE_LABELS: Record<string, string> = {
  head: '当主', former_head: '前当主', de_facto_leader: '実権者', castellan: '城主', lord: '城主',
  retainer: '家臣', heir: '嗣子', wife: '正室', daughter: '息女', deceased: '故人',
};

export const OUTCOME_LABELS: Record<Outcome, string> = {
  fired: '発火', vanished: '消滅', reversed: '反転', fallback: '代替',
};

export const LAYER_LABELS: Record<Layer, string> = { L0: '構造', L1: '外交', L2: '勢力', L3: '事件' };

export type Rank = 'S' | 'A' | 'B' | 'C';
export const EVENT_RANK: Record<string, Rank> = {
  'evt-1560-okehazama': 'S',
  'evt-1561-oda-matsudaira-peace': 'S',
  'evt-1561-yoshitatsu-death': 'S',
  'evt-1560-marune-washizu': 'A',
  'evt-1560-motoyasu-okazaki': 'A',
  'evt-1562-kaminogo': 'A',
  'evt-1562-morikazu-death': 'A',
  'evt-1561-moribe': 'A',
};
export const rankOf = (eventId: string): Rank => EVENT_RANK[eventId] ?? 'B';

/** 必須イベント（予兆マーカーの対象） */
export const MANDATORY = ['evt-1560-okehazama', 'evt-1561-oda-matsudaira-peace'];

/** 伝承に基づくイベント */
export const LEGEND_EVENTS = new Set(['evt-1562-kiyosu-visit']);

export const SOURCE_LABELS: Record<string, string> = {
  source: '確定', inference: '有力', model: 'モデル',
};

export const REVERSED_TEXT = '判定が反転し、史実の結果は起きなかった';
