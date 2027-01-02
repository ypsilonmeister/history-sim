# 戦国箱庭 — エンジン & ビューア

`data/` の JSON（`data/national/`・`data/owari/`・`data/integration/`・`data/patterns/`）を読み込んで動く静的アプリ（Vite + React + TypeScript）。画面は発生型ビューア。

```sh
npm ci
npm run dev        # 開発サーバー
npm test           # 速い層: L1 エンジン(golden 含む) + L2 データ検証 + L3 node 部品（Python・ブラウザ不要）
npm run test:ui    # L3 UI（Chromium。state fixture の部品テストと、短い fixture 世界での <App /> の操作）
npm run test:integration  # L4 統合: 実データの全走行・世界の結果・4軸ゲートの合否（node のみ。ブラウザは使わない）
npm run test:all   # typecheck + test + test:ui + test:integration + data:py
npm run data:py    # Python の検証（validate.py、tests.test_resources、tests.test_map_paths）
npm run gates      # 4軸ゲートの実測（例: -- --seeds 20:120 --deaths --out-md gates.md。--check で不合格なら終了コード 1）
npm run fit        # パラメータのフィッティング
npm run search:spine -- --help  # 全国版の既存合格を守る設定探索
npm run shake -- --help  # 能力値を揺らして合格の崩れやすさを見る
npm run sensitivity # 感度の観測（判定ごとの margin。合否には使わない。§11-73）
npm run golden     # golden の更新（-- --check でずれを検出）
npm run build      # 型チェックして dist/ へ静的出力
npm run bundle:check # 初回ロードの分割と転送量の上限を検査（CI）
npm run preview    # dist/ を配信
```

- `src/engine/` は UI に依存しないエンジンの**正本**（DESIGN.md §12）。Python の `engine/` は凍結した参照実装で、更新しない。
- `src/engine/incident/` は発生型エンジン。詳しくは「発生型エンジン」の節。

## 「もしも」で遊ぶ

画面下の「もしも」を開くと、選んだ世界で使えるお題と手入れの内容が並びます。「このお題で始める」を押すと、シード・振幅・実験機構を保ったまま、開始月にまとめて投入します。特定の合戦や人物の生存を固定する機能ではありません。

手入れが既にあるときは、置き換える前に確認します。適用後は通常の手入れと同じく、個別に削除したり、「すべて消す」で無介入に戻したりできます。

## 開発の道具

### 走行の比較 `npm run diff`

2つの走行を比べ、背骨の合否の変化、最初に分かれた月の出来事と判断、盤面が最初に違う月、期末の支配・当主・生死、出来事の件数を出す。

```sh
npm run diff -- --set WAR_STALEMATE_MONTHS=36          # 現行の既定と、設定を変えた走行
npm run diff -- --base origin/main                     # 指定の版と、作業ツリー（コード・データの変更の影響）
npm run diff -- --set KEY=VALUE --seeds 0:20 --controls --out report.md
```

- `--config '<JSON>'` でまとめて指定できる。設定は作業ツリー側にだけ適用する。表の値（`CROSSING_DEFENSE` など）は書いた欄だけを既定に重ねる。
- `--seeds` を付けると、振幅を振った分布（既定は振幅10）の項目ごとの合格数も比べる。
- `--controls` は匿名化・時間ずらし・中断再開の一致を確かめる。
- `--world owari_1552` などで他の世界も比べられる（背骨は全国版だけ）。
- `--base` は一時の git worktree にその版を展開して走らせる。依存は手元の `node_modules` を使うので、依存を変えた版どうしの比較には向かない。
- 多数の設定を順位表にするのは `scripts/sweep-params.ts`。

### 籠城の兵糧と開城月を調べる

```sh
node scripts/run-ts.mjs scripts/measure-siege-stock.ts
node scripts/run-ts.mjs scripts/measure-siege-stock.ts '{"SUPPLY_STOCK_CAP_PERCENT":14,"SIEGE_SUPPLY_ENABLED":1}'
```

全国版を振幅0・シード0で1回走らせ、背骨・トレース・参照事実と攻囲ごとの記録をJSONで出す。[比較例と再現手順](../docs/decisions/2027-01-01_issue-280_siege-stock.md)

- `stockMonths` は開始月末の守備兵数と在庫だけから見積もった消費月数。籠城中の消費を無効にすると `null`。別の作戦へ送った地域在庫は `sentToFront` で確認できる。
- `elapsed` は開始月から最終観測月までの差。`exit` が `surrender` なら `cause` は兵糧切れ（`stock`）、兵数比に応じた期間の経過（`duration`）、同時成立（`both`）のいずれか。支配交代や撤退などで開城せずに終わった場合、期末も攻囲中の場合（`censored`）は `cause` が `null`。

### 能力値を揺らして合格の崩れやすさを見る `npm run shake`

開始時の全員の能力値に −5〜+5 を加え、既定で合格する背骨が何回残るかを数える。振幅0、シード0、介入なし。世界データは変更しない。

