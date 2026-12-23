/**
 * 手段の失敗補正の状態（Issue #248、DESIGN_11 §11-76）。記録・減衰・月初の掃除。
 * 比較の評価（meansChoice）・解決処理（processes / repertoire）・月次ループ（engine）から
 * 呼ばれるため、層の循環を避けて独立したモジュールに置く（Issue #211、§11-77）。
 */
import type { Context } from './context.ts';
import { floorDiv, safeInt } from './pycompat.ts';
import type { ConfigValues, MeansFailure } from './types.ts';

export function remainingPoints(failure: MeansFailure, cfg: ConfigValues, month: number): number {
  const months = cfg.MEANS_FAILURE_MONTHS;
  const age = Math.min(months, Math.max(0, month - failure.month_index));
  return floorDiv(safeInt(failure.points * (months - age)), months);
}

export const recordsFailures = (cfg: ConfigValues): boolean =>
  cfg.MEANS_COMPARISON_ENABLED === 1 && cfg.MEANS_FAILURE_POINTS > 0;

/** 解決処理が失敗を確定した時点で呼ぶ。同じキーは残りに積み、上限は100。 */
export function recordMeansFailure(ctx: Context,
  failed: Omit<MeansFailure, 'month_index' | 'points'>): void {
  const { state, config: cfg, month_index: month } = ctx;
  if (!recordsFailures(cfg) || !state.factions[failed.faction]?.exists || state.factions[failed.faction].stub) return;
  const same = (f: MeansFailure) => f.faction === failed.faction && f.means === failed.means
    && f.target_kind === failed.target_kind && f.target === failed.target
    && f.against === failed.against && f.cause === failed.cause;
  const all = state.means_failures ?? [];
  const old = all.find(same);
  const points = Math.min(100, (old ? remainingPoints(old, cfg, month) : 0) + cfg.MEANS_FAILURE_POINTS);
  state.means_failures = [...all.filter((f) => !same(f)), { ...failed, month_index: month, points }];
}

/** 月初の掃除。相手が替わった記録と、残りが0の記録を消す。 */
export function expireMeansFailures(ctx: Context): void {
  const { state, config: cfg, month_index: month } = ctx;
  if (!state.means_failures) return;
  state.means_failures = state.means_failures.filter((f) => {
    if (remainingPoints(f, cfg, month) <= 0 || !state.factions[f.faction]?.exists) return false;
    if (f.against !== null && !state.factions[f.against]?.exists) return false;
    if (f.target_kind === 'person') {
      const p = state.persons[f.target];
      return !!p?.alive && p.faction === f.against;
    }
    if (f.target_kind === 'region') {
      const r = state.regions[f.target];
      return (r.occupier ?? r.controller) === f.against;
    }
    return true;
  });
}
