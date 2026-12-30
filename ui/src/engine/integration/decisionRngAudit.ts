/**
 * 侵攻判断乱数（purpose='decision'）の消費順ずれと実際の影響を分離する因果監査モジュール（Issue #380）。
 * 既定の乱数経路や正本データは変更せず、診断モードとして利用する。
 */
import { canonicalStateHash, IncidentValueError, type ContextRngRollHook } from '../incident/index.ts';
import { sha256Strict } from '../incident/pycompat.ts';
import type { IntegrationResult } from './runner.ts';

export const DECISION_MONTH_DOMAIN = 'history-sim/decision-month/v1';

export type DecisionRngAuditMode = 'current' | 'month-fixed' | 'baseline-replay';

export interface DecisionRollAuditHandle {
  readonly mode: DecisionRngAuditMode;
  readonly worldSeed: number;
  /** key: `${monthIndex}|${scopeId}` -> 実際に採用された 0..999 の抽選値 */
  readonly values: Map<string, number>;
  /** baseline-replay 時に基準実走から再生した回数 */
  replayedKeys: number;
  /** baseline-replay 時に基準に無かったキーを月固定で補完した回数 */
  fallbackKeys: number;
  /** 侵攻判断（purpose='decision'）の総評価回数 */
  totalDecisionRolls: number;
  /** `engine.ctx.rngRollHook` へ渡すフック */
  readonly hook: ContextRngRollHook;
}

export interface DecisionAuditComparison {
  commonDecisionKeys: number;
  commonKeyMismatches: number;
  onlyInBaseKeys: number;
  onlyInTargetKeys: number;
  replayedKeys: number;
  fallbackKeys: number;
  regionMonthDiffs: number;
  totalRegionMonths: number;
  endMonthDiffs: number;
  diffsByRegion: Record<string, number>;
  baseStateHash: string;
  targetStateHash: string;
}

/**
 * 月固定の侵攻判断抽選値（0..999）。
 * UTF-8 JSON 配列 `["history-sim/decision-month/v1", seed, "decision", faction, target, monthIndex]` の
 * SHA-256 先頭 8 バイトを符号なしビッグエンディアン整数として読み、1000 で割った余りを返す（Issue #380）。
 */
export function decisionMonthValue(worldSeed: number, scopeId: string, monthIndex: number): number {
  if (!Number.isSafeInteger(worldSeed)) throw new IncidentValueError('worldSeed must be a safe integer');
  if (!Number.isSafeInteger(monthIndex)) throw new IncidentValueError('monthIndex must be a safe integer');
  const sep = scopeId.indexOf(':');
  if (sep <= 0 || sep === scopeId.length - 1 || scopeId.indexOf(':', sep + 1) !== -1) {
    throw new IncidentValueError(`decision scopeId must be "faction:target" (got ${scopeId})`);
  }
  const faction = scopeId.slice(0, sep);
  const target = scopeId.slice(sep + 1);
  const payload = JSON.stringify([DECISION_MONTH_DOMAIN, worldSeed, 'decision', faction, target, monthIndex]);
  const digest = sha256Strict(payload);
  return Number(new DataView(digest.buffer, digest.byteOffset, digest.byteLength).getBigUint64(0) % 1000n);
}

/**
 * `engine.ctx.rngRollHook` に接続する診断用ハンドラを作る。
 * - `current`: 元の抽選値をそのまま返し、月×scope の値を記録する。
 * - `month-fixed`: `purpose === 'decision'` のみ月固定値へ差し替え、記録する。
 * - `baseline-replay`: 基準実走の `baselineValues` に一致する月×scope は基準値を再生し、未出キーは月固定で補完する。
 */
export function createDecisionRngAuditHook(
  mode: DecisionRngAuditMode,
  worldSeed: number,
  baselineValues?: ReadonlyMap<string, number>,
): DecisionRollAuditHandle {
  if (mode === 'baseline-replay' && !baselineValues) {
    throw new IncidentValueError('baseline-replay mode requires baselineValues');
  }
  const values = new Map<string, number>();
  const handle: DecisionRollAuditHandle = {
    mode,
    worldSeed,
    values,
    replayedKeys: 0,
    fallbackKeys: 0,
    totalDecisionRolls: 0,
    hook(purpose, scopeId, monthIndex, original) {
      if (purpose !== 'decision') return original;
      handle.totalDecisionRolls++;
      const key = `${monthIndex}|${scopeId}`;
      if (mode === 'current') {
        values.set(key, original[0]);
        return original;
      }
      let nextValue: number;
      if (mode === 'month-fixed') {
        nextValue = decisionMonthValue(worldSeed, scopeId, monthIndex);
      } else if (baselineValues!.has(key)) {
        nextValue = baselineValues!.get(key)!;
        handle.replayedKeys++;
      } else {
        nextValue = decisionMonthValue(worldSeed, scopeId, monthIndex);
        handle.fallbackKeys++;
      }
      values.set(key, nextValue);
      return [nextValue, { ...original[1], value: nextValue }];
    },
  };
  return handle;
}

/** 同方式で実行した基準走行と対象走行の乱数キー一致・地域月支配差を集計する。 */
export function compareDecisionAudit(
  baseRun: IntegrationResult,
  targetRun: IntegrationResult,
  baseAudit: DecisionRollAuditHandle,
  targetAudit: DecisionRollAuditHandle,
  regionIds: readonly string[],
): DecisionAuditComparison {
  let commonDecisionKeys = 0;
  let commonKeyMismatches = 0;
  let onlyInBaseKeys = 0;
  let onlyInTargetKeys = 0;

  for (const [key, baseVal] of baseAudit.values) {
    if (targetAudit.values.has(key)) {
      commonDecisionKeys++;
      if (targetAudit.values.get(key) !== baseVal) commonKeyMismatches++;
    } else {
      onlyInBaseKeys++;
    }
  }
  for (const key of targetAudit.values.keys()) {
    if (!baseAudit.values.has(key)) onlyInTargetKeys++;
  }

  const first = baseRun.timeline.first;
  const last = baseRun.timeline.last;
  const sortedRegions = [...regionIds].sort();
  let regionMonthDiffs = 0;
  let endMonthDiffs = 0;
  const diffsByRegion: Record<string, number> = {};

  for (let m = first; m <= last; m++) {
    const bs = baseRun.timeline.getStateAtMonth(m);
    const ts = targetRun.timeline.getStateAtMonth(m);
    for (const rid of sortedRegions) {
      const bc = bs.regions[rid]?.controller ?? null;
      const tc = ts.regions[rid]?.controller ?? null;
      if (bc !== tc) {
        regionMonthDiffs++;
        diffsByRegion[rid] = (diffsByRegion[rid] ?? 0) + 1;
        if (m === last) endMonthDiffs++;
      }
    }
  }

  return {
    commonDecisionKeys,
    commonKeyMismatches,
    onlyInBaseKeys,
    onlyInTargetKeys,
    replayedKeys: targetAudit.replayedKeys,
    fallbackKeys: targetAudit.fallbackKeys,
    regionMonthDiffs,
    totalRegionMonths: (last - first + 1) * sortedRegions.length,
    endMonthDiffs,
    diffsByRegion,
    baseStateHash: canonicalStateHash(baseRun.state),
    targetStateHash: canonicalStateHash(targetRun.state),
  };
}
