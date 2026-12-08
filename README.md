# history-sim

プレイヤーが介入しないと歴史通りに進む、歴史シミュレーション（箱庭）。
史実を「正解データ（オラクル）」として持ち、初期値（史実シード）では史実どおりに動作し、シードや条件を少し変えると歴史が少し変わる。

- 設計書: [DESIGN.md](DESIGN.md)（v0.9。本文と §11 が矛盾する場合は §11 を優先）
- レビュー統合メモ: [reviews/REVIEW_SYNTHESIS.md](reviews/REVIEW_SYNTHESIS.md)
- 現在の段階: 1560〜1562 のパイロットで、台本型エンジンと発生型エンジン（E1〜E4・命名器・統合）、ブラウザのビューアを実装済み。資源・能力値は仮値。

## 正本

- **エンジンの正本は TypeScript（[`ui/src/engine/`](ui/src/engine/)）。**（2026-12-08 ゆうや決定、DESIGN.md §12）
- Python の `engine/` は**凍結した参照実装**で、以後更新しない（[engine/README.md](engine/README.md)）。切替時の一致の記録は [docs/PARITY_FINAL.md](docs/PARITY_FINAL.md)。
- データの正本は `data/` の JSON。

## コマンド

```sh
cd ui && npm ci
npm test                          # エンジンと UI のテスト（Python 不要）
npm run gates -- --seeds 20:120   # 4軸ゲートの実測（--deaths で戦死率表を追加）
npm run fit                       # パラメータのフィッティング
```

データ検証は Python のまま（リポジトリのルートで実行する）。

```sh
python3 data/pilot/validate.py
python3 -m unittest tests.test_resources
```

## ディレクトリ

- `DESIGN.md` — 設計書（正本）
- `ui/` — エンジン（正本）・計測 CLI・ビューア（[ui/README.md](ui/README.md)）
- `data/` — 構造化データと出典台帳
- `engine/`・`scripts/`・`tests/`・`run.py` — 凍結した Python 参照実装とそのテスト
- `docs/` — 仕様と記録
- `reviews/` — 他AIレビューの原文と統合メモ
