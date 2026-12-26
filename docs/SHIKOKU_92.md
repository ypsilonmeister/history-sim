# 四国・長宗我部データの統合 検証記録（Issue #92）

- 実施日: 2026-12-15
- 基点: `origin/main` = `c67ad04`（ルール版 `e4-0.20`）。エンジン（`ui/src/engine/incident/`）・`RULE_VERSION`・golden・`data/integration/`・`data/national/trace_targets.json`・四国5国（`tosa`・`iyo`・`awa`・`sanuki`・`awaji`）の無支配/資源/隣接は変更なし
- 設計根拠: `DESIGN_11.md` §11-6・§11-12・§11-14・§11-18・§11-19・§11-22・§11-36・§11-46、Issue #78・#88、Issue #92 [最終チェック判定コメント](https://github.com/ypsilonmeister/history-sim/issues/92)

## 1. 入力の検証と W-176 との差分

| 入力ファイル | SHA-256（先頭16桁） | 件数 |
|---|---|---:|
| `W-166_draft.md` | `9c2179262bc89b62` | 人物35・地点35・関係37・時系列22・出典29 |
| `W-176_report.txt` | `4ae96e8734067a74` | 133件（採用77／注記つき採用30／保留26） |
| `final-checks/shikoku.md` | `228a92698a12ec04` | **133件**（採用76／注記つき採用31／保留26、属性格下げ1、裁定4件、ID重複0） |

突き合わせ結果（`data/national/sources/shikoku.json` の `audit` に記録）:
- **W-176 からの項目判定変更（1件）**: `saionji-kinhiro`（西園寺公広）が `採用` → `注記つき採用` に変更（1560年時点の養子時期が未確定で初期状態に直結する点が三好長治・十河存保と同型のため。初期世界へは投入しない）。
- **属性の格下げ（1件）**: 項目判定とは別に、`ichijo-kanesada`（一条兼定）の生年 `1543` が最終判定 §3 で要素別格下げ。Issue #92 の指示に従い `birth_month` は未配置とした。
- **下書き重複の照合（W-183）**: W-166 の表・JSON 1・JSON 2 に重複出現する追加候補9名について、人物 ID をキーに氏名・役割・能力値・出典が完全一致することを機械照合で確認し1件へ統合した。
- **三好再利用人物の能力値照合**: `miyoshi-jikkyu`・`sogo-kazumasa`・`atagi-fuyuyasu`・`miyoshi-yoshitsugu`・`miyoshi-nagayoshi` の能力値が `W-159_draft.md` と `W-166_draft.md` で完全一致することを確認し、W-159 値を採用した（`evidence_type: model`）。

## 2. 設計判断と取った分岐

1. **8家の仮勢力（`stub`）配置**:
   - 長宗我部（`chosokabe`）・本山（`motoyama`）・安芸（`aki-tosa`）・土佐一条（`tosa-ichijo`）・河野（`kono`）・西園寺（`saionji-iyo`）・伊予宇都宮（`utsunomiya-iyo`）・香川（`kagawa-sanuki`）の8家を `stub: { replace_with, schedule: [] }` として `mori` の直前に挿入した。
   - 実勢力にすると松平の同盟打診対象に入り既存年代記が変わるため、`stub` 解除は渡海・四国内隣接・資源本データ・同盟打診距離の設計後に回す。
2. **局地拠点10件の配置**:
   - `tosa_okou`（岡豊城、`chosokabe`）・`tosa_motoyama`（本山、`motoyama`）・`tosa_aki`（安芸城、`aki-tosa`）・`tosa_nakamura`（中村、`tosa-ichijo`）・`iyo_yuzuki`（湯築城、`kono`）・`iyo_kurose`（黒瀬城、`saionji-iyo`）・`iyo_jizogatake`（地蔵嶽城、`utsunomiya-iyo`）・`sanuki_amagiri`（天霧城、`kagawa-sanuki`）・`sanuki_sogo`（十河城、`miyoshi`）・`awa_shozui`（勝瑞、`miyoshi`）の10拠点を、資源0・隣接なし・`crossings` なしの局地拠点として `tamba` の直前に挿入した。
   - 座標は2026-12-15に国土地理院 地名検索 API（`msearch.gsi.go.jp`）を直接照会して取得し、`data/national/map_sites.json` の `"tamba"` の直前に挿入した。
   - 土佐・伊予・阿波・讃岐・淡路の5国地域は重層支配のため無支配のまま維持した（§11-36・裁定 C-4）。
