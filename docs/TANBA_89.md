# 丹波・播磨・備前・摂津北部の統合記録（Issue #89、単位5、2026-12-14）

- 対象 Issue: https://github.com/ypsilonmeister/history-sim/issues/89
- 基準コミット: `d4cb1f3`（#152 九州統合後、#150 のルール版 `e4-0.21`・#151 四国・#149 北陸を含む。2026-12-15 に追随して測り直した。ルール版 `e4-0.21`、エンジン・golden は本PRでは変更なし）
- 入力データ（SHA-256）:
  - `W-164_draft.md`: `93d57443630ea6aba99f6366fa43b6633cfdb30faad7ac2f00b182541b2d0b4e`
  - `W-174_report.txt`: `5c397edd896c5de82d6d7afcf5bf35e5b6b06a45e33689ea46799b88acf63551`
  - `final-checks/tanba.md`（つむぎ最終チェック、2026-12-14）: `b69f2a8dbc5bef70343c05d72bba31469da0b837ef118e48f0e0844acaf2e24b`

## 1. W-174（134件）と最終チェック（139件）の差分

本体134件（人物34・関係37・出来事24・地域35・構造4＝採用55／注記つき採用49／格下げ0／保留30）は W-174 の判定を全件追認した。最終チェックで増えた5件は §11-19 の生年個別判定であり、合計は **139件（採用55／注記つき採用51／格下げ1／保留32、重複0件）** となった。

| 対象 | W-174 / 下書き | 最終チェック（2026-12-14） |
|---|---|---|
| `naito-joan` 生年（1550） | `secondary_wiki`（未到達扱い） | 注記つき採用（配置可、`official_secondary`・`uncertain`、月不明は1月＋`month_assumed`）。ただし人物自体が幼少・初期保留のため world 未配置 |
| `araki-murashige` 生年（1535） | 下書き未入力 | 注記つき採用（配置可、`official_secondary`・`probable`、`apedia` で確認）。ただし人物自体が STR-01 により world 未配置 |
| `takayama-ukon` 生年（1552） | 下書き入力（1552） | 格下げ（world に入れない。1564年12歳受洗からの逆算であり直接表記でない。1552／1553 を `alternatives` に併記） |
| `ukita-naoie` 生年（1529） | 保留（軍記伝承） | 保留（変更なし） |
| `akai-naomasa` 生年 | 保留（典拠未特定） | 保留（変更なし） |
| 地域 ID 衝突2件 | 仮置きで旧 ID | `funai` → `funai-tamba`、`toishi` → `toishi-bizen` を必須処理化 |
| 出典 S10 | 下書き時アクセス失敗（`cited_only`） | 2026-12-14 に本文を開いて `viewed`・`official_secondary` を確定 |
| 追加出典4件 | 下書き出典台帳に未登録 | `W174-APEDIA`・`W174-ITAMI`・`W174-OKAYAMA-CASTLE`・`W174-NIIMI` を登録・本文確認 |
| `W164-R05` 相互参照 | W-159 未接続 | `tanba.json`（`W164-R05`）と `kinai.json`（`matsunaga-hisahide`）に `cross_batch_ref` を相互記録 |
| 裁定リスト4件 | 未分離 | 波多野当主（`hatano-harumichi`/`W164-R01`）・池田当主（`ikeda-katsumasa`）・別所安治（`bessho-yasuharu`）・赤松宗家と龍野の境界（`W164-R12`/`akamatsu-masahide`）を未配置で分離 |

## 2. world への配置と分岐の帰結

- **配置した項目（1名のみ）**: `naito-sokatsu`（内藤宗勝、`faction: "miyoshi"`、`role: "lord"`、W-164 の `stats_proposal` 77/70/74/76/78/65 を調整値として適用、生年・没年は置かない）。人物判定と三好長慶への奉公 `W164-R06` がともに採用。
- **分岐 A（荒木村重 `araki-murashige`）— 未配置**: 最終チェックの `STR-01`（採用）が「1560-05 の直接奉公先を未確定（hold）とし、三好直臣と固定しない」をそのまま追認したため、`world_1560.json` に置かず `tanba.json` に `in_world: false` で記録した。**Issue #89 本文の「1560年時点の位置づけは三好家臣」との食い違い**は、三好の `retainer` に置くと指揮官任命（`freeCommanders`）が有効になり台帳注記では抑止できないため、最終チェック `STR-01` を優先して未配置とした。
- **分岐 B（浦上宗景・宇喜多直家・天神山城）— 未配置**: 最終チェックの `STR-02`（採用）が浦上を含む17仮勢力 ID を一括して `faction_ids_uncommitted` に留め、浦上を外す例外明示が無いため、新勢力 `uragami`・局地拠点 `bizen_tenjinyama`・`uragami-munekage`・`ukita-naoie` は置かない。
- **3か国と出来事**: `tamba`・`harima`・`bizen` は無支配（`controller: null`）の仮置きを維持する。24件の出来事はすべて `data/national/sources/tanba.json` の `observations` に `scored_in_fitting: false` で記録し、`trace_targets.json` には追加しない。

共有する出来事の正本は `mori.json` の `evt-1566-mimura-death`（`W164-E11`、三村家親の死去の部分のみ）と `evt-1567-myozenji`（`W164-E12`）である。`tanba.json` の2件は判定記録として残す。`W164-S10` は本文を確認したが、両件の年は記載が無く、年は高梁市公式（`W165-S04`）による。

