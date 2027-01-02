import { resolveNominalAuthority } from './nominalAuthority.ts';
import { reconcileTheaterCorps, syncTheaterCorps } from './theaterCorps.ts';
/**
 * 月次ループの進行、年代記、保存と再開。
 * 入力は現在の世界状態と介入だけで、史実パターン・未来の時系列・発生日は受け取らない（§11-6）。
 */
import * as lineage from './lineage.ts';
import { advanceLoyalty } from './loyalty.ts';
import * as context from './context.ts';
import * as relations from './relations.ts';
import { resolveHouseSplits } from './houseSplit.ts';
import * as succession from './succession.ts';
import { expireMeansFailures, recordsFailures } from './meansFailures.ts';
import * as processes from './processes.ts';
import * as repertoire from './repertoire.ts';
import { IncidentValueError, req } from './pycompat.ts';
import { PurposeRNG, RULE_VERSION } from './rng.ts';
import { validateInvariants } from './state.ts';
import { refAppraisedKokudaka } from './targetValue.ts';
import type {
  ConfigValues, DecisionLogEntry, Incident, Intervention, Snapshot, State, When,
} from './types.ts';

export interface IncidentConfig extends ConfigValues {}

/** すべて人工世界での因果契約の検証に使う仮値（史実の推定値ではない）。 */
export class IncidentConfig {
  constructor(overrides: Partial<ConfigValues> = {}) {
    const values: ConfigValues = {
      REGION_SUPPLY_SHARE_PERCENT: 70,
      SUPPLY_STOCK_CAP_PERCENT: 0,
      MOBILIZATION_RATE_PERMILLE: 100,
      TROOPS_PER_SUPPLY: 10,
      TROOPS_PER_SUPPLY_UPKEEP: 20,
      SUPPLY_PER_100_TROOPS: 5,
      MAX_MONTHLY_RECRUIT: 150,
      MAX_MONTHLY_GARRISON_REINFORCE: 100,
      DEVASTATION_RECOVERY: 1,
      EXHAUSTION_DECAY: 5,
      // 作戦が終わるたびに攻撃側が負う疲弊（出兵の歯止め）
      CAMPAIGN_END_EXHAUSTION: 20,
      OVER_CAPACITY_EXHAUSTION: 5,
      // 超過した勢力が月に村へ帰す兵の上限。目標の結果を見て選んだ値で、探索の対象にしない（§11-17）
      OVER_CAPACITY_DISBAND: 25,
      STARVATION_ATTRITION_PERCENT: 25,
      MAX_EXHAUSTION_FOR_INVASION: 70,
      REGION_SCALE_INCOME: 3000, // #430、標準収入3000に対する地域規模の比例伸縮（既定有効）
      MIN_INVASION_TROOPS: 200,
      COMMIT_RATIO_PERCENT: 75,
      MIN_LAUNCH_SUPPLY: 20,
      LAUNCH_SUPPLY_MONTHS: 3,
      OVER_CAPACITY_SCORE_PENALTY: 20,
      INVASION_THRESHOLD: 120,
      NO_SUPPLY_POWER_PERCENT: 75,
      BASE_LOSS_PERMILLE: 200,
      MIN_LOSS_PERMILLE: 50,
      MAX_LOSS_PERMILLE: 650,
      DEFEAT_EXHAUSTION_GAIN: 20,
      BATTLE_DEVASTATION: 10,
      // 撃退された攻撃の荒廃の軽減（百分率、§11-83、Issue #105）。既定は無効
      REPULSED_DEVASTATION_RELIEF_PERCENT: 0,
      // 後方からの合力（§11-90）。自領内の動かしやすさを掛ける形で採用（§11-98、Issue #32、e4-0.33）
      REAR_LEVY_ENABLED: 1,
      REAR_LEVY_EASE_PERCENT: {
        plain: 100, hill: 75, mountain: 0, fort: 0, river: 75, pass: 0, mountain_road: 0, trail: 0,
      },
      // 守る側の援軍（§11-99、Issue #32、e4-0.34）。動かしやすさは合力と同じ表
      DEFENSE_RELIEF_ENABLED: 1,
      PREPARED_RELIEF_ENABLED: 1, // 新領を守り切った後の援軍準備（#366）
      // 攻囲（§11-90、Issue #32・#313、e4-0.46 で既定有効）。SIEGE_GARRISON_RATIO>0 で守備/攻囲比に応じた必要月数
      SIEGE_MONTHS: 1,
      SIEGE_GARRISON_RATIO: 75,
      SIEGE_SUPPLY_ENABLED: 1, // 籠城の兵糧。囲まれた守備兵が地域の蓄えを食べ、尽きたら開城（#313、e4-0.48 で既定1）
      SIEGE_BASE_TURN_ENABLED: 1, // 囲まれた地域に拠点を持つ家臣が、毎月1人ずつ兵ごと寄せ手に付く（#280、e4-0.51 で既定有効）
      // 守将の同月別地域重複制限（e4-0.45 で既定1）・決断者優先（既定0）・当主統率の組織掌握上限（e4-0.47 で既定200）（Issue #313）・wife の非戦闘化（e4-0.46 で既定1、Issue #384）
      DEFENDER_SINGLE_REGION_ENABLED: 1,
      DEFENDER_RULER_FIRST_ENABLED: 0,
      LORD_COMMAND_CAP_PERCENT: 200,
      NON_COMBATANT_WIFE_ENABLED: 1,
      // 侵攻判断の当主能力の重み（百分率）、合戦の優勢比（110 = 1.1倍）
      LEADER_WEIGHT_AMBITION: 40,
      LEADER_WEIGHT_LEADERSHIP: 30,
      LEADER_WEIGHT_INTELLECT: 30,
      BATTLE_DECISIVE_RATIO_PERCENT: 110,
      // 指揮の掌握限度（モデルの前提。統率1あたりの掌握兵数と、限度を超えた兵の寄与の百分率）
      COMMAND_TROOPS_PER_LEADERSHIP: 12,
      COMMAND_EXCESS_PERCENT: 10,
      // 守備側は行軍の負担が無く、掌握限度が広がる（百分率。200 = 2倍）
      COMMAND_DEFENDER_PERCENT: 200,
      // 指揮官の戦死判定（危険度の閾値・自領での軽減・退路なし補正・振幅揺らぎの分母）
      // Issue #69・§11-12 の宇宙項。すべての指揮官に共通の定数。
      COMMANDER_DEATH_RISK: 700,
      HOME_REFUGE_PERCENT: 50,
      NO_ROUTE_RISK_PERCENT: 140,
      CASUALTY_JITTER_DIVISOR: 500,
      // これ未満の守備隊には指名の指揮官を付けない（ごく少数の全滅で当主が死なないように）
      MIN_NAMED_DEFENDER_TROOPS: 50,
      MAX_RESIDUAL_GARRISON_FOR_OCCUPATION: 100,
      MIN_OCCUPATION_GARRISON: 150,
      MIN_OCCUPATION_SUPPLY: 10,
      CONSOLIDATION_MONTHS: 2,
      ADULT_AGE: 15,
      GESTATION_MONTHS: 9,
      // E4: 調略・離反・同盟・浸透
      REGENCY_DEFAULT_STAT: 30,
      MAX_EXHAUSTION_FOR_COVERT: 70,
      INTRIGUE_MIN_TREASURY: 30,
      INTRIGUE_SUPPLY_COST: 20,
      INTRIGUE_MAX_TARGET_LOYALTY: 65,
      INTRIGUE_THRESHOLD: 60,
      INTRIGUE_SUCCESS_MARGIN: 10,
      INTRIGUE_EXPOSE_MARGIN: -15,
      INTRIGUE_LOYALTY_DROP: 25,
      INTRIGUE_EXPOSED_LOYALTY_GAIN: 10,
      INTRIGUE_EXPOSED_EXHAUSTION_GAIN: 5,
      INTRIGUE_GARRISON_DROP: 50,
      INTRIGUE_INFILTRATION_BOOST: 20,
      // 離反可能域（忠誠が離反閾値以下）まで落ちた人物を調略の対象から外す（§11-61、Issue #181）。2026-12-18 既定ONで採用
      INTRIGUE_SUBVERTED_EXCLUSION: 1,
      // 人物調略の門（0:なし / 1:隣接 / 2:敵対・交戦 / 3:隣接または敵対 / 4:隣接かつ敵対）。e4-0.37 で既定 2
      INTRIGUE_PERSON_GATE: 2,
      // 交戦した無関係の組に hostile を立てる（§11-60、Issue #178 の 1a）。2026-12-18 既定ONで採用
      BATTLE_HOSTILE_DERIVATION: 1,
      // 敵対は反復から生まれる: 窓の内にこの回数だけ交戦した組にだけ立てる（Issue #183）
      BATTLE_HOSTILE_MIN_BATTLES: 2,
      BATTLE_HOSTILE_WINDOW_MONTHS: 12,
      // 病死の積算を、開始時点の年齢まで生まれてから積み上がった分で初期化する（§11-62、Issue #178 の死亡再較正）。2026-12-18 既定ONで採用
      MORTALITY_AGE_INIT: 1,
      // 開始時点でこの月齢を超える人物は、超過分の積算を限度の手前へ圧縮する（§11-113、Issue #312）。0 で無効。
      // 2026-12-26 にオーナー裁定で 420（35歳）を既定に採用（e4-0.36）
      MORTALITY_INIT_KNEE_MONTHS: 420,
      DEFECTION_LOYALTY_THRESHOLD: 35,
      INDEPENDENCE_MIN_AMBITION: 70,
      DEFECTION_SUCCESS_MARGIN: 20,
      DEFECTION_NEW_LOYALTY: 70,
      DEFECTION_FAILED_EXHAUSTION_GAIN: 5,
      // §11-69: 1 なら、離反の失敗で本人の忠誠を「閾値＋（成功線−margin）」へ戻し、機を逸したとして
      // 同じ試みが状態変化なしに反復しないようにする（2026-12-19 採用、e4-0.29）。
      DEFECTION_FAILURE_SETTLES: 1,
      // §11-70: 友好度（関係の感情層、Issue #201 第1段）。1 なら出来事からの蓄積と記録だけを行い、
      // 判断への効果はまだ持たない。初期値は全ペア0。
      AFFINITY_ENABLED: 0,
      AFFINITY_BATTLE_LOSS: 15,
      AFFINITY_COMMON_ENEMY_GAIN: 5,
      AFFINITY_COMMON_ENEMY_WINDOW_MONTHS: 12,
      AFFINITY_EXPOSED_LOSS: 15,
      AFFINITY_INFILTRATION_LOSS: 10,
      AFFINITY_ALLIANCE_FLOOR: 50,
      AFFINITY_DISSOLUTION_LOSS: 20,
      AFFINITY_DECAY: 1,
      AFFINITY_BACK_TO_BACK_GAIN: 1,
      AFFINITY_BACK_TO_BACK_WINDOW_MONTHS: 24,
      // §11-71: 1 なら、関係（relations）が無いペアには、動機（名分・要請・大義）が正でない
      // 侵攻・浸透を認めない（Issue #203）。調略は対象外（露見が敵対を立てる導線として残す）。
      RELATION_GATE: 0,
      INDEPENDENCE_TREASURY_SHARE_PERCENT: 25,
      INDEPENDENCE_GARRISON_KEEP_PERCENT: 50,
      // 従属勢力の自立: 宗主の当主交代から何か月まで機会があるか、自立後に同盟を結べない月数
      SUCCESSION_UNSETTLED_MONTHS: 12,
      DIPLOMACY_SETTLE_MONTHS: 6,
      ALLIANCE_PROPOSE_THRESHOLD: 90,
      ALLIANCE_ACCEPT_THRESHOLD: 80,
      // 同盟の提案側の規則（§11-86、Issue #249）。2026-12-25 採用（§11-93、e4-0.30）
      ALLIANCE_MUTUAL_MOTIVE: 1,
      ALLIANCE_REFUSAL_MEMORY: 1,
      // 弱体化した同盟の解消（§11-63、Issue #187）。0 で無効。解消の境目は弱い方の総兵力が強い方の何%未満か
      ALLIANCE_DISSOLUTION: 1,
      ALLIANCE_DISSOLUTION_PERCENT: 20,
      // 解消の低下条件: 現在の比が形成時比のこの割合（%）未満まで落ちていることも要る（§11-63。静的な弱小は対象外）
      ALLIANCE_DISSOLUTION_DECLINE_PERCENT: 50,
      // 第三国への侵攻による同盟解消（§11-91、Issue #264）。0 で無効。1 で敵対へ転じる。2026-12-25 採用（§11-94、e4-0.31）
      ALLIANCE_THIRD_PARTY_DISSOLUTION: 1,
      // 前線抑制の例外（§11-64）: 自軍の何%未満の相手は前線と数えない。0 で無効
      FRONT_NEGLIGIBLE_PERCENT: 20,
      // 集中の規則（§11-68、Issue #196）: 1 で遠征の編成に起点に隣接する自領の動員も寄せる。0 で無効
      CONCENTRATION: 0,
      INFILTRATION_MIN_TREASURY: 60,
      INFILTRATION_LAUNCH_SUPPLY: 25,
      INFILTRATION_MONTHLY_SUPPLY: 15,
      INFILTRATION_MIN_AGENT_INTELLECT: 65,
      // 120 は振幅0で武田の越後への浸透がちょうど届く縁なので、離した（§11-96、e4-0.32）
      INFILTRATION_THRESHOLD: 122,
      // 交戦相手（war）の領地への浸透加点（0 で無効）。荒廃・守備減を戦っている当事者が活かしやすくする（e4-0.37 で既定 10）
      INFILTRATION_WAR_BONUS: 10,
      // 攻め返してこない、国力で勝らない交戦相手へは、満1年ごとに交戦加点を増やす（0 で無効、#448、e4-0.54 で既定 1）
      INFILTRATION_WAR_YEAR_BONUS: 1,
      // 本領抵抗を受けた地域・相手・当主では交戦加点を外す（e4-0.37 で既定 1）
      INFILTRATION_RESIST_MEMORY: 1,
      // 支配交代から新規の浸透開始を抑える冷却期間（か月、既定 12、0 で無効、Issue #280）
      INFILTRATION_CONTROL_COOLDOWN_MONTHS: 12,
      // 動的膠着牽制（CONTAINMENT）: 同一正面で撃退が重なり相手守備・知略が健在なら侵攻を減点（0 で無効、既定 0）
      STALEMATE_CONTAIN_MIN_REPULSES: 0,
      STALEMATE_CONTAIN_MIN_GARRISON: 350,
      STALEMATE_CONTAIN_MIN_INTELLECT: 65,
      STALEMATE_CONTAIN_PENALTY: 50,
      INFILTRATION_BASE_PROGRESS: 25,
      INFILTRATION_EXPOSE_THRESHOLD: 25,
      INFILTRATION_DEFECT_GARRISON_PERCENT: 30,
      // 浸透完了の引渡しで動員可能兵を残す（§11-65）。1 で有効
      INFILTRATION_KEEP_MOBILIZABLE: 1,
      // 本領の内応への抵抗（§11-106、Issue #32）。basis=model
      SEAT_RESIST_ENABLED: 1,
      // 目的失敗の疲弊（Issue #178 候補A'）: 野戦に勝っても占領に失敗した攻めへ付ける量。0 で無効。
      // 有効時は敗者側の DEFEAT_EXHAUSTION_GAIN（20）と同量を入れる想定（目的失敗を敗北と等価に扱う）
      FAILED_OBJECTIVE_EXHAUSTION: 0,
      // 当主×家臣の忠誠: 月ごとの勾配（冷遇・縁・代替わり）と、出来事の増減（勝敗・遺恨）
      LOYALTY_SLIGHTED_DECAY: 2,
      LOYALTY_KINSHIP_GAIN: 1,
      LOYALTY_SUCCESSION_DECAY: 1,
      LOYALTY_VICTORY_GAIN: 2,
      LOYALTY_DEFEAT_LOSS: 3,
      // 敗戦時の非参戦家臣の忠誠低下軽減（0〜100%、切り捨て。50 で LOYALTY_DEFEAT_LOSS=3 に対し非参戦 -1）。e4-0.37 で既定 50
      LOYALTY_DEFEAT_BYSTANDER_RELIEF_PERCENT: 50,
      LOYALTY_GRUDGE_LOSS: 30,
      // 謀反: 発火の条件と、成否の分かれ目
      NOMINAL_DEFIANCE_PENALTY: 100,
      NOMINAL_CAUSE_BONUS: 20,
      NOMINAL_CAUSE_MONTHS: 24,
      NOMINAL_LEAN_LIMIT: 600,
      NOMINAL_LEAN_DECAY: 5,
      LORD_KILL_MARGIN: 20,
      LOYALTY_BASE_DECAY: 1,
      REBELLION_BASE_PERCENT: 20,
      LORD_KILL_ENABLED: 1,
      // 家中の実権と侵攻の同意（§11-41）。既定は無効。
      HOUSE_CONSENT_ENABLED: 0,
      ATTESTED_BASE_PERCENT: 15,
      // 家臣の兵のうち当主の遠征に出ない割合（§11-85、Issue #63）。既定 0 は無効。
      VASSAL_LEVY_WITHHELD_PERCENT: 0,
      // 加齢・在位期間の試行（Issue #63）。既定は無効。
      AGING_ENABLED: 0,
      AGING_YOUTH_PERCENT: 70,
      AGING_PRIME_START_AGE: 30,
      AGING_PRIME_END_AGE: 55,
      AGING_DECLINE_SPAN_YEARS: 25,
      AGING_FLOOR_PERCENT: 50,
      TENURE_AUTHORITY_ENABLED: 0,
      TENURE_MATURE_MONTHS: 60,
      TENURE_SETTLED_PERCENT: 0,
      REBELLION_MAX_LOYALTY: 35,
      REBELLION_MIN_AMBITION: 50,
      REBELLION_SUCCESS_MARGIN: 10,
      REBELLION_FAILURE_MARGIN: -10,
      REBELLION_KILL_MAX_LOYALTY: 20,
      REBELLION_ELDERLY_HEAD_BONUS: 10,
      REBELLION_RECONCILED_LOYALTY_GAIN: 20,
      REBELLION_RECONCILED_EXHAUSTION_GAIN: 10,
      DEFAULT_GARRISON_COMMANDER: { leadership: 30, valor: 30, intellect: 30 },
      TERRAIN_DEFENSE: { plain: 0, hill: 15, mountain: 20, fort: 40 },
      CROSSING_DEFENSE: { none: 0, river: 10, pass: 20 },
      CROSSING_SUPPLY_PERCENT: { none: 100, river: 115, pass: 140 },
      TERRAIN_EVAL_PERCENT: 0,
      // 戦と村（Issue #98）。仮値の候補は設計 2-4。採用は計測後の停止点で決める。切った状態が既定。
      LEVY_LABOR_WEIGHT_PERCENT: 0,
      FORAGE_ENABLED: 0,
      FORAGE_LOSS_PERCENT: 0,
      FORAGE_DEVASTATION: 0,
      INVASION_FIRST_CONTACT_PERCENT: 0,
      INVASION_MEMORY_MONTHS: 0,
      INVASION_STRENGTH_PERCENT: 100,
      INVASION_ATTACK_SUPPLY_EVAL: false,
      INVASION_OCCUPATION_SUPPLY_EVAL: false,
      INVASION_LEADER_INTELLECT: true,
      INVASION_INTELLECT_NOISE: false,
      // 両側の見積もり（§11-81、Issue #71）。既定は無効。補正は有効なときだけ効く
      INVASION_ODDS_ENABLED: 0,
      INVASION_ODDS_LEVEL: 0,
      DEFENDER_IMMEDIATE_LEVY_PERCENT: 100,
      // 兵の会計（§11-34）。返還率のみ §11-38 で既定を変更
      DEFENDER_LEVY_RETURN_PERCENT: 50,
      RESERVE_THREAT_FLOOR_PERCENT: 100,
      DISBAND_GARRISON_SURPLUS_FIRST: 0,
      // 戦争コア Step 2（§11-35）。秩序ある退却のみ §11-38 で既定を変更
      REAR_THREAT_PERCENT: 0,
      HOSTILE_PRETEXT_PENALTY: 8,
      // 理由のない攻めへの減点（§11-100、Issue #291）。basis=model。出兵の減点は e4-0.44 より既定 60（0 で無効）。
      UNMOTIVATED_INVASION_PENALTY: 60,
      // §11-112 停戦・前線抑制は期間 0 で無効。敵対軟化は e4-0.41 より既定 36（0 で無効）。
      WAR_STALEMATE_MONTHS: 0,
      WAR_STALEMATE_MIN_BATTLES_EACH: 2,
      TRUCE_DURATION_MONTHS: 36,
      FRONT_SUPPRESSION_RECENT_MONTHS: 0,
      HOSTILE_SOFTEN_MONTHS: 36,
      UNMOTIVATED_INFILTRATION_PENALTY: 0,
      REASON_WINDOW_MONTHS: 24,
      FRONT_CONTINUITY_PENALTY: 0,
      FRONT_CONTINUITY_MONTHS: 24,
      FRONT_CONTINUITY_MIN_LAUNCHES: 2,
      // 家臣団の負担による生前の家督継承（§11-84、Issue #103）。basis=model。既定は無効。
      // 割合は、帰属の記録がない兵のうち家臣団が握るとみなす分で、全勢力共通。
      RETAINER_BURDEN_ENABLED: 0,
      RETAINER_BURDEN_UNATTESTED_PERCENT: 50,
      // 攻略目標の維持（§11-75、Issue #238）。1 なら領土拡張の侵攻を保持する1地域に限る。既定は無効。
      STRATEGIC_GOAL_ENABLED: 0,
      // 盟約の自発的な破棄と無領勢力の離散（§11-79、Issue #160）。既定はすべて無効。
      // 抑止の割合は破棄が有効なときだけ効く（同盟を結ぶかの点の何%を侵攻点から引くか）
      ALLIANCE_BREAK_ENABLED: 0,
      ALLIANCE_BREAK_RELUCTANCE_PERCENT: 100,
      MUTUAL_PEACE: 1,
      WAR_MUTUAL_PEACE: 0,
      PEACE_HOLDS: 1, // 和睦が解ける条件を味方攻撃・代替わり等に絞る（#226、e4-0.49 で既定有効）
      PEACE_AHEAD: 0,
      PEACE_BREAK: 0,
      PASSAGE_REQUEST: 1,
      CONQUEST_RETURN_EXCESS: 1,
      SIEGE_INFILTRATION_GARRISON: 1,
      PASSAGE_REQUEST_DESTINATION: 1,
      PASSAGE_REQUEST_INFILTRATION: 1,
      PASSAGE_REQUEST_EACH_ROUTE: 1, // 目的地を直接攻められる家と、途中の家に断られる家を別々に選ぶ（#280、e4-0.56 から 1）
      LANDLESS_LOYALTY_DECAY: 0,
      LANDLESS_DISPERSAL_MONTHS: 12,
      // 手段の比較・排他化と失敗補正（§11-76、Issue #248）。既定は無効。後ろの2つは比較が有効なときだけ効く
      MEANS_COMPARISON_ENABLED: 0,
      MEANS_FAILURE_POINTS: 0,
      MEANS_FAILURE_MONTHS: 12,
      MEANS_ALLIANCE_CONTRIBUTION: 25,
      ORDERLY_RETREAT_PERCENT: 90,
      RESERVE_THREAT_SHARED: 0,
      FRONT_SUPPRESSION_GENERAL: 1,
      INFILTRATION_MOTIVE: 1,
      MOTIVE_REQUEST_POINTS: 80,
      MOTIVE_JUSTIFICATION_POINTS: 40,
      MOTIVE_MONTHS: 12,
      DERIVED_REQUEST_POINTS: 80,
      WAR_GRIEVANCE_EVENT_POINTS: 8,
      WAR_GRIEVANCE_CAP: 12,
      // 辺の通行可能性と目標価値対コスト（Issue #136、§11-50）。既定はすべて無効。
      PROVISIONAL_VACANCY_CLOSED: 1,
      ROUTE_PASSAGE_ENABLED: 0,
      // 豪雪の辺の季節閉鎖（Issue #223）。既定は無効。
      SNOW_CLOSURE_ENABLED: 0,
      SNOW_CLOSURE_MONTHS: [11, 12, 1, 2, 3],
      ROUTE_TROOP_CAP: { highway: null, mountain_road: 600, trail: 250, no_route: 0, unknown: null },
      ROUTE_SUPPLY_PERCENT: { highway: 100, mountain_road: 140, trail: 200, unknown: 115 },
      ROUTE_HOLD_PERCENT: { highway: 100, mountain_road: 100, trail: 100, unknown: 100 },
      TARGET_RESOURCE_WEIGHT: 0,
      TARGET_POSITION_WEIGHT: 0,
      TARGET_COST_WEIGHT: 0,
      TARGET_ATTRITION_WEIGHT: 0,
      TARGET_VALUE_IN_THRESHOLD: 1,
      THEATER_CORPS_ENABLED: 1, // #32、e4-0.52 から実効3地域以上で編成
      // 先代の実子でない者が継いだ広い家から、家外の有力者が離れた地盤ごと分かれる（#280）。e4-0.56 から 1
      HOUSE_SPLIT: 1,
      THEATER_CORPS_MIN_REGIONS: 3,
      THEATER_CORPS_MIN_SHARE_PERCENT: 20,
    };
    for (const key of Object.keys(overrides)) {
      if (!Object.hasOwn(values, key)) throw new IncidentValueError(`unknown config key: ${key}`);
    }
    // 集中（§11-68）は合力と同じ兵を寄せる別の形で、併用できない。集中だけを指定したら合力は切る
    if (overrides.CONCENTRATION === 1 && overrides.REAR_LEVY_ENABLED === undefined) values.REAR_LEVY_ENABLED = 0;
    Object.assign(this, values, overrides);
    for (const key of [
      'NOMINAL_DEFIANCE_PENALTY', 'NOMINAL_CAUSE_BONUS', 'NOMINAL_CAUSE_MONTHS', 'NOMINAL_LEAN_LIMIT',
      'NOMINAL_LEAN_DECAY', 'LORD_KILL_MARGIN', 'LOYALTY_BASE_DECAY', 'REBELLION_BASE_PERCENT', 'LORD_KILL_ENABLED',
    ] as const) {
      const v = this[key];
      if (!Number.isSafeInteger(v) || v < 0 || (key === 'LORD_KILL_ENABLED' && v > 1)
        || (key === 'REBELLION_BASE_PERCENT' && v > 100)) throw new IncidentValueError(key);
    }
    for (const key of [
      'INTRIGUE_SUBVERTED_EXCLUSION', 'BATTLE_HOSTILE_DERIVATION', 'DEFECTION_FAILURE_SETTLES',
      'AFFINITY_ENABLED', 'RELATION_GATE', 'INFILTRATION_KEEP_MOBILIZABLE', 'SEAT_RESIST_ENABLED', 'CONCENTRATION',
      'INFILTRATION_RESIST_MEMORY',
      'MORTALITY_AGE_INIT', 'STRATEGIC_GOAL_ENABLED', 'MEANS_COMPARISON_ENABLED',
      'ALLIANCE_BREAK_ENABLED',
      'MUTUAL_PEACE', 'WAR_MUTUAL_PEACE', 'PEACE_HOLDS', 'PEACE_AHEAD', 'PEACE_BREAK', 'PASSAGE_REQUEST',
      'CONQUEST_RETURN_EXCESS', 'SIEGE_INFILTRATION_GARRISON',
      'PASSAGE_REQUEST_DESTINATION', 'PASSAGE_REQUEST_INFILTRATION', 'PASSAGE_REQUEST_EACH_ROUTE',
      'ALLIANCE_MUTUAL_MOTIVE', 'ALLIANCE_REFUSAL_MEMORY', 'INVASION_ODDS_ENABLED', 'RETAINER_BURDEN_ENABLED',
      'REAR_LEVY_ENABLED', 'DEFENSE_RELIEF_ENABLED', 'PREPARED_RELIEF_ENABLED', 'ALLIANCE_THIRD_PARTY_DISSOLUTION',
      'DEFENDER_SINGLE_REGION_ENABLED', 'DEFENDER_RULER_FIRST_ENABLED', 'NON_COMBATANT_WIFE_ENABLED', 'SIEGE_SUPPLY_ENABLED', 'SIEGE_BASE_TURN_ENABLED',
      'FORAGE_ENABLED', 'INFILTRATION_MOTIVE', 'FRONT_SUPPRESSION_GENERAL', 'RESERVE_THREAT_SHARED',
      'DISBAND_GARRISON_SURPLUS_FIRST', 'HOUSE_CONSENT_ENABLED', 'AGING_ENABLED', 'TENURE_AUTHORITY_ENABLED',
      'PROVISIONAL_VACANCY_CLOSED', 'ROUTE_PASSAGE_ENABLED', 'SNOW_CLOSURE_ENABLED', 'TARGET_VALUE_IN_THRESHOLD',
      'THEATER_CORPS_ENABLED', 'HOUSE_SPLIT',
    ] as const) {
      if (this[key] !== 0 && this[key] !== 1) throw new IncidentValueError(`${key} must be 0 or 1`);
    }
    for (const key of [
      'SIEGE_MONTHS', 'SIEGE_GARRISON_RATIO', 'LORD_COMMAND_CAP_PERCENT', 'LANDLESS_LOYALTY_DECAY', 'LANDLESS_DISPERSAL_MONTHS', 'INVASION_ODDS_LEVEL',
      'LEVY_LABOR_WEIGHT_PERCENT', 'HOSTILE_PRETEXT_PENALTY', 'FORAGE_DEVASTATION', 'SUPPLY_STOCK_CAP_PERCENT',
      'TARGET_RESOURCE_WEIGHT', 'TARGET_POSITION_WEIGHT', 'TARGET_COST_WEIGHT', 'TARGET_ATTRITION_WEIGHT',
    ] as const) {
      if (!Number.isSafeInteger(this[key]) || this[key] < 0) {
        throw new IncidentValueError(`${key} must be a non-negative safe integer`);
      }
    }
    const atLeast = (min: number, ...keys: (keyof ConfigValues)[]) => {
      for (const key of keys) {
        const value = this[key];
        if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < min) {
          throw new IncidentValueError(`${key} must be a safe integer >= ${min}`);
        }
      }
    };
    atLeast(0, 'REGION_SCALE_INCOME', 'FRONT_CONTINUITY_PENALTY', 'UNMOTIVATED_INVASION_PENALTY', 'UNMOTIVATED_INFILTRATION_PENALTY',
      'INFILTRATION_WAR_BONUS', 'INFILTRATION_WAR_YEAR_BONUS', 'INFILTRATION_CONTROL_COOLDOWN_MONTHS', 'WAR_STALEMATE_MONTHS', 'FRONT_SUPPRESSION_RECENT_MONTHS', 'HOSTILE_SOFTEN_MONTHS',
      'MORTALITY_INIT_KNEE_MONTHS',
      'STALEMATE_CONTAIN_MIN_REPULSES', 'STALEMATE_CONTAIN_MIN_GARRISON', 'STALEMATE_CONTAIN_MIN_INTELLECT', 'STALEMATE_CONTAIN_PENALTY');
    atLeast(1, 'MEANS_FAILURE_MONTHS', 'FRONT_CONTINUITY_MONTHS', 'FRONT_CONTINUITY_MIN_LAUNCHES', 'REASON_WINDOW_MONTHS',
      'WAR_STALEMATE_MIN_BATTLES_EACH', 'TRUCE_DURATION_MONTHS');
    atLeast(2, 'THEATER_CORPS_MIN_REGIONS');
    for (const key of ['MOTIVE_REQUEST_POINTS', 'MOTIVE_JUSTIFICATION_POINTS', 'DERIVED_REQUEST_POINTS'] as const) {
      if (!Number.isInteger(this[key]) || this[key] < 0) throw new IncidentValueError(`${key} must be a non-negative integer`);
    }
    if (!Number.isInteger(this.MOTIVE_MONTHS) || this.MOTIVE_MONTHS < 1) {
      throw new IncidentValueError('MOTIVE_MONTHS must be a positive integer');
    }
    const intIn = (key: keyof ConfigValues, lo: number, hi: number) => {
      const v = this[key] as number;
      if (!Number.isInteger(v) || v < lo || v > hi) {
        throw new IncidentValueError(`${key} must be an integer in ${lo}..${hi}`);
      }
    };
    intIn('FORAGE_LOSS_PERCENT', 0, 99);
    intIn('DEFENDER_LEVY_RETURN_PERCENT', 0, 100);
    intIn('RESERVE_THREAT_FLOOR_PERCENT', 0, 100);
    intIn('REAR_THREAT_PERCENT', 0, 200);
    intIn('ORDERLY_RETREAT_PERCENT', 1, 100);
    intIn('ATTESTED_BASE_PERCENT', 0, 100);
    intIn('VASSAL_LEVY_WITHHELD_PERCENT', 0, 100);
    intIn('AGING_YOUTH_PERCENT', 0, 100);
    intIn('AGING_PRIME_START_AGE', this.ADULT_AGE, 120);
    intIn('AGING_PRIME_END_AGE', this.AGING_PRIME_START_AGE, 120);
    intIn('AGING_DECLINE_SPAN_YEARS', 1, 100);
    intIn('AGING_FLOOR_PERCENT', 0, 100);
    intIn('TENURE_MATURE_MONTHS', 1, 1200);
    intIn('TENURE_SETTLED_PERCENT', 0, 100);
    intIn('REPULSED_DEVASTATION_RELIEF_PERCENT', 0, 100);
    intIn('LOYALTY_DEFEAT_BYSTANDER_RELIEF_PERCENT', 0, 100);
    intIn('INTRIGUE_PERSON_GATE', 0, 4);
    if (!Array.isArray(this.SNOW_CLOSURE_MONTHS)
      || this.SNOW_CLOSURE_MONTHS.some((m) => !Number.isInteger(m) || m < 1 || m > 12)
      || new Set(this.SNOW_CLOSURE_MONTHS).size !== this.SNOW_CLOSURE_MONTHS.length) {
      throw new IncidentValueError('SNOW_CLOSURE_MONTHS must be distinct integers in 1..12');
    }
    validateRouteTables(this);
    const ease = assertExactKeys(this.REAR_LEVY_EASE_PERCENT, Object.keys(values.REAR_LEVY_EASE_PERCENT), 'REAR_LEVY_EASE_PERCENT');
    for (const [k, v] of Object.entries(ease)) {
      if (!Number.isInteger(v) || (v as number) < 0 || (v as number) > 100) {
        throw new IncidentValueError(`REAR_LEVY_EASE_PERCENT.${k} must be an integer in 0..100`);
      }
    }
    // 一般検証（Issue #211 の監査）: 個別検証のないキーを含め、全キーについて
    // 既定値と同じ型であることと、数値キーの整数性を担保する。範囲はキーごとに
    // 意味が違うため縛らない（閾値類に負の値を使う探査がある。例: INVASION_THRESHOLD: -999）。
    // 経路表の検証は validateRouteTables、SNOW_CLOSURE_MONTHS は専用の検証が正で、ここでは対象にしない。
    for (const [key, def] of Object.entries(values)) {
      const v = (this as ConfigValues)[key as keyof ConfigValues];
      if (typeof def === 'boolean') {
        if (typeof v !== 'boolean') throw new IncidentValueError(`${key} must be a boolean`);
      } else if (typeof def === 'object') {
        if (key === 'ROUTE_TROOP_CAP' || key === 'ROUTE_SUPPLY_PERCENT' || key === 'ROUTE_HOLD_PERCENT'
          || key === 'SNOW_CLOSURE_MONTHS') continue;
        if (typeof v !== 'object' || v === null || Array.isArray(v)) {
          throw new IncidentValueError(`${key} must be an object`);
        }
        for (const rv of Object.values(v as Record<string, unknown>)) {
          if (!Number.isSafeInteger(rv) || (rv as number) < 0) {
            throw new IncidentValueError(`${key} values must be non-negative safe integers`);
          }
        }
      } else if (!Number.isSafeInteger(v)) {
        throw new IncidentValueError(`${key} must be a safe integer`);
      }
    }
    if (this.REAR_LEVY_ENABLED === 1 && this.CONCENTRATION === 1) {
      throw new IncidentValueError('REAR_LEVY_ENABLED and CONCENTRATION cannot both be 1');
    }
    intIn('MEANS_FAILURE_POINTS', 0, 100);
    intIn('MEANS_ALLIANCE_CONTRIBUTION', 0, 100);
    intIn('ALLIANCE_BREAK_RELUCTANCE_PERCENT', 0, 100);
    intIn('RETAINER_BURDEN_UNATTESTED_PERCENT', 0, 100);
    intIn('THEATER_CORPS_MIN_SHARE_PERCENT', 1, 100);
  }
}

