import type { ConfigValues, Faction, Person } from './types.ts';
import { floorDiv, safeInt } from './pycompat.ts';
import { latestLeadershipChange } from './state.ts';

/** 生年月が分かる人物の月齢。欠測は null（0歳扱いにしない）。未来の生年は 0 に丸める。 */
export function personAgeMonths(person: Person, month: number): number | null {
  const born = person.birth_month ?? null;
  if (born === null) return null;
  return Math.max(0, safeInt(month - born));
}

/**
 * 加齢の山型係数（%）。成人時 AGING_YOUTH_PERCENT → 壮年で100 → 晩年は AGING_FLOOR_PERCENT へ線形。
 * 欠測は補正なし（100）。整数演算のみ。
 */
export function ageGripPercent(ageMonths: number | null, cfg: ConfigValues): number {
  if (ageMonths === null) return 100;
  const adultM = safeInt(cfg.ADULT_AGE * 12);
  const primeStartM = safeInt(cfg.AGING_PRIME_START_AGE * 12);
  const primeEndM = safeInt(cfg.AGING_PRIME_END_AGE * 12);
  const spanM = safeInt(cfg.AGING_DECLINE_SPAN_YEARS * 12);
  if (ageMonths < adultM) return cfg.AGING_YOUTH_PERCENT;
  if (ageMonths < primeStartM) {
    return safeInt(
      cfg.AGING_YOUTH_PERCENT
        + floorDiv(safeInt(safeInt(100 - cfg.AGING_YOUTH_PERCENT) * safeInt(ageMonths - adultM)), safeInt(primeStartM - adultM)),
    );
  }
  if (ageMonths <= primeEndM) return 100;
  return Math.max(
    cfg.AGING_FLOOR_PERCENT,
    safeInt(100 - floorDiv(safeInt(safeInt(100 - cfg.AGING_FLOOR_PERCENT) * safeInt(ageMonths - primeEndM)), spanM)),
  );
}

/** 直近の指導者交代（当主交代または実権の移譲）からの月数。履歴が欠測なら null。 */
export function tenureMonths(faction: Faction, month: number): number | null {
  const changed = latestLeadershipChange(faction).month;
  if (changed === null) return null;
  return Math.max(0, safeInt(month - changed));
}

/** 同意項に掛ける在位係数（%）。欠測は定着済みと決め打ちせず 100。 */
export function tenureConsentPercent(tenure: number | null, cfg: ConfigValues): number {
  if (tenure === null) return 100;
  if (tenure >= cfg.TENURE_MATURE_MONTHS) return cfg.TENURE_SETTLED_PERCENT;
  return safeInt(
    100 - floorDiv(safeInt(safeInt(100 - cfg.TENURE_SETTLED_PERCENT) * tenure), cfg.TENURE_MATURE_MONTHS),
  );
}
