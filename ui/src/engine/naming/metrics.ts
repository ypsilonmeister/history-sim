/** 正解付き fixture に対する分類性能。ゼロ分母は "undefined" とする。 */
import type { MatchStatus } from './schema.ts';

export const STATUSES: readonly MatchStatus[] = ['exact', 'partial', 'non_match', 'indeterminate'];
export const UNDEFINED = 'undefined';

/** (case_id, 期待ステータス, 実際のステータス)。 */
export type Label = [string, MatchStatus, MatchStatus];

const ratio = (numerator: number, denominator: number): number | typeof UNDEFINED =>
  (denominator ? numerator / denominator : UNDEFINED);

/** 適合率・再現率は exact についてのみ算出し、他の分類は混同行列で別に見る。 */
export function evaluateClassification(labels: Label[]) {
  const confusion = Object.fromEntries(STATUSES.map((expected) =>
    [expected, Object.fromEntries(STATUSES.map((actual) => [actual, 0]))])) as
    Record<MatchStatus, Record<MatchStatus, number>>;
  for (const [id, expected, actual] of labels) {
    if (!STATUSES.includes(expected) || !STATUSES.includes(actual)) {
      throw new Error(`${id}: unknown status ${expected} / ${actual}`);
    }
    confusion[expected][actual] += 1;
  }
  const others = STATUSES.filter((s) => s !== 'exact');
  const tp = confusion.exact.exact;
  const fp = others.reduce((n, e) => n + confusion[e].exact, 0);
  const fn = others.reduce((n, a) => n + confusion.exact[a], 0);
  return {
    total: labels.length,
    exact: { tp, fp, fn, precision: ratio(tp, tp + fp), recall: ratio(tp, tp + fn) },
    confusion,
    misclassified: labels.filter((row) => row[1] !== row[2]),
  };
}