function assertExactKeys(obj: unknown, expected: readonly string[], name: string): Record<string, unknown> {
  if (typeof obj !== 'object' || obj === null || Array.isArray(obj)) {
    throw new IncidentValueError(`${name} must be an object`);
  }
  const rec = obj as Record<string, unknown>;
  const keys = Object.keys(rec);
  if (keys.length !== expected.length || !expected.every((k) => Object.hasOwn(rec, k))) {
    throw new IncidentValueError(`${name} must have exact keys: ${expected.join(', ')}`);
  }
  return rec;
}

function validateRouteTables(cfg: ConfigValues): void {
  const capKeys = ['highway', 'mountain_road', 'trail', 'no_route', 'unknown'] as const;
  const cap = assertExactKeys(cfg.ROUTE_TROOP_CAP, capKeys, 'ROUTE_TROOP_CAP');
  for (const k of capKeys) {
    const v = cap[k];
    if (v !== null && (!Number.isSafeInteger(v) || (v as number) < 0)) {
      throw new IncidentValueError(`ROUTE_TROOP_CAP.${k} must be null or a non-negative safe integer`);
    }
  }
  if (cap.unknown !== null) throw new IncidentValueError('ROUTE_TROOP_CAP.unknown must be null');
  if (cap.no_route !== 0) throw new IncidentValueError('ROUTE_TROOP_CAP.no_route must be 0');
  const rank = (v: unknown) => (v === null ? Number.POSITIVE_INFINITY : (v as number));
  if (!(rank(cap.highway) >= rank(cap.mountain_road) && rank(cap.mountain_road) >= rank(cap.trail))) {
    throw new IncidentValueError('ROUTE_TROOP_CAP must satisfy highway >= mountain_road >= trail');
  }

  const pctKeys = ['highway', 'mountain_road', 'trail', 'unknown'] as const;
  for (const [name, table, checkUnknownBetween] of [
    ['ROUTE_SUPPLY_PERCENT', cfg.ROUTE_SUPPLY_PERCENT, true],
    ['ROUTE_HOLD_PERCENT', cfg.ROUTE_HOLD_PERCENT, false],
  ] as const) {
    const rec = assertExactKeys(table, pctKeys, name);
    for (const k of pctKeys) {
      const v = rec[k];
      if (!Number.isSafeInteger(v) || (v as number) < 100) {
        throw new IncidentValueError(`${name}.${k} must be a safe integer >= 100`);
      }
    }
    const [h, m, t, u] = [rec.highway as number, rec.mountain_road as number, rec.trail as number, rec.unknown as number];
    if (!(h <= m && m <= t)) {
      throw new IncidentValueError(`${name} must satisfy highway <= mountain_road <= trail`);
    }
    if (checkUnknownBetween && !(h <= u && u <= m)) {
      throw new IncidentValueError(`${name} must satisfy highway <= unknown <= mountain_road`);
    }
  }
}

