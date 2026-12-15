# 北陸・飛騨データの統合 検証記録（Issue #95）

- 実施日: 2026-12-15
- 基点: `origin/main` = `c67ad049b386`（ルール版 `e4-0.20`）。エンジン規則（`ui/src/engine/incident/`）・`engine/`（Python）・`RULE_VERSION`・golden・`data/integration/`・`data/national/trace_targets.json`・`data/national/reference.json`・越中/能登/加賀/飛騨4か国の無支配状態と既存隣接は変更なし
- 設計根拠: `DESIGN_11.md` §11-12・§11-18・§11-19・§11-26・§11-36・§11-43、Issue #78、Issue #88、Issue #95 [最終チェック判定コメント](https://github.com/ypsilonmeister/history-sim/issues/95#issuecomment-7692833425)

## 1. 入力の検証（V0）

| 入力ファイル | SHA-256（先頭16桁） | 件数 |
|---|---|---:|
| `W-169_draft.md` | `448562424c360e55` | 人物35・地点53・関係44・時系列26・出典30 |
| `W-179_report.txt` | `f55fa5717ad887bd` | 162件（採用79／注記つき採用45／格下げ0／保留38） |
| `final-checks/hokuriku.md` | `65d9b6015bb43729` | **162件**（採用79／注記つき採用45／格下げ0／保留38、ID重複0、裁定リスト5件） |

- `final-checks/hokuriku.md` の JSON 付録（162件）と `W-179_report.txt` 本文の表（162件）を ID 別に機械照合し、判定・`evidence_type`・`confidence`・本文の不一致は **0件**。
- 注記つき採用45件の `[id, verdict, summary]` を ID 順コンパクト JSON（非 ASCII 無エスケープ）で計算した SHA-256 は `125374eee7c83a8dd5e2a298ab43f30040278e1aee7f1b2895cb97d95ad9e99e` で設計の固定値と完全一致。

## 2. 配置と設計判断

### 2-1. `world_1560.json` に配置した4名・2勢力・2局地拠点

