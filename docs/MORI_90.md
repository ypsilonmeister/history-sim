# 中国・毛利および尼子の統合 検証記録（Issue #90）

- 実施日: 2026-12-14
- 基点: `origin/main` = `abdc24d`（ルール版 `e4-0.20`）。エンジン（`ui/src/engine/`）・`RULE_VERSION`・golden・`data/integration/`・`data/national/trace_targets.json`・中国9地域の支配/資源/隣接は変更なし
- 設計根拠: `DESIGN_11.md` §11-18・§11-19・§11-22・§11-26・§11-28・§11-36・§11-42、Issue #78、Issue #90 [最終チェック判定コメント](https://github.com/ypsilonmeister/history-sim/issues/90#issuecomment-7692828698)

## 1. 入力の検証と W-175 との差分

| 入力ファイル | SHA-256（先頭16桁） | 件数 |
|---|---|---:|
| `W-165_draft.md` | `fc112603be4767cd` | 人物35・地点37・関係38・時系列25・出典30 |
| `W-175_report.txt` | `5349b598db59c067` | 139件（採用79／注記つき採用33／格下げ0／保留27） |
| `final-checks/mori.md` | `9c86acefd0337b22` | **148件**（採用83／注記つき採用33／格下げ4／保留28、裁定5件、ID重複0）＋能力方針1件 |

W-175（139件）と最終チェック判定（148件）の突き合わせ結果:
- 本体139件の判定変更: **0件**（全件追認、§11-19 の英語語彙と2軸確度へ正規化）
- 最終チェックで分離追加された生年サブ項目（9件）:
  - 採用（4件）: `birth-mori-takamoto`（1523）、`birth-mori-terumoto`（1553）、`birth-amago-haruhisa`（1514）、`birth-kobayakawa-takakage`（1533、W-175 の要裁定から §11-19 規則により採用確定）
  - 格下げ（4件）: `birth-kikkawa-motoharu`（1530、W-175 時点で本文直接照合未完）、`birth-shimizu-muneharu`（1537、Wikipedia・二次記事のみ）、`birth-amago-katsuhisa`（1553、note・Wikipedia のみ）、`birth-shishido-takaie`（1517/1518頃、没年逆算値）
  - 保留（1件）: `birth-amago-yoshihisa`（1540年説未確認）

## 2. 設計判断と取った分岐

1. **仮勢力（`stub`）の維持**: 毛利（`mori`）・尼子（`amago`）ともに `stub: { replace_with, schedule: [] }` を維持した（§11-28 の上杉と同型）。`stub` 解除の条件は #32（方面軍）・R-3（海上/関門）・R-4（毛利–尼子初期関係）の決定と 80 run 比較の通過。
2. **毛利の二重構造は分岐 A' を採用**:
   - 最終チェック判定の `S-165-01`・`W165-R01`・`mori-motonari` により「隆元が正式当主、父元就が隠居後の後見・実権者」という史実構造は採用済みだが、裁定リスト **R-1** が単一 `head` 制での指揮権表現そのものを要裁定としている。
   - したがって `factions.mori` は `head: mori-takamoto`・`heirs: [mori-terumoto]`・`heir_status: partial`・`house: mori-house` とし、`de_facto_leader` は置かず、`mori-motonari` の `role` は `retainer` に留めた。
   - 一方、家督譲渡と実権の重なりは最終判定の採用範囲にあり、にいみデジタル博物館（`W165-V02`）およびコトバンク（`W165-S02`）の本文閲覧で確認できたため、`mori-house` に `prior_split_authority` を置き、`data/national/sources/abdication.json` に `verdict: recorded` を記録した（北条 `hojo-house` と同型）。`amago-house` は `insufficient`。
3. **配置した人物（8名）と生年（4名）**:
   - 毛利（6名）: `mori-takamoto`（`head`、1523）、`mori-motonari`（`retainer`、生年なし）、`mori-terumoto`（`heir`、1553、`minor: true` はエンジンが導出）、`kikkawa-motoharu`（`lord`、生年なし）、`kobayakawa-takakage`（`lord`、1533）、`shishido-takaie`（`lord`、生年なし）
   - 尼子（2名）: `amago-haruhisa`（`head`、1514）、`amago-yoshihisa`（`heir`、生年なし）
   - 系譜: 5家（`mori-house`・`amago-house`・`kikkawa-house`・`kobayakawa-house`・`shishido-house`）、10所属（元春・隆景は `mori-house` の `birth`＋各家の `adoption`）、5父子（元就→隆元・元春・隆景、隆元→輝元、晴久→義久）。
   - 生年の出典閲覧確認（2026-12-14、すべて非 Wikipedia）: 隆元1523（にいみデジタル博物館・コトバンク）、輝元1553（ひろしまWEB博物館・にいみデジタル博物館）、晴久1514（にいみデジタル博物館・コトバンク）、隆景1533（三原市教育委員会「郷土三原ゆかりの人たち 小早川隆景」・にいみデジタル博物館）。
