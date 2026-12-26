# 凍結した参照実装（更新しない）

2026-12-08 に、エンジンの正本は TypeScript（[`ui/src/engine/`](../ui/src/engine/)）へ移った（Issue #30、DESIGN.md §12）。

- このディレクトリは、移行元を参照するためのアーカイブ。**意味論の追加・修正をしない。** `scripts/`・`tests/`・`run.py` も同じ扱い（データ検証の `tests/test_resources.py`・`tests/test_map_paths.py` は除く）。
- TS 側が先へ進むので、この実装の出力は現行の仕様を表さない。
- 切替時点で両者が一致していた記録: [docs/PARITY_FINAL.md](../docs/PARITY_FINAL.md)