3. **人物13名と属性（分岐 A の選択）**:
   - 新規9名（長宗我部国親・元親、本山茂辰、安芸国虎、一条兼定、河野通宣、西園寺実清、宇都宮豊綱、香川之景）と三好再利用4名（三好実休・十河一存・安宅冬康＝`lord`、三好義継＝`retainer`・`minor: true`）を配置した。
   - **国親の分岐 A（`health: "frail"`）**: 2026-12-15に `W166-S01`（コトバンク・デジタル版 日本人名大辞典+Plus）を直接開き、「永禄3年本山氏を攻撃し敗走させたが,同年6月15日病死。57歳」を確認したため、設計 §3.4 の**分岐 A**を取り、`chosokabe-kunichika` に `health: "frail"` を配置した。1560年6月15日の死は予定・イベント等で強制せず観測項目（`obs-1560-kunichika-death`）に置いた。振幅0では1562-04（史実より約2年遅れ）に自然死し、同月に元親が継承する。
   - **生年**: 2026-12-15に `W166-S23`（善通寺市デジタルミュージアム「香川信景」、非 Wikipedia の `official_secondary`）を直接開き「1527年～1600年8月」を確認したため、`kagawa-yukikage` のみ `birth_month: 18325`（1527年1月仮置き、`month_assumed: true`）を配置した。他の12名は生年キーを置かない（国親は裁定 C-3、元親は裁定 C-2、兼定は属性格下げ、ほかは生年主張なし／W-159不明）。
   - **義継の `minor: true`**: 年齢の出典は無く、W-159／W-166 下書きの「初期幼少」に基づくモデル上の仮定であることを `shikoku.json` に明記した。
   - **官途・改名の非遡及**: 河野通宣の1560年10月任官「左京大夫」および香川之景の後年改名「信景」は表示名に含めない。
4. **系譜・関係と `abdication.json` の扱い**:
   - 9家（8家＋`sogo-house`）、13出生所属（養子 `adoption` なし）、2父子（国親→元親、一存→義継）を配置した。一存の十河家養子（S09記載）は最終判定 W166-R24 の根拠文が兄弟関係のみを認めているため world に置かずサイドカーへ記録した。義継は `sogo-house` 出生とし三好本宗家の `heirs` に入れない（#78 裁定4）。`data/national/sources/kinai.json` の `W159-YOSHITSUGU-PARENT` は判定（`held`）を変えず `W166-R26` 参照の注記のみ追記した。
   - 裁定 C-1（長浜初陣の月内順序）のため、`world.relations` への追加は0件。
   - **`abdication.json`**: 四国の8家はすべて仮勢力（家督譲渡の評価対象外）であり `prior_split_authority` を置かないため、`miyoshi-house` と同じく `data/national/sources/abdication.json` には未登録のまま維持した（既存検査・挙動への影響なし）。
5. **期間外観測（単位6）**:
   - 1582年四国方面軍は実行期間（1573-12まで）の外にあるため `trace_targets.json` には入れず、`shikoku.json` の `observations`（`obs-1582-shikoku-expedition`）に発進地 **住吉・大坂・岸和田（堺ではない）**（根拠: `docs/ROADMAP_nationwide.md` 2026-12-09訂正）と前提条件（期間延長・#32 方面軍・C-4 渡海機構）を記録した。
6. **既存契約検査の更新（期待値の緩和なし）**:
   - `ui/src/data/stubs127.data.test.ts`: 件数のみだった勢力・人物検査を、基準（`c67ad04`）の全 ID 集合 ∪ 四国追加分の完全一致（24勢力・123名）へ置き換え、`mori`・`amago` 固有の検査は維持した。
   - `ui/src/data/national.data.test.ts`: `SIDECARS`・`REVIEWED` に `shikoku.json`、地域一覧に10拠点を追加し、`miyoshi-yoshitsugu` の不在検査を「`heirs` に無く十河側に属する」へ更新、V1〜V5（V2a 反例テストを含む）を追加した。
   - `ui/src/components/NationalViewer.browser.test.tsx`: 三好支配の塗り面数を畿内2＋四国2＝4面へ更新し、全国シートでの10拠点・8仮勢力（「（仮）」付き）表示および中部シート非表示の検査（V9）を追加した。世界の結果に対する期待値は一切緩めていない。（2026-12-26 の裁定で、スマホ幅の標準ズームでは仮勢力の名札を隠す。[記録](decisions/2026-12-26_compact-map-labels.md)）

## 3. 検証結果と再現手順（2026-12-15）

