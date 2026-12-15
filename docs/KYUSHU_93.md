# 九州データの統合 検証記録（Issue #93）

- 実施日: 2026-12-15
- 基点: `origin/main` = `c67ad04`（PR #147 マージ後。ルール版 `e4-0.20`）。設計時の基点 `abdc24d` から進んでいたため、基準取り直しと §3.8「#90 先行」分岐を適用した。エンジン（`ui/src/engine/`）・`RULE_VERSION`・golden・`data/integration/`・`data/national/reference.json`・`data/national/trace_targets.json`・九州9国の支配/資源/隣接・`relations` は変更なし
- 設計根拠: `DESIGN_11.md` §11-12・§11-18・§11-19・§11-26・§11-36・§11-47、Issue #78、Issue #93 [配置規則コメント](https://github.com/ypsilonmeister/history-sim/issues/93#issuecomment-7692830986)・[設計レビュー3巡目裁定コメント](https://github.com/ypsilonmeister/history-sim/issues/93#issuecomment-7707122603)

## 1. 入力の検証と実効判定

| 入力ファイル | SHA-256（先頭16桁） | 役割・件数 |
|---|---|---|
| `W-167_draft.md` | `9f365ed67254f41e` | 下書き（人物35・地点46・関係41・時系列35・構造4・出典44） |
| `W-177_report.txt` | `6c459973b49faa45` | 検証161件（採用88／注記つき採用40／格下げ0／保留33） |
| `final-checks/kyushu.md` | `a6b36ff71384d2cc` | 最終チェック判定（2026-12-14）。W-177 を追認し、C1〜C5 と裁定リスト A1〜A4 を規定 |

W-177（161件）に最終チェック判定の付録（人物35件・保留主張14件・構造4件・地点件数要約31/15）と修正 C1〜C5 を重ねた実効判定の照合結果:
- ID 一致: 人物35件・保留主張14件・構造4件の ID がすべて W-177 と一致、重複 0 件
- 判定の変更: `shimazu-yoshihisa` のみ（`採用` → `注記つき採用`、C1 による生月の格下げ・1月仮置き）
- 実効判定の内訳: **161件＝採用87／注記つき採用41／格下げ0／保留33**、裁定リスト **4件（A1〜A4）**（最終チェック本文 §4 の集計表 88/40/33 は W-177 集計のまま）

## 2. 設計判断と取った分岐

1. **九州10勢力は仮勢力（`stub`、予定空、支配地域なし）として配置**:
   - 配置した勢力（10）: `shimazu`（島津・貴久）、`shimazu-hoshu`（豊州島津・忠親）、`hongo`（北郷・時久）、`kimotsuki`（肝付・兼続）、`sagara`（相良・義陽）、`otomo`（大友・義鎮）、`munakata`（宗像・氏貞）、`ryuzoji`（龍造寺・隆信）、`omura`（大村・純忠）、`matsura`（松浦・隆信）。
   - 九州9国（薩摩・大隅・日向・豊前・豊後・筑前・筑後・肥前・肥後）は無支配のまま維持し、大友の六国守護・島津の守護職・宗像の大宮司は台帳記録にとどめた。
   - 本拠10件の座標は国土地理院住所検索 API（`W167-GSI`）で確認して `data/national/map_sites.json` と `castles` に記録し、`ui/src/data/geography.national.ts` で支配地域の無い勢力の全国シート代表点を本拠座標から導出した。豊州島津（飫肥）と北郷（都城）は実座標が全国シート上で約43pxと近いため、表示位置のみオフセット（`[26, 8]`・`[-8, -22]`）を当てて当主札の重なりを防いだ。
   - `stub` 解除は九州の地域区分・資源・関門の海上移動・方面軍（#32）が定まった後の別 Issue とする。
