"""正解付き fixture に対する分類性能。ゼロ分母は "undefined" とする。"""
from .schema import EXACT, STATUSES

UNDEFINED = "undefined"


def _ratio(numerator, denominator):
    return numerator / denominator if denominator else UNDEFINED


def evaluate_classification(labels):
    """labels は (case_id, 期待ステータス, 実際のステータス) の列。

    適合率・再現率は exact についてのみ算出し、他の分類は混同行列で別に見る。
    """
    labels = list(labels)
    confusion = {expected: {actual: 0 for actual in STATUSES} for expected in STATUSES}
    for _, expected, actual in labels:
        confusion[expected][actual] += 1
    tp = confusion[EXACT][EXACT]
    fp = sum(confusion[e][EXACT] for e in STATUSES if e != EXACT)
    fn = sum(confusion[EXACT][a] for a in STATUSES if a != EXACT)
    return {
        "total": len(labels),
        "exact": {"tp": tp, "fp": fp, "fn": fn,
                  "precision": _ratio(tp, tp + fp), "recall": _ratio(tp, tp + fn)},
        "confusion": confusion,
        "misclassified": tuple(row for row in labels if row[1] != row[2]),
    }