function toIndex(when: When): number {
  if (typeof when === 'number') return when;
  if (!Array.isArray(when) || when.length !== 2) throw new IncidentValueError('expected month index or [year, month]');
  return lineage.monthIndex(when[0], when[1]);
}

export interface EngineOptions {
  worldSeed?: number;
  amplitude?: number;
  interventions?: Intervention[];
  config?: IncidentConfig;
  /** fromSnapshot 用: 幼少判定の基準月。 */
  minorRefMonth?: number | null;
}

export class IncidentEngine {
  readonly config: IncidentConfig;
  readonly state: State;
  readonly worldSeed: number;
  readonly amplitude: number;
  readonly interventions: Intervention[];
  currentMonth: number | null = null; // 最後に処理した月
  decisionLog: DecisionLogEntry[] = [];
  readonly ctx: context.Context;

  constructor(state: State, options: EngineOptions = {}) {
    const { worldSeed = 0, amplitude = 0, interventions, config, minorRefMonth = null } = options;
    if (!Number.isSafeInteger(amplitude) || amplitude < 0) {
      throw new IncidentValueError('amplitude must be a non-negative integer');
    }
    const rng = new PurposeRNG(worldSeed);
    this.config = config ?? new IncidentConfig();
    this.state = structuredClone(state);
    this.state.infiltrations ??= {};
    if (this.config.STRATEGIC_GOAL_ENABLED !== 1) delete this.state.strategic_goals;
    if (!recordsFailures(this.config)) delete this.state.means_failures;
    if (!relations.remembersSeatResistance(this.config)) delete this.state.seat_resistances;
    if (!repertoire.tracksLandless(this.config)) {
      for (const faction of Object.values(this.state.factions)) delete faction.landless;
    }
    if (this.config.ALLIANCE_REFUSAL_MEMORY !== 1) delete this.state.alliance_refusals;
    if (this.config.STALEMATE_CONTAIN_MIN_REPULSES === 0) delete this.state.repulse_counts;
    if (this.config.THEATER_CORPS_ENABLED !== 1) {
      delete this.state.theater_corps;
      delete this.state.released_corps_hqs;
    }
    for (const faction of Object.values(this.state.factions)) {
      if (this.config.RETAINER_BURDEN_ENABLED !== 1) delete faction.retainer_burden_progress;
      if (faction.leadership_head_changed_month === undefined) {
        faction.leadership_head_changed_month = faction.head_changed_month ?? null;
        faction.leadership_head_change_incident_id = faction.head_change_incident_id ?? null;
      }
    }
    const refMonth = minorRefMonth ?? toIndex(req(req(this.state, 'period'), 'start'));
    lineage.syncMinors(this.state, refMonth, this.config.ADULT_AGE);
    validateInvariants(this.state);
    for (const [rid, r] of Object.entries(this.state.regions)) {
      if (r.resource_bases && r.resource_bases.length * this.config.ATTESTED_BASE_PERCENT > 100) {
        throw new IncidentValueError(`regions.${rid}.resource_bases exceeds 100%`);
      }
    }
    processes.validateAbdicationProgress(this.state, refMonth);
    processes.validateRetainerPressure(this.state, minorRefMonth);
    this.worldSeed = worldSeed;
    this.amplitude = amplitude;
    this.interventions = structuredClone(interventions ?? []);
    this.ctx = new context.Context(this.state, this.config, rng, amplitude, [], 1, refAppraisedKokudaka(this.state.regions));
  }