再判定が必要な点: `takayama-ukon:birth_year` の格下げ理由は「直接表記でない」を含むが、`W164-S18` の本文には「1552年、摂津の国高山（豊能町）で生まれる。」と直接書かれている。判定は格上げしていない。

## 3. 地点 ID 改名と台帳の整合

| 旧 ID | 新 ID | 残す側 |
|---|---|---|
| `funai`（丹波・船井郡） | `funai-tamba` | 豊後の府内は九州統合（#152）が `funai-bungo` へ改名済み。丹波側も Issue #89 の指定どおり改名する |
| `toishi`（備前・砥石城） | `toishi-bizen` | `takeda.json` の `toishi`（信濃・戸石城） |

- `scripts/stubs/build_stubs.py` の改名表 `PLACE_RENAMES`（九州側と共通）に丹波の2件を置き、下書きと検証の結合後に改名する。丹波は `draft_id`、九州は `former_id` のみに旧 ID を残す。`data/national/sources/stubs_tanba.json` は再生成した。
- `kozuki`（播磨・上月城）は `stubs_chugoku.json` 側の「W-164既存ID再利用」と同地点であり、改名せず `ui/src/data/stubs127.data.test.ts` の理由つき許可表で管理する。
- `tanba.json` を地点判定の正本とし、`stubs_tanba.json`（W-174 原値）との種別差2件（`toishi-bizen`: `compiled` → `unverified`、`takayama-settsu`: `official_secondary` → `compiled`）を閲覧済み出典規則に基づき明示した。

## 4. 検証結果（2026-12-15 実測）

| 段 | 内容 | 結果 |
|---|---|---|
| V0 | `final-checks/tanba.md` の機械読取 | 139件（採用55／注記つき採用51／格下げ1／保留32）、重複0件 |
| V1 | 判定遵守と2分岐（`national.data.test.ts`） | 139件全登録、荒木2分岐・浦上2分岐を固定データで検査、実配置は `naito-sokatsu` 1名のみ、保留・格下げ・裁定対象は world に0件 |
| V2 | 出典・種別・注記（`national.data.test.ts`） | 追加出典4件と S10・S18 を本文確認（`viewed`・`official_secondary`）、全 `official_secondary`/`compiled` が同種の閲覧済み出典を保持、注記・解決・`observations` 24件すべて合格 |
| V3 | 改名と参照先（`build_stubs.py --check`・`stubs127.data.test.ts`） | `stubs_*.json`（`stubs_tanba.json` を含む）は再生成で差分なし。`build_stubs.py --check` 自体は終了1で、不一致は `world_1560.json` と `map_sites.json` の2件。`origin/main`（`d4cb1f3`）単体でも同じ2件で終了1になる既存事象（本PR以前から）。world・地図・辞書・目標・世界線レコードに旧 ID 参照0件。圏間重複は、仮置きと同一バッチの正本台帳の組を除き、理由つき許可表のみ（北陸の `hokuriku.json` と `stubs_hokuriku.json` も同一バッチの組） |
| V4 | 時代の逆流（`national.data.test.ts`） | 没年・1565以降の結果・直家独立・荒木離反・受洗のいずれも world に0件 |
| V5・V6 | `compare-worlds.ts --stubs127`（振幅0/10/20/40 × seed 0..19） | 基準（143名、SHA-256 `ffce0ce155ca`）と候補（144名、SHA-256 `b7d0cabb29fd`）で **80/80 run 一致（`mismatches: 0`、中断0件）** |
| V6（run 照合） | `compare-trace-runs.ts`（80 run × 10目標・6参照事実） | `errors: []`、`regressions: []`、`trace_diffs: []`、`fact_diffs: []`。複製で `(amplitude=20, seed=0, evt-1560-okehazama)` を書き換えた検出試験で終了コード1・回帰1件を検出 |
| V7 | `npm run gates --check`（振幅0/10/20/40 × seed 0..19） | 基準・候補とも終了コード0、ゲート出力の JSON の差は `world`・`inputs_sha256` のみ |
| V8 | 回帰テスト一式 | `typecheck` 0エラー、`npm test` 29/29ファイル（1036/1037テスト（`worlds.test.ts` の1件は全体実行で5秒の上限に達する。`origin/main` 単体の全体実行でも同じ1件が同じ理由で落ち、単独実行では約2.5秒で合格する））、`test:ui` 11/11ファイル（102/102テスト）、`test:integration` は既定の上限で 116/120（`national.integration.test.ts` の3件と `succession.integration.test.ts` の1件が時間切れ。残り12ファイルは合格）。上限を緩めた一時コピー（コミットしていない）で両ファイルを再実行すると 22/22 合格。基準 `d4cb1f3` 側の統合テストの所要時間は測っていない、`data:py` 15/15・17/17全合格、golden 差分なし |
| V9 | 世界線レコード（`npm run worldline`・`--check`） | 差分は `world_1560.json` の入力指紋のみ（`ffce0ce155ca` → `b7d0cabb29fd`）。支配・当主・トレース・参照事実は不変 |
| V10 | 表示（地図・シート） | 分岐 B 未実施のため拠点・勢力色の追加なし。全国シート・中部シートとも変化なし（`worlds.test.ts` 8/8・`test:ui` 11/11合格） |
