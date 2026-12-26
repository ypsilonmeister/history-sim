# history-sim

プレイヤーが介入しないと歴史通りに進む、歴史シミュレーション（箱庭）。
史実を「正解データ（オラクル）」として持ち、初期値（史実シード）では史実どおりに動作し、シードや条件を少し変えると歴史が少し変わる。

- 設計書: [DESIGN.md](DESIGN.md)（v0.9。§11 アーカイブは [docs/design_11/](docs/design_11/README.md)、以後の設計・裁定記録は [docs/decisions/](docs/decisions/README.md)。本文と矛盾する場合は後者を優先）
- レビュー統合メモ: [reviews/REVIEW_SYNTHESIS.md](reviews/REVIEW_SYNTHESIS.md)
- シナリオと構成（2026-12-26 時点）: 発生型エンジン（E1〜E4・命名器・統合）とブラウザのビューアを実装済み。桶狭間版（1560〜1562）・尾張版（1552〜1560）・全国版（1560〜1573、背骨43項目）のデータを持つ。

## 正本

- **エンジンの正本は TypeScript（[`ui/src/engine/`](ui/src/engine/)）。**（2026-12-08 ゆうや決定、DESIGN.md §12）
- Python の `engine/` は**凍結した参照実装**で、以後更新しない（[engine/README.md](engine/README.md)）。切替時の一致の記録は [docs/PARITY_FINAL.md](docs/PARITY_FINAL.md)。
- データの正本は `data/` の JSON。

## コマンド

```sh
cd ui && npm ci
npm test                          # 速い層: エンジン(L1)・データ検証(L2)・UI の node 部品(L3)。Python・ブラウザ不要
npm run test:ui                   # UI 部品（Chromium）
npm run test:integration          # 統合(L4): 実データの全走行・4軸ゲートの合否・App を通した再生
npm run test:all                  # 型チェック + 上の全部 + Python のデータ検証
npm run spine                     # 全国版の背骨43項目を振幅0で採点（層C ON/OFF、-- --out <path> --json <path>）
npm run gates -- --seeds 20:120   # 4軸ゲートの実測（--deaths で戦死率表を追加、--check で不合格なら終了コード 1）
npm run fit                       # パラメータのフィッティング
npm run diff -- --set KEY=VALUE   # 設定や版（--base origin/main）の違いで、何が変わりどこから分かれたか
npm run preflight                 # PR 前の確認を一括（-- --fix で世界線レコードを作り直してから）
```

データ検証は Python のまま（リポジトリのルートで実行する）。

```sh
python3 data/pilot/validate.py
python3 -m unittest tests.test_resources tests.test_map_paths
```

## ディレクトリ

- `DESIGN.md` — 設計書（正本。§11 アーカイブは `docs/design_11/`、新規の設計・裁定記録は `docs/decisions/`）
- `AGENTS.md` — エージェント向けの作業規約
- `ui/` — エンジン（正本）・計測 CLI・ビューア（[ui/README.md](ui/README.md)）
- `data/` — 構造化データと出典台帳
- `engine/`・`scripts/`・`tests/`・`run.py` — 凍結した Python 参照実装とそのテスト
- `docs/` — 仕様と記録
- `reviews/` — 他AIレビューの原文と統合メモ