  get chronicle(): Incident[] {
    return this.ctx.chronicle;
  }

  get rngCounters(): Record<string, number> {
    return this.ctx.rng.counters;
  }

  stepMonth(idx: number): void {
    if (this.currentMonth !== null && idx !== this.currentMonth + 1) {
      throw new IncidentValueError(`months must be processed once, in order (got ${idx} after ${this.currentMonth})`);
    }
    const ctx = this.ctx;
    ctx.month_index = idx;
    const prevRollHook = ctx.rng.rollHook;
    const rollHook = ctx.rngRollHook
      ? (purpose: string, scopeId: string, original: [number, import('./types.ts').RngTrace]) =>
        ctx.rngRollHook!(purpose, scopeId, idx, original)
      : undefined;
    if (rollHook) ctx.rng.rollHook = rollHook;

    try {
      for (const [id,f] of Object.entries(ctx.state.factions))
        if (f.nominal_cause && f.nominal_cause.expires_month <= idx) ctx.set(null,'factions',id,'nominal_cause',null);
      processes.expireDefenseObservations(ctx);
      expireMeansFailures(ctx);
      relations.expireWarGrievances(ctx);
      relations.expireReasonRecords(ctx);
      relations.expireSeatWins(ctx);
      repertoire.expireTruces(ctx);
      processes.advanceEconomyAndSupply(ctx);
      repertoire.advanceInfiltrationUpkeep(ctx);
      advanceLoyalty(ctx);
      validateInvariants(this.state);

      const scratch = new PurposeRNG(this.worldSeed, ctx.rng.counters, rollHook);
      const [intents, trace, goals] = processes.evaluateDecisions(
        this.state, this.config, scratch, this.amplitude, idx, ctx.invasionScore,
        ctx.invasionDecisionProbe, ctx.stubFrontRejectionProbe, ctx.appraisedRef, ctx.decisionProbe,
        ctx.snowClosureProbe, ctx.marginProbe, ctx.strategyProbe);
      if (goals) this.state.strategic_goals = goals;
      ctx.rng.counters = scratch.counters;
      this.decisionLog.push({ month_index: idx, factions: trace });

      // 介入で死んだ当主・指揮官は直後の後始末で整合するため、この間は検査しない
      processes.applyInterventions(ctx, this.interventions);
      processes.advanceMortality(ctx);
      succession.resolveDeathsAndSuccession(ctx);
      reconcileTheaterCorps(ctx);
      validateInvariants(this.state);

      processes.resolveBirthsAndRegencies(ctx);
      succession.resolveGuardians(ctx);
      resolveHouseSplits(ctx);
      processes.resolveAbdications(ctx);
      resolveNominalAuthority(ctx);
      reconcileTheaterCorps(ctx);
      validateInvariants(this.state);

      processes.resolveConflictsAndLaunch(ctx, intents);
      processes.reconcileRetainerPressure(ctx);
      reconcileTheaterCorps(ctx);
      validateInvariants(this.state);
      processes.validateAbdicationProgress(this.state, idx);

      processes.resolveCampaignsAndBattles(ctx);
      repertoire.resolveThirdPartyAllianceDissolutions(ctx);
      repertoire.dissolveCollapsedAlliances(ctx);
      repertoire.resolveWarTruces(ctx);
      repertoire.resolveMutualPeaces(ctx);
      repertoire.resolveHostileSoftening(ctx);
      repertoire.advanceLandless(ctx);
      repertoire.advanceAffinity(ctx);
      processes.mobilizeReserves(ctx);
      processes.reconcileRetainerPressure(ctx);
      repertoire.resolveServiceEntry(ctx);
      if (this.config.THEATER_CORPS_ENABLED === 1) syncTheaterCorps(ctx);
      validateInvariants(this.state);
      processes.validateAbdicationProgress(this.state, idx);
      this.currentMonth = idx;
    } finally {
      ctx.rng.rollHook = prevRollHook;
    }
  }