2. **人物16名と事実ごとの配置一覧（`placement`・`fact_notes`）**:
   - 配置人物16名: 当主10名、島津義久（`heir`）、島津忠将（`lord`）、島津義弘・島津忠良・戸次鑑連・鍋島直茂（`retainer`）。保留19名（伊東・阿蘇・秋月・蒲池・江上・有馬ほか）と未出生2名（有馬晴信・島津忠恒）、裁定対象（A1〜A4）の事実は未配置。
   - 生年月（11名固定、§11-19）: 島津義弘のみ7月確定（`18427`、C2: えびの市歴史民俗資料館）、他10名（貴久1514・義久1533［C1］・忠良1492・忠親1505・時久1530・義陽1544・義鎮1530・氏貞1545・直茂1538・龍造寺隆信1529［C3］）は1月仮置き（`month_assumed: true`）。忠将・鑑連・兼続・純忠（C5）・松浦隆信は `birth_month` キーなし。2026-12-15 に11名全員の生年を非 Wikipedia 出典（コトバンク・自治体公式・博物館・文化遺産オンライン）の直接閲覧（HTTP 200）で確認した。相良義陽・宗像氏貞は1560年5月時点で満15歳以上の成人扱い。
   - 家所属（4件固定）: 採用系の判定 ID がある4件のみ配置（`shimazu-yoshihisa` / `shimazu-house` / `birth`［W167-R02］、`shimazu-yoshihiro` / `shimazu-house` / `birth`［W167-R03］、`omura-sumitada` / `arima-house` / `birth`［W167-R35・`omura-sumitada`］、`omura-sumitada` / `omura-house` / `adoption`［`omura-sumitada`］）。北郷時久・島津忠親・戸次鑑連・鍋島直茂の家所属は未配置。
   - 親子（4組）: 忠良→貴久（R01）、貴久→義久（R02）、貴久→義弘（R03）、忠親→時久（R07）。
   - 外交関係は0件、先例台帳 `data/national/sources/abdication.json` は九州10家すべて `insufficient`（`prior_split_authority` なし）。没年は `world_1560.json` に置かず `life_history` のみに記録。
   - 事実ごとの注記（`fact_notes` 7件）: 忠良の生年（S04 留保）、龍造寺隆信の生年（C3 補完）、義久の生月（C1）、氏貞没年・直茂没年・有馬義貞生没年（C4）、純忠生年未配置（C5）を独立に記録し、生年配置から `fact_note_target` で引ける形とした。
3. **`funai` の改名（Issue #78）**:
   - 豊後の府内（原判定 ID `funai`）は丹波の船井郡（`stubs_tanba.json` の `funai`）との衝突回避のため `funai-bungo` へ改名した。
   - `scripts/stubs/build_stubs.py` に出力改名表 `("kyushu", "funai") -> "funai-bungo"` を追加して `data/national/sources/stubs_kyushu.json` を再生成し、`kyushu.json` では `former_id: "funai"`・`claim_id: "funai"` を保持、`evt-1551-funai-mission` の `entities` を `funai-bungo` に更新した。丹波の `funai` と `evt-1551-funai-mission` の ID 自体は変更なし。
4. **共有イベント `evt-1561-moji`（Issue #78・§3.8「#90 先行」分岐）**:
   - PR #147（Issue #90）が `c67ad04` で先行マージ済みであり、`data/national/sources/mori.json` に正本1件（`canonical: true`、`aliases: ["W167-E16"]`、`W165-S13`=`viewed`、`W167-S42`=`cited_only`）が揃っていたため、**#90 先行分岐**を取った。
   - `mori.json` への追加変更は不要で、`kyushu.json` は専用配列 `event_refs` に参照1件（`kind: "event_ref"`、`id: "evt-1561-moji"`、`claim_id: "W167-E16"`、`ref_file: "mori.json"`、`source_ids: ["W167-S42"]`）を置いた。これにより全サイドカーの `records`/`observations` における正本1件の検査を維持しつつ、V3 の161件照合と V6 の両統合順フィクスチャ検査を通した。
5. **時系列35件と将来のトレース候補**:
   - 34件を `records`（`pre_1568`: 24、`1568_1573`: 4、`post_1573`: 6）、1件（`evt-1561-moji`）を `event_refs` に記録した。`evt-1566-shimazu-succession` は1566年説・1570年説を `alternatives` に併記した。
   - 木崎原（`evt-1572-kizakibaru`）・耳川（`evt-1578-mimikawa`）・沖田畷（`evt-1584-okitanawate`）は `future_trace_candidate: true` として台帳のみに置き、`trace_targets.json` は変更していない。

## 3. 検証結果と再現手順（2026-12-15）