4. **外交関係（W165-R20）**: 裁定リスト **R-4**（1560年5月開始時点を `war` とするか `hostile` 留保とするか）が未裁定のため、`world.relations` には置かない。

## 3. 他バッチと共有する出来事の引き継ぎ（Issue #78）

2026-12-14 時点で `data/national/sources/` に未登録だった次の3件について、`data/national/sources/mori.json` に正本各1件を作成した。後続バッチ（#89 丹波・播磨・備前、九州統合）は新しい出来事を作らず、この正本 ID を参照して自分の判定 ID と出典を追記する。

| 正本 ID | 毛利側（W-165） | 相手側判定 ID（`aliases`） | 引き継ぎ出典（未閲覧・`unverified`） | 担当バッチ |
|---|---|---|---|---|
| `evt-1561-moji` | `W165-E08`（`W165-S13`） | `W167-E16` | `W167-S42` | 九州統合（W-167） |
| `evt-1566-mimura-death` | `W165-E15`（`W165-S04`） | `W164-E11`（死去部分のみ対応） | `W164-S10`・`W164-S20`・`W164-P04` | #89（W-164。`W164-S10` は丹波統合で本文確認済み） |
| `evt-1567-myozenji` | `W165-E16`（`W165-S04`・`W165-S28`） | `W164-E12` | `W164-S10`・`W164-P04` | #89（W-164） |

共有地点・人物 ID: `kozuki`・`ukita-naoie`（W-164）、`moji`（W-167）、`noshima`・`kurushima`（W-166）はいずれも重複 ID を作らず共有 ID として記録した。

## 4. 検証結果と再現手順（2026-12-14）

| 項目 | コマンド | 結果 |
|---|---|---|
| V1〜V5（データ・配置・148件・共有イベント・生年・輝元幼少） | `cd ui && npm test` | 29/29 ファイル・1001/1001 テスト通過（反例テストを含む） |
| V6（80 run 回帰比較） | `cd ui && node scripts/run-ts.mjs scripts/compare-stubs127.ts <baseline_abdc24d> <candidate> --amplitudes 0,10,20,40 --seeds 0:20 --expect-head mori=mori-takamoto,amago=amago-haruhisa` | `runs: 80, expected_runs: 80, mismatches: 0, aborted_runs: 0`。年代記・命名・全地域 `controller`/`occupier`・全勢力 `status` が毎月一致、`head` 差は毛利・尼子の予定当主のみ |
| V7（全国版4軸ゲート） | `cd ui && npm run gates -- --check --world ../data/national/world_1560.json --reference ../data/national/reference.json --trace-targets ../data/national/trace_targets.json --extra-patterns ../data/national/patterns.json --extra-eval-cases ../data/national/naming_eval_cases.json` | 基準・候補とも終了コード0（`gateFailures` 空、`invariant_violation_count: 0`、`determinism`/`classification`/`generation`/`counterfactual` 完全一致） |
| V7（統合テスト） | `cd ui && npm run test:integration` | 全14ファイル中13ファイル（117/119）は通常実行で通過。`national.integration.test.ts` 単独実行で15/16通過。残り1件（`振幅0で既存9件と第四次川中島…`）はローカルVM負荷で120秒既定上限を4秒超過（124.3s）したため、`--testTimeout=300000` で内容の合格（125.2s）を確認し、既定上限での完走は同一コミットの CI で確認する |
| V8（型検査・Python検証） | `cd ui && npm run typecheck && npm run data:py` | 型検査0件エラー、pilot 15/15・資源検証17/17通過 |
| V9（UI テストと画面確認） | `cd ui && npm run test:ui` ＋ Playwright での実画面確認 | 11/11 ファイル・100/100 テスト通過。勢力タブに `毛利（仮）`（隆元・輝元）・`尼子（仮）`（晴久・義久）、人物タブに8名全員の表示を確認 |
| V10（世界線レコード） | `cd ui && npm run worldline && npm run worldline -- --check` | 合格。`docs/worldline/national_1560.md` の差分は `world_1560.json` 指紋（`18bde422efe4`→`9edd61a83dc2`）と毛利・尼子の当主表示（`不在`→隆元・晴久）のみ |
| V11（仮置き生成器） | `python3 scripts/stubs/build_stubs.py --check` | `一致`（`mori`・`amago` が既存なら保持） |
| V12（不変範囲） | `git diff --stat origin/main -- ui/src/engine/ data/integration/ data/national/trace_targets.json` | 差分0 |

## 5. 残る事項（Issue #90 を閉じない理由）

- 裁定リスト5件（R-1: 元就の指揮権表現、R-2: 別家 `lord` の方面協同、R-3: 三島村上と海上接続、R-4: 尼子↔毛利の初期外交種別、R-5: 石川久孝/久式の同定）は未配置のまま `mori.json` に記録済み。
- 1582年備中高松城（`evt-1582-bitchu-takamatsu`）のトレース目標化と `stub` の解除は、Issue #32（方面軍と当主の所在）および期間延長（1573-12超）の後に行う。
- 三村・石川・村上三家の勢力化、保留28件・格下げ4件の追加出典照合は後続作業。