  /** start/end は月番号か [year, month]。省略時は続きの月から期間末まで。 */
  run(start?: When | null, end?: When | null): State {
    const period = this.state.period;
    const from = start ?? (this.currentMonth === null ? req(period, 'start') : this.currentMonth + 1);
    const to = toIndex(end ?? req(period, 'end'));
    for (let idx = toIndex(from); idx <= to; idx++) this.stepMonth(idx);
    return this.state;
  }

  toSnapshot(includeHistory = true): Snapshot {
    const cfg = this.config;
    const window = Math.max(cfg.BATTLE_HOSTILE_DERIVATION ? cfg.BATTLE_HOSTILE_WINDOW_MONTHS : 0,
      cfg.AFFINITY_ENABLED ? Math.max(cfg.AFFINITY_COMMON_ENEMY_WINDOW_MONTHS, cfg.AFFINITY_BACK_TO_BACK_WINDOW_MONTHS) : 0);
    const since = (this.currentMonth ?? 0) + 1 - window;
    const recent = includeHistory ? this.ctx.priorBattles.filter(b => b.month_index > since)
      : [...this.ctx.battlesSince(since)];
    return structuredClone({
      rule_version: RULE_VERSION,
      world_seed: this.worldSeed,
      amplitude: this.amplitude,
      config: { ...this.config },
      current_month: this.currentMonth,
      state: this.state,
      rng_counters: this.rngCounters,
      ...(recent.length ? { recent_battles: recent } : {}),
      chronicle: includeHistory ? this.chronicle : [],
      decision_log: includeHistory ? this.decisionLog : [],
      interventions: this.interventions,
      next_incident_seq: this.ctx.next_incident_seq,
    });
  }

  static fromSnapshot(snapshot: Snapshot): IncidentEngine {
    const snap = structuredClone(snapshot);
    if (req(snap, 'rule_version') !== RULE_VERSION) {
      throw new IncidentValueError(`snapshot rule_version ${snap.rule_version} != ${RULE_VERSION}`);
    }
    const engine = new IncidentEngine(req(snap, 'state'), {
      worldSeed: req(snap, 'world_seed'),
      amplitude: req(snap, 'amplitude'),
      interventions: req(snap, 'interventions'),
      config: new IncidentConfig(req(snap, 'config')),
      minorRefMonth: req(snap, 'current_month'),
    });
    engine.currentMonth = snap.current_month;
    engine.decisionLog = req(snap, 'decision_log');
    engine.ctx.priorBattles = snap.recent_battles ?? [];
    engine.ctx.chronicle = req(snap, 'chronicle');
    engine.ctx.next_incident_seq = req(snap, 'next_incident_seq');
    engine.ctx.rng.counters = req(snap, 'rng_counters');
    return engine;
  }
}