| 項目 | コマンド | 結果 |
|---|---|---|
| V1〜V6（入力・161件・事実別配置・反例・生年出典・改名・共有イベント） | `cd ui && npx vitest run src/data/national.data.test.ts src/data/stubs127.data.test.ts src/data/compareStubs127.test.ts` | 全件通過（生月・家所属・`fact_notes` の全反例が失敗し、`evt-1561-moji` 両統合順フィクスチャが通過） |
| V5（生年11件の出典直接閲覧） | 非 Wikipedia URL 11件へ HTTP 照合（2026-12-15） | 11/11 件で HTTP 200・該当生年の記載を確認 |
| V7・V8（80 run 回帰比較と除外出来事の集計） | `cd ui && node scripts/run-ts.mjs scripts/compare-stubs127.ts <baseline_c67ad04> <candidate> --amplitudes 0,10,20,40 --seeds 0:20 --exclude-factions shimazu,shimazu-hoshu,hongo,kimotsuki,sagara,otomo,munakata,ryuzoji,omura,matsura --include-persons` | `runs: 80, expected_runs: 80, mismatches: 0, aborted_runs: 0, excluded_total: 240, excluded_by_kind: {"person_died:illness": 160, "succession_unknown:heirs_unknown": 80}, excluded_cross_refs: 0`。全80試行で既存年代記・命名・全地域と既存勢力および既存110名の月末状態が完全一致 |
| V9（全国版4軸ゲート比較、1567-12終端） | 基準・候補とも一時写しで `period.end=[1567,12]` とし `cd ui && npm run gates -- --check --world $W --reference ../data/national/reference.json --patterns ../data/patterns/s0_patterns.json --extra-patterns ../data/national/patterns.json --eval-cases ../data/integration/naming_eval_cases.json --extra-eval-cases ../data/national/naming_eval_cases.json --trace-targets ../data/national/trace_targets.json --out-runs <out>` | 基準・候補とも終了コード0。`--out-runs` の100試行（振幅 0/10/20/40/80 × シード 0..19）は JSON 完全一致（差分0・中断0・トレース/参照事実の反転0） |
| V9（統合層） | `cd ui && npm run test:integration` | 全14ファイル中13ファイル・117/119テストが既定上限で通過。`national.integration.test.ts` の2件がローカルVM負荷で既定上限超過（うち `振幅0で既存9件と第四次川中島…` は `--testTimeout=300000` で 145.4s 通過を確認、`対照: 上杉の予定を空にすると…` は `it(..., 60000)` の個別上限超過）。両件とも既定上限での完走は同一コミットの CI で確認する |
| V10（型検査・高速層・Python検証） | `cd ui && npm run typecheck && npm run data:py` および `cd ui && npm test` | `typecheck` エラー0、`data:py` pilot 15/15・資源検証17/17通過。`npm test` は28/29ファイル・1005/1006通過、`src/data/worlds.test.ts` の1件が並列負荷で既定5000msを超過（単独実行は 2264ms で通過。同一コミットの CI で既定上限通過を確認する） |
| V11（UI テストと全国シート目視） | `cd ui && npm run test:ui` および Playwright での全国シート撮影確認 | 11/11 ファイル・100/100 テスト通過。全国シート凡例・勢力タブで九州10勢力に「（仮）」と当主名が表示され、豊州島津（島津忠親）と北郷（北郷時久）を含む当主札の重なり解消を確認（中部シート不変） |
| V12（仮置き生成器） | `python3 scripts/stubs/build_stubs.py --check` | `一致` |
| V13（世界線レコード） | `cd ui && npm run worldline -- --check` | 合格。`docs/worldline/national_1560.md` の差分は `world_1560.json` 指紋（`9edd61a83dc2`→`2edf06223204`）、九州10勢力の行、忠良（1568-08）・忠親（1571-06）の病死のみ |
| V14（不変範囲） | `git diff --stat c67ad04 -- ui/src/engine/ data/integration/ data/national/trace_targets.json data/national/reference.json` | 差分0 |

## 4. 残る事項（オーナー裁定・後続課題）

- 裁定リスト4件（A1: 義弘の豊州家養子時期、A2: 伊東家の当主、A3: 義久継承年の観測窓、A4: 有馬家の実権分担）と保留33件は未配置のまま `data/national/sources/kyushu.json` に記録済み。本統合のマージ可否はオーナー（ゆうや）の裁定を待つ。
- 伊東・阿蘇・秋月・蒲池・江上・有馬の勢力化は、当主・時期の裁定後に扱う。
- 九州9国の地域区分・支配割り当て・資源設定・関門の海上接続・`stub` 解除は別 Issue とする。
