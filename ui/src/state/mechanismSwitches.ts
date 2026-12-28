/** 設定モーダルから切り替える実験機構の一覧（Issue #242）。
 * 対象は既定がすべて 0（現行挙動）のキーに限る。ここに無いキーは UI から触らない。 */
import type { IncidentSettings } from './specimens.ts';

export interface MechanismSwitch {
  key: string;
  label: string;
  kind: 'flag' | 'number';
  group: string;
  /** 測定で使った代表値（数値入力の初期ヒントにだけ使う）。 */
  measured?: number;
  /** 数値入力の上限（エンジンが受け付ける最大値）。 */
  max?: number;
  note: string;
}

export const MECHANISM_SWITCHES: MechanismSwitch[] = [
  { key: 'STRATEGIC_GOAL_ENABLED', label: '目標維持（段階3a）', kind: 'flag', group: '戦略と観測', note: '全国 7/13・信長が生存。尾張 S-1 は悪化（#238）' },
  { key: 'MEANS_COMPARISON_ENABLED', label: '手段の比較と排他化（段階3b）', kind: 'flag', group: '戦略と観測', note: '目標に関係する手段を評価点で比べ、月1件に絞る（#248）' },
  { key: 'MEANS_FAILURE_POINTS', label: '手段の失敗補正（点）', kind: 'number', group: '戦略と観測', measured: 50, note: '比較が有効なときだけ効く。測定値 50（#248）' },
  { key: 'INVASION_MEMORY_MONTHS', label: '守備の観測更新（か月）', kind: 'number', group: '戦略と観測', measured: 12, note: '12 か月で全国 5/13（#238・#234）' },
  { key: 'INVASION_ODDS_ENABLED', label: '両側の見積もり', kind: 'flag', group: '戦略と観測', note: '侵攻の勝算に守備側の動員・守将と攻撃側の指揮官を入れる。水準の補正 14 と組で使う。その組で全国 4/13・尾張は保つ（#71）' },
  { key: 'INVASION_ODDS_LEVEL', label: '両側の見積もりの水準の補正（点）', kind: 'number', group: '戦略と観測', measured: 14, note: '両側の見積もりが有効なときだけ効く。測定値 14（#71）' },
  { key: 'FRONT_CONTINUITY_PENALTY', label: '戦線継続の重み', kind: 'number', group: '戦略と観測', measured: 20, note: '背骨は保つが尾張 B5 が早まる（#225）' },
  { key: 'TARGET_RESOURCE_WEIGHT', label: '層B 資源の重み', kind: 'number', group: '目標の選定', measured: 25, note: '25 で全国 3/12（#222）' },
  { key: 'TARGET_ATTRITION_WEIGHT', label: '層B 損耗の重み', kind: 'number', group: '目標の選定', measured: 25, note: '25 で全国 4/12（#222）' },
  { key: 'SNOW_CLOSURE_ENABLED', label: '豪雪の辺閉鎖', kind: 'flag', group: '環境と家', note: '登録済みの辺は越前〜北近江のみ。全国 5/12（#223）' },
  { key: 'WAR_STALEMATE_MONTHS', label: '停戦までの期間（か月）', kind: 'number', group: '関係と外交', measured: 36, note: '膠着・非接触による停戦と崩壊時の終戦（§11-112）' },
  { key: 'FRONT_SUPPRESSION_RECENT_MONTHS', label: '前線抑制の出兵履歴（か月）', kind: 'number', group: '関係と外交', measured: 12, note: '古い終了作戦と占領された自領の奪還を除外（§11-112）' },
  { key: 'HOSTILE_SOFTEN_MONTHS', label: '敵対の冷却期間（か月）', kind: 'number', group: '関係と外交', measured: 36, note: '双方に共通の強敵がいる場合は半減（§11-112）' },
  { key: 'ALLIANCE_BREAK_ENABLED', label: '盟約の破棄', kind: 'flag', group: '関係と外交', note: '同盟の点を引いても閾値を越える出陣で同盟を破る（§11-79）' },
  { key: 'LANDLESS_LOYALTY_DECAY', label: '無領の家臣の離散（忠誠/月）', kind: 'number', group: '関係と外交', measured: 2, note: '測定値 2（§11-79）' },
  { key: 'LANDLESS_DISPERSAL_MONTHS', label: '無領勢力の離散（か月）', kind: 'number', group: '関係と外交', measured: 36, note: '測定値 36（§11-79）' },
  { key: 'RELATION_GATE', label: '関係ゲート（§11-71）', kind: 'flag', group: '関係と外交', note: '測定のうえ採用見送り' },
  { key: 'INTRIGUE_PERSON_GATE', label: '人物調略の門（0〜4）', kind: 'number', group: '関係と外交', measured: 2, max: 4, note: '0:なし / 1:隣接 / 2:敵対・交戦 / 3:隣接または敵対 / 4:隣接かつ敵対' },
  { key: 'UNMOTIVATED_INVASION_PENALTY', label: '理由のない出兵への減点（§11-100）', kind: 'number', group: '関係と外交', measured: 60, note: '60 で全国 9/24（現行 11/24）。浅井は北近江を保つ（#291）' },
  { key: 'UNMOTIVATED_INFILTRATION_PENALTY', label: '理由のない浸透への減点（§11-100）', kind: 'number', group: '関係と外交', measured: 60, note: '出兵への減点と組で測定（#291）' },
  { key: 'INFILTRATION_WAR_BONUS', label: '交戦相手への浸透加点（点）', kind: 'number', group: '関係と外交', measured: 10, note: '交戦状態（war）の領地への浸透評価点に加点。人物調略の門=2・敗戦軽減=50と組で全国 13/43（必須 4/9）・織田→武田 0人・木下藤吉郎が美濃を調略' },
  { key: 'INFILTRATION_RESIST_MEMORY', label: '本領抵抗を覚える', kind: 'flag', group: '関係と外交', note: '一度内応を阻まれた本領では交戦加点を外す。支配者・占領者・相手当主の交代や自軍の現地での勝利で解除（#226）' },
  { key: 'AFFINITY_ENABLED', label: '友好度（§11-70）', kind: 'flag', group: '関係と外交', note: '段階1のみ。段階2は未実装' },
  { key: 'ROUTE_PASSAGE_ENABLED', label: '層A 通行', kind: 'flag', group: '目標の選定', note: 'ON/OFF で差なしを実測（#221）' },
  { key: 'HOUSE_CONSENT_ENABLED', label: '同意項', kind: 'flag', group: '環境と家', note: '単独では不発（#63）' },
  { key: 'VASSAL_LEVY_WITHHELD_PERCENT', label: '家臣の兵の不参加（%）', kind: 'number', group: '環境と家', measured: 100, max: 100, note: '遠征の編成から外す割合。効くのは拠点の記録がある家だけ（#63）' },
  { key: 'REPULSED_DEVASTATION_RELIEF_PERCENT', label: '撃退時の荒廃軽減（%）', kind: 'number', group: '環境と家', measured: 50, note: '0〜100。50 で浅井が北近江を保つが、尾張 S-1 は悪化（#105）' },
  { key: 'LOYALTY_DEFEAT_BYSTANDER_RELIEF_PERCENT', label: '敗戦時の非参戦家臣の忠誠低下軽減（%）', kind: 'number', group: '環境と家', measured: 100, max: 100, note: '0〜100（切り捨て）。100 で参戦指揮官のみ低下（当主が指揮官の負け戦では誰も下がらない）。全国 11/43、織田→武田 0人' },
  { key: 'AGING_ENABLED', label: '加齢モデル', kind: 'flag', group: '環境と家', note: '在位モデルと併せて評価（#231）' },
  { key: 'TENURE_AUTHORITY_ENABLED', label: '在位モデル', kind: 'flag', group: '環境と家', note: '龍興期の尾張侵攻は起きず（#231）' },
  { key: 'RETAINER_BURDEN_ENABLED', label: '家臣団の負担（§11-84）', kind: 'flag', group: '環境と家', note: '浅井が長政に交替。背骨は変わらず、北近江の喪失は早まる（#103）' },
  { key: 'FAILED_OBJECTIVE_EXHAUSTION', label: '失敗目標の疲弊（§11-66）', kind: 'number', group: '目標の選定', note: '尾張 S-1 が壊れるため採用見送り' },
  { key: 'CONCENTRATION', label: '集中（§11-68）', kind: 'number', group: '目標の選定', note: '全国 2/12 のため採用見送り' },
];