| 勢力 | 家（`abdication.json`） | 配置人物（`role`、`birth_month` なし） | 局地拠点（座標・出典） | 拠点帰属の判定 ID と範囲 |
|---|---|---|---|---|
| 能登畠山 `hatakeyama-noto` | `hatakeyama-noto-house`（`insufficient`） | 畠山義綱（`head`）・長続連（`retainer`）・遊佐続光（`retainer`、1560-05 復帰月未確定の注記を保存） | `noto_nanao`（七尾城、`[37.0225, 136.976111]`、全国文化財総覧 [90987](https://sitereports.nabunken.go.jp/ja/90987) 世界測地系） | `nanao`（採用）＋ `W169-R19`（`base`・採用、`basis: source`）: 1560〜1561頃の義綱の城の拠点。国の支配や家臣団の権限は含まない |
| 椎名 `shiina` | `shiina-house`（`insufficient`） | 椎名康胤（`head`） | `etchu_matsukura`（松倉城、`[36.760472, 137.431444]`、全国文化財総覧 魚津市教育委員会『松倉城塁群発掘調査報告Ⅱ』 [13661](https://sitereports.nabunken.go.jp/ja/13661) 世界測地系。参考: 立山黒部ジオパーク公式の松倉城跡座標は `36.755238, 137.437616`） | `matsukura`（採用）＋ `W169-R06`（`base_candidate`・注記つき採用、`basis: inference`）: 椎名氏の拠点（当月占有は未確定） |

- 両拠点は Issue #88 と同型（資源・兵すべて0、`neighbors: []`、地形 `mountain` のモデル値）。国の支配を主張せず、`etchu`・`noto`・`kaga`・`hida` の4国は `controller: null` と既存隣接を維持。
- 能力値は W-169 の提案値（調整値）をそのまま配置し、35名分を `hokuriku.json` に `kind: "stats"`（`evidence_type: "model"`, `confidence: null`）として記録。
- `relations` は追加しない（R01〜R03 は 1560 年春の事象で 5 月の継続戦役は未確定）。
- `uesugi.json` との重複5件（`jinbo-nagamoto`・`shiina-yasutane`・`toyama`・`masuyama`・`matsukura`）および `E-T06`（1560年春の越中出兵）を `see_also` で結び、`uesugi.json` 側は `shiina-yasutane` のみ `in_world: true` に更新、`E-D27`（椎名支援）の向きを #78 規約に合わせて景虎→椎名へ修正。

### 2-2. 最終判定 §4 の人物候補から見送った3名・2城（オーナー確認事項）

| 対象 | 状態 | 見送り理由と再配置条件 |
|---|---|---|
| 三木良頼 `miki-yoshiyori`・三木光頼 `miki-yoritsuna`・桜洞城 `sakurado` | 台帳に `in_world: false` で記録 | 地点 `sakurado` は採用だが、三木と桜洞を結ぶ採用判定（`base`/`base_candidate`）が無い（R35 は叙任・名跡、R36 は父子）。下呂市報告書（S12）第5章結びは良頼の本拠が桜洞城だったか示す史料が無いとし、飛騨市（S03）は古川城とする。読みも報告書抄録の「さくらぼら」が正しいため `reading_note` に記録。再配置条件: 拠点帰属の採用系判定が出るか、オーナーが「三木氏基盤」を局地支配の根拠と裁定すること |
| 神保長職 `jinbo-nagamoto`・増山城 `masuyama` | 台帳に `in_world: false` で記録 | 人物と地点は採用だが両者を結ぶ判定は `W169-R04`（`retreat_destination`、1560春の富山城からの退去先）のみで、5月時点の占有・局地支配の根拠にならない。再配置条件: 拠点帰属の採用系判定が出るか、オーナーが退去先を局地支配の根拠と裁定すること |

### 2-3. 加賀一向一揆（設計入力のみ）と裁定リスト5件

- Issue #95 の方針に従い、顕如・本願寺・尾山御坊・郡中・組中・寄合・後年の上使（杉浦・七里・下間）を通常勢力・人物・関係・家に入れず、`data/national/sources/hokuriku.json` の `design_inputs`（`engine_input: false`）に5層の判定 ID 参照のみを配置した。
- `scripts/stubs/build_stubs.py` と生成物 `data/national/sources/stubs_hokuriku.json` の `kaga_note`、および `DESIGN_11.md` §11-36 を「通常勢力にはしない（#95）。正統性・宗教層の仕組みは #102」へ更新した。
- 裁定リスト5件（A-1 文化庁 S05 年号不整合、A-2 顕如生年配置、A-3 加賀一向一揆機構、A-4 越中・越後境界エッジ接続、A-5 出典語彙と抜粋出典）はいずれも `status: "unplaced"` で `hokuriku.json` の `meta.adjudications` に記録し、裁定対象そのものは world に置いていない。

## 3. 出典台帳（V3）の要約

- `data/national/sources/hokuriku.json` に全162件の判定を収録（`records`: 人物35＋関係44＋構造4＋能力35＋world対応4、`castles`: 地点53、`observations`: 出来事26）。
- 全162件に `final_check`（最終判定原文の無改変コピー）を保存し、注記つき採用45件の `note` は `final_check.summary` と完全一致。
- §11-19 の出典開示度に従い、開いて確認できた公的二次資料を持つ96件を `official_secondary`、辞典・別院沿革等のみ開いた8件を `compiled`（`confirmed` 不使用）、PDF抽出本文のみ（S10・S11）・検索抜粋のみ（S13〜S23）・未閲覧入口（P01〜P04）にのみ依る58件を `unverified`（採用系は確度を一段下げ、保留38件は `confidence: null`）とした。
- 全26件の出来事は `observations`（`scored_in_fitting: false`, `in_world: false`）に置き、`trace_targets.json` の分母は変えていない。

## 4. 検証結果と再現手順（2026-12-15）

| 項目 | コマンド / 方法 | 結果 |
|---|---|---|
| V0（入力照合） | `final-checks/hokuriku.md` JSON と `W-179_report.txt` の機械照合 | 162件、79/45/0/38、ID重複0、不一致0、SHA-256 一致（`65d9b6015bb4`） |
| V1〜V4（データ・判定・加賀・出典・注記ハッシュ・逆流） | `cd ui && npm run typecheck && npm test && npm run data:py` | 型検査0エラー、`npm test` は28/29ファイル・1004/1005通過（並列実行時の `worlds.test.ts` 1件のみ5秒時間切れ、単独実行で8/8通過 3.46s）、`data:py` pilot 15/15・資源検証17/17通過 |
| V5（仮置き保全） | `python3 scripts/stubs/build_stubs.py --check` | `一致`（world・地図・台帳すべて変更後に確認） |
| V6（振幅0不変） | `cd ui && node scripts/run-ts.mjs scripts/compare-stubs127.ts <c67ad04> <candidate> --amplitudes 0,10,20,40 --seeds 0:20` | 振幅0: **20/20** で支配・当主・命名・年代記すべて完全一致、中断0 |
| V7（振幅10/20/40比較＋年代記全件分類） | 同80 run 比較＋ゲート runs 突き合わせ＋18 run 年代記差分分類 | 全60 run で支配・当主・命名が **60/60 一致**、中断0。80 run × 10 目標の `exact`/`passed` 差 **0件**。年代記差が出た18 run（振幅10: seed 1,2,4,15,16,17／振幅20: seed 0,1,2,4,5,16／振幅40: seed 0,1,2,3,4,6、計21件の差分）はすべて年代記長が一致し、**全18 run・全21件が `alliance_rejected` のみ**（既存の非隣接同盟打診規則により打診先が新設勢力へ替わり依然拒否されたもので状態変化なし） |
| V8（UI テスト） | `cd ui && npm run test:ui` | 11/11 ファイル・100/100 テスト通過（85.4s） |
| V8（統合テスト） | `cd ui && npm run test:integration` | 13/14 ファイル・117/119 テスト通過。残り2件（`national.integration.test.ts` の `振幅0で既存9件と第四次川中島…` および `対照: 上杉の予定を空にすると…`）はローカル VM 速度で既定120s/60s上限を超過。単独実行で前者の合格（165.6s）、同等条件スクリプトで後者の合格（67.2s、西保持 20/19/17/19・侵攻 20/17/13/12）を確認。既定上限での完走は CI で確認する |
| V9（全国版4軸ゲート） | `cd ui && npm run gates -- --world ../data/national/world_1560.json --reference ../data/national/reference.json --trace-targets ../data/national/trace_targets.json --patterns ../data/patterns/s0_patterns.json --eval-cases ../data/integration/naming_eval_cases.json --extra-patterns ../data/national/patterns.json --extra-eval-cases ../data/national/naming_eval_cases.json --amplitudes 0,10,20,40 --seeds 0:20 --check`（基準 `c67ad04` と候補の両方） | 基準（`inputs_sha256.world = 9edd61a83dc2...`）・候補（`36815bc5b86f...`）とも終了コード0。両版80組・欠損/重複/中断0。`evt-1561-kawanakajima4` を含む10目標 ID が一致、`exact`/`passed` 差0、`classification`/`determinism`/`generation`/`unverified_scope` 完全一致 |
| V10（世界線レコード） | `cd ui && npm run worldline && npm run worldline -- --check` | 合格。`docs/worldline/national_1560.md` の差分は入力指紋と新設2拠点（`noto_nanao`・`etchu_matsukura`）・2勢力（`hatakeyama-noto`・`shiina`）の追加行のみ |
| V11（地図表示） | Chromium にて中部・全国両シートを描画しスクリーンショットとバウンディングボックスを確認 | 両シートで「七尾城」「松倉城」と「能登畠山」「椎名」（凡例・支配チップ・当主名）が表示され、既存ラベルとの重なり0件 |

## 5. 残る事項

- 三木良頼・光頼（桜洞城 `hida_sakurabora`）および神保長職（増山城 `etchu_masuyama`）の扱い（局地支配の根拠追加またはオーナー裁定）。
- 裁定リスト5件（A-1 文化庁 S05 年号不整合、A-2 顕如生年配置、A-3 加賀一向一揆の機構 #102、A-4 越中・越後の境界エッジ接続 #136、A-5 出典語彙と抜粋出典 S10〜S23 の原典確認）。
- 保留38件および S13〜S23・P01〜P04 の原典照合。