```sh
npm run shake -- --until 1560-06                        # 早い項目だけを数秒で見る
npm run shake -- --until 1560-06 --explain spine-01     # 落ちる最小の変更を探す
npm run shake -- --seeds 0:7 --out-json shake.json      # 通期は番号を分けて並べられる
```

- `--size` で幅、`--seeds` で揺れの番号、`--stats` で能力を選ぶ。人物や家は選べない。
- `--explain` は、それだけで項目が落ち、どの1つを戻しても落ちなくなる変更を出す。1回の絞り込みに数十走行かかるので、`--until` をその項目の時期の少し後にする。ほかの組でも落ちることがある。
- 残った回数は規則の弱い場所を探すための数で、史実の確率ではない。能力値を選ぶためには使わない。

### 全国版の既存合格を守る設定探索 `npm run search:spine`

振幅0、シード0、介入なしで、一般パラメーターの組み合わせを各1回走らせる。既定値は変更しない。まず `--dry-run` で走行数と候補を確認する。

```sh
npm run search:spine -- --axis INVASION_THRESHOLD=119,121 --axis BASE_LOSS_PERMILLE=199,201 --dry-run
npm run search:spine -- --axis INVASION_THRESHOLD=119,121 --axis BASE_LOSS_PERMILLE=199,201 --out-md search.md --out-json search.json
```

- `--axis KEY=値,値` を軸ごとに指定する。`fit` で許可した一般設定の非負整数だけを受け付ける。キー一覧は `--help`。各軸に既定値を加えて重複を除くので、上の例は3×3の9走行。上限は既定で64走行、`--max-runs N` で変更できる。
- 番号0が既定。背骨・トレース・参照事実の既存合格を1件でも失うと順位から除外する。順位は必須合格数、背骨合格数、共通項目の時期のずれの小ささの順。出力先を指定しなければMarkdownを標準出力に表示する。
- 近傍は1軸だけ候補値を数値順に一つ動かした点。表の二つの分数は、近傍のうち既定の合格を守った割合と、さらにその点の追加合格も守った割合。探索範囲の端では分母が小さくなる。
- JSONの `conditions` に軸の既定値と入力ファイルのハッシュ、`rows` に各点の設定差分・項目別の判定・時期のずれ・近傍の番号を残す。候補の詳しい因果は `npm run diff -- --set KEY=VALUE` で追える。[設計と実測例](../docs/decisions/2026-12-31_issue-442_parameter-search.md)

#### 不合格の項目が許容期間まで何か月かを見る

結果の「既定で未合格の項目と許容期間までの距離」では、既存合格を守った点に絞り、項目ごとに最も近い設定の番号をすべて示す。番号0も比較に含む。たとえば南近江の史実の基準は1568年9月、許容期間の終わりは1569年9月。1571年1月に取得した場合、史実の基準からは28か月、許容期間からは16か月遅い。取得が期間内でも、保持を失えば不合格になる。

- JSONの `rows[].measurement.spine[]` で `offset` は史実の基準期間からのずれ、`windowGap` は許容期間からのずれ。単位は月で、負は早い、正は遅い、0は期間内。採点月なし・打ち切り未達・測れない場合は `windowGap` が `null`。条件は `status`、`reasons`、`notes`、`inputs` で照合できる。
- `proximity[]` の `distance` は項目ごとの最小絶対値、`closest` はその点の番号。比較できる月がなければ `null` と空配列になる。判定や探索順位に距離を加点しない。[24点の比較と再現手順](../docs/decisions/2027-01-01_issue-445_spine-window-distance.md)

### PR 前の確認 `npm run preflight`

型チェック、`npm test`、`bundle:check`、golden と世界線レコードのずれ、Python のデータ検証を順に実行し、落ちても最後まで走って結果を一覧にする。`-- --full` は `test:ui` と `test:integration` も実行する。`-- --fix` は先に世界線レコードを再生成する。golden は `origin/main` との分岐点から `RULE_VERSION` を変えたときだけ再生成する。

## 読み込みの分割

世界ごとのデータと「中部」シートの地形は、必要になったときに動的 import で読み込む（`src/data/worldSource.ts`）。`main.tsx` から届くモジュールは `src/data/worlds.ts`（全世界を静的に束ねる、テストと CLI 用の窓口）を import しない。世界を足すときは `worldCatalog.ts`・`worlds/`・`worldSource.ts`・`worlds.ts` と `scripts/check-bundle.mjs` の配置表を更新する。

時間の計測は `node scripts/measure-load.mjs <dist> [<比較する dist>] --runs 5`（CI では動かさない）。計測値と判断の理由は [docs/LOADING_156.md](../docs/LOADING_156.md)。

## 発生型ビューア

