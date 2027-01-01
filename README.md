# history-sim

戦国時代を舞台に、人物や勢力の判断から歴史がどう動くかを観察するシミュレーションです。起きた出来事を史実と照合し、条件が合えば合戦や事件の名前を付けます。ブラウザで桶狭間版・尾張版・全国版を再生できます。

## 全国版の達成状況

**ミニマムサクセスは未達です。** 介入なしで、一般パラメーターとアルゴリズムだけで史実をなぞれることを目指しています。条件を変えて見応えのある歴史改変が起きることが次の目標です。

| 全国版 | 条件・結果 |
|---|---|
| 実行期間 | 1560-05〜1574-12 |
| 盤面の登録数 | 124地域・73勢力・264人 |
| ルール版 | e4-0.50 |
| 背骨の採点終端 | 1573-12 |
| 背骨の発生による合格 | 15/43（必須 5/9） |
| 必須の未合格 | 07 南近江、11 北近江、12 越前（打ち切り未達）、40 三方ヶ原 |

背骨は[史実の主要な出来事と支配の推移](data/national/spine.json)を採点する項目です。上表は既定設定、振幅0、シード0、介入なしの結果です。振幅0ではシードを変えても結果は同じです。再測定には `ui/` で `npm run spine` を実行し、層Cが有効な側を読みます。

[全国版データ](data/national/world_1560.json)の実行期間は `period` で決まります。固定ハッシュに含まれる `meta.period_note` は延長前の記録です。[期間延長の裁定](docs/decisions/2027-01-01_issue-448_period-stage1.md)により、背骨は採点終端まで、延長分の動きは[世界線レコード](docs/worldline/national_1560.md)で確認できます。

## 設計と開発の進め方

- [全国版ロードマップ](docs/ROADMAP_nationwide.md)で次の課題と史料の検証方法を確認できます。
- 設計書: [DESIGN.md](DESIGN.md)（v0.9。§11 アーカイブは [docs/design_11/](docs/design_11/README.md)、以後の設計・裁定記録は [docs/decisions/](docs/decisions/README.md)。本文と矛盾する場合は後者を優先）
- レビュー統合メモ: [reviews/REVIEW_SYNTHESIS.md](reviews/REVIEW_SYNTHESIS.md)

## 正本

- **エンジンの正本は TypeScript（[`ui/src/engine/`](ui/src/engine/)）。**（2026-12-08 ゆうや決定、DESIGN.md §12）
- Python の `engine/` は**凍結した参照実装**で、以後更新しない（[engine/README.md](engine/README.md)）。切替時の一致の記録は [docs/PARITY_FINAL.md](docs/PARITY_FINAL.md)。
- データの正本は `data/` の JSON。

## コマンド

```sh
cd ui && npm ci
npm test                          # 速い層: エンジン(L1)・データ検証(L2)・UI の node 部品(L3)。Python・ブラウザ不要
npm run test:ui                   # UI 部品（Chromium）
npm run test:integration          # 統合(L4): 実データの全走行・4軸ゲートの合否（Node.js）
npm run test:all                  # 型チェック + 上の全部 + Python のデータ検証
npm run spine                     # 全国版の背骨を振幅0で採点（層C ON/OFF、-- --out <path> --json <path>）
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