| 項目 | コマンド | 結果 |
|---|---|---|
| V1〜V5（入力照合・配置一覧・V2a属性完全一致・反例・133件・重複/共有ID） | `cd ui && npx vitest run src/data/national.data.test.ts src/data/stubs127.data.test.ts src/data/worlds.test.ts` | 3/3 ファイル・51/51 テスト通過（反例テスト全件捕捉） |
| V2b（既存分不変） | 基準 `c67ad04` の `world_1560.json` と全16勢力・110人物・56地域・relations・lineage 先頭部分を比較 | 欠落0・値差0（候補は24勢力・123人物・66地域） |
| V6（分岐 A・80 run 回帰比較） | 基準 `c67ad04` 対 候補（振幅 0/10/20/40 × シード 0..19）で設計 §6 手順1〜6 を全件実行 | **80/80 合格、mismatches: 0、aborted_runs: 0**。既存地域・勢力の月末射影は全月一致。全80 run で国親病死1件（振幅0: 全20 run が1562-04、振幅10: 1562-03〜05、振幅20: 1562-03〜06、振幅40: 1562-01〜08）と同月元親継承1件・`pat-1561-yoshitatsu-death` の `non_match` 1件を確認。当該2出来事と1照合のみ除外し ID 再マップ後、年代記全文と命名全件が基準と完全一致・孤立参照0 |
| V7（全国版4軸ゲート） | `cd ui && npm run gates -- --world ../data/national/world_1560.json --reference ../data/national/reference.json --trace-targets ../data/national/trace_targets.json --patterns ../data/patterns/s0_patterns.json --eval-cases ../data/integration/naming_eval_cases.json --extra-patterns ../data/national/patterns.json --extra-eval-cases ../data/national/naming_eval_cases.json --amplitudes 0,10,20,40 --seeds 0:20 --check` | 基準・候補とも終了コード0（`invariant_violation_count: 0`、4軸の指標・トレース率・参照事実・誤分類0が完全一致。唯一の差は1562-04同月死去に伴う `evt-1561-yoshitatsu-death.incident_ids` 連番のみ） |
| V7（統合テスト） | `cd ui && npm run test:integration` | 12/14 ファイル・116/119 通過（アサーション失敗0）。残り3件（`national.integration.test.ts` 2件、`succession.integration.test.ts` 1件）はローカルVM負荷による `TestTimeoutError`（既定60s/120s超過）のため未合格扱いとし、同一コミットの CI で既定上限内の完走を確認する |
| V8（型検査・高速層・Python検証） | `cd ui && npm run typecheck && npm test && npm run data:py` | 型検査0エラー、Python pilot 15/15・資源検証 17/17 通過。`npm test` は28/29ファイル・1003/1004通過（アサーション失敗0）。`src/data/worlds.test.ts` の1件（`全地域に拠点があり、全 campaign の起点・目標が拠点に解決できる`）は単独実行では2.5秒で8/8通過した一方、並列実行の `npm test` ではローカルVM負荷により既定5000msの `TestTimeoutError` となったため未合格扱いとし、同一コミットの CI で確認する |
| V9（ブラウザUI・地図座標不変） | `cd ui && npm run test:ui` ＋ 基準 `c67ad04` との `NATIONAL_GEO.sites` 座標比較 | **11/11 ファイル・101/101 テスト通過**。既存58拠点の表示位置（`display`/`marker`）差分0、全国シートに10拠点・8仮勢力（「（仮）」付き）表示、中部シート非表示を確認 |
| V10（世界線レコード） | `cd ui && npm run worldline && npm run worldline -- --check` | 合格。`docs/worldline/national_1560.md` の差分は入力指紋（`world_1560.json` `9edd61a83dc2`→`06529df3ba5d`、`ui/src/engine/**/*.ts` `3964c4dbb879`→`8897f01dcc20`）、四国10拠点・8仮勢力（長宗我部の1562-04国親→元親継承を含む）およびシード0ダイジェスト1行のみ。既存支配・当主・トレース・参照事実の差分0 |
| V11（仮置き生成器） | `python3 scripts/stubs/build_stubs.py --check` | `一致` |
| V12（不変範囲） | `git diff --stat origin/main -- ui/src/engine/incident/ data/integration/ data/national/trace_targets.json data/golden/` | 差分0 |

## 4. 残る事項（Issue #92 を閉じない理由）

- 裁定リスト4件（C-1: 長浜初陣の月内順序と長宗我部–本山交戦、C-2: 元親の生年1539/1538、C-3: 国親の生年1504、C-4: 渡海接続と国郡の重層領有）は未裁定のため未配置のまま `shikoku.json` に記録済み。
- 属性格下げ1件（一条兼定の生年1543）および保留26件・初期配置未確定6名・`future_hold`（牛福丸）は未配置のまま保持。
- 8家の `stub` 解除、四国内の隣接・渡海接続、資源の本データ化、1582年四国方面軍のトレース目標化（期間延長・#32・C-4後）は後続作業とするため、PR は `Refs #92` とし Issue クローズはオーナー判断に委ねる。