- `src/engine/naming/` は命名器、`src/engine/integration/` は実行・参照照合・4軸ゲート・フィッティングと、画面用のキーフレーム・世界線比較・ダイジェスト。計測の CLI は `scripts/`（ファイル I/O は CLI 側だけで、`src/engine/` は `node:*` に依存しない）。
- 月末状態は6か月ごとのキーフレームから再実行して作る。月ごとの全スナップショットは持たない。
- 標本は IndexedDB（`history-sim-viewer`）に保存する。
- 「設定 → この世界線の共有リンクをコピー」で、実行済みの世界・seed・振幅・手入れ・実験機構を共有できる。コピーできない端末では表示されたリンクを選択する。受け手は先頭月から再演する。標本の追加・上書きはしない。
- 共有条件は URL の `#worldline=` 以下に置く（上限8,192文字、手入れ48件）。結果自体や端末内の標本名は含めない。リンクを知っている人には条件が読める。ルール・入力データ・再演結果が合わなければ理由を表示し、勝手に別の世界線を開かない。`?world=` だけのリンクは従来どおり。
- 発生型エンジンに引き戻し機構はない。手入れの反応は、同じ seed・振幅の無介入の世界との差分で示す。地図のゴーストもこの無介入の世界で、史実ではない。
- 画面は戦略画面シェル（HUD・地図・右パネル・コマンドデッキ）。シェルのレイアウトは `styles/layout.css`、発生型の指定は `styles/incident.css` に書く。表示部品は `components/incident/`、エンジンの型から表示モデルを作る純関数は `src/adapter/`。
- 命名された大事件（完全一致・部分一致と差異）と無名の大事件は、再生・「次の月」・手入れの直後にカットインで出る。表示中は再生が止まる。完全一致で場所が分かるときは、その地点か地域の拠点を拡大し、カードが閉じると元の位置と倍率に戻る。家督交替も同じ枠（`CutInFrame`）で表示し、部分一致と同じく3.2秒で自動的に閉じる。クリックか「飛ばす」で1枚ずつ送れ、表示中も月を移動できる。
- 地図はドラッグで移動。2本指のピンチは指の中点、ホイールと Ctrl＋ホイールはカーソルを中心に拡大縮小する。倍率は全国が0.85〜8倍、中部と桶狭間が0.85〜4倍。
- 操作部品は DOM に1つだけ置き、PC・観察モード・スマホ縦横はグリッドの切り替えで対応する。

## 発生型エンジン（`src/engine/incident/`）

React / DOM / `node:*` に依存しない。状態・記録のキー名はスネークケース。

```sh
npx vitest run src/engine/incident/                       # 発生型のテスト
npx playwright install chromium && npm run test:ui   # headless Chromium での実行確認
```

### 版と golden

`src/engine/golden/golden.json` は、固定した入力（発生型・命名器・統合）の出力の SHA-256。テストはこれと比較して、意図しない意味論の変化を検出する。golden が示すのは「以前の TS と同じ」ことまでで、Python との一致の根拠は切替時の記録（[docs/PARITY_FINAL.md](../docs/PARITY_FINAL.md)）だけ。

意味論を意図して変えるときの手順:

1. TS を変える。
2. 版（`incident/rng.ts` の `RULE_VERSION`）を上げる。版の違うスナップショットは読み込みを拒否する。
3. `npm run golden` で `golden.json` と `incident/fixtures.json` の導出行（版・乱数見本・最終ハッシュ）を更新し、変わったケースが意図どおりか確かめる。

`fixtures.json` の入力（runs / stages など）は静的なファイルで、ケースを足すときは直接編集してから `npm run golden` を実行する。

### 入力の制約

1. 安全整数（±(2^53−1)）を超える値、非整数、0 以下の除数になる状態計算は例外にする。
2. `world_seed` は安全整数、`amplitude` は 0 以上の整数。`bool` は拒否する。
3. JSON を読むと `1.0` は `1` と区別できないので、整数の欄の `5.0` は受け付ける。
4. 未知の config キーは `IncidentValueError`。
5. `canonical_state_hash` は安全整数でない数値を含む状態を拒否する。
6. `__proto__` という ID は扱えない。

## テストの階層

| 層 | 置き場所 | 実行 |
|---|---|---|
| L1 エンジン単体（人工 fixture + golden） | `src/engine/**/*.test.ts` | `npm test` |
| L2 データ検証（走らせずに読むだけ） | `src/data/**/*.test.ts` | `npm test`、`npm run data:py` |
| L3 UI（fixture を渡す部品テスト・短い fixture 世界での `<App />`） | `src/components/**/*.browser.test.tsx`、`src/adapter/*.test.ts` | `npm run test:ui`、`npm test` |
| L4 統合（実データ全走行・世界の結果。node のみ） | `src/integration/` | `npm run test:integration` |

`npm test` は「速い層が緑」の意味で、実データの全走行は含まない。統合の合否は `npm run test:integration`。CI では3組（`gates`・`audit`・`rest`）に分けて同時に走らせる。組は `vitest.integration.config.ts` にあり、環境変数 `INTEGRATION_GROUP` で1組だけを走らせられる。指定がなければ全部走る。

L3 で `<App />` を動かすときは、実データの世界ではなく `src/test-fixtures/worlds.ts` の fixture（期間は最大 3 か月）を `<App worlds={fixtureSource(...)} />` で渡す。画面に出る世界の結果（最終の支配者・出来事の有無と月・カットインの中身）は `src/integration/viewer.integration.test.ts` で node から確かめる。