export const mechanismField = (key: string) => `mech:${key}`;

/** グループの並び（一覧の出現順）。 */
export const MECHANISM_GROUPS: string[] = [...new Set(MECHANISM_SWITCHES.map((sw) => sw.group))];

/** フォームの値から、既定（すべて 0）と異なるものだけを取り出す。空なら undefined。 */
export function overridesFromForm(data: FormData): Record<string, number> | undefined {
  const out: Record<string, number> = {};
  for (const sw of MECHANISM_SWITCHES) {
    const raw = data.get(mechanismField(sw.key));
    const value = sw.kind === 'flag' ? (raw ? 1 : 0) : Number(raw ?? 0);
    if (Number.isFinite(value) && value !== 0) out[sw.key] = value;
  }
  return Object.keys(out).length ? out : undefined;
}

/** 有効になっている機構の表示名（数値は値つき）。 */
export function activeMechanismLabels(settings: IncidentSettings): string[] {
  const overrides = settings.configOverrides ?? {};
  return MECHANISM_SWITCHES
    .filter((sw) => overrides[sw.key])
    .map((sw) => (sw.kind === 'number' ? `${sw.label} ${overrides[sw.key]}` : sw.label));
}

export function sameOverrides(a?: Record<string, number>, b?: Record<string, number>): boolean {
  const ka = Object.keys(a ?? {});
  const kb = Object.keys(b ?? {});
  return ka.length === kb.length && ka.every((k) => a![k] === b![k]);
}
