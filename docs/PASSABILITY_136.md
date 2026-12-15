# 辺の通行可能性と侵攻の目標価値対コスト（Issue #136）

## 基準（`$BASE`）

- 実装前の基準コミット（`$BASE`）: `d4cb1f3a5b5c2a2a0912db6da808ee80e15cc960`（`d4cb1f3`、2026-12-15 の `origin/main`）
- `RULE_VERSION`: `e4-0.21`（本 PR では据え置き）
- `RNG_SALT`: `e1-0.1`
- `$BASE` の `ui/src/engine/golden/golden.json` 群別件数:
  - `incident_runs`: 132
  - `incident_stages`: 101
  - `incident_sweep`: 1520
  - `state_hashes`: 3
  - `py_json`: 3
  - `genealogy`: 19
  - `naming`: 84
  - `integration`: 10

## 範囲外の明記

- `docs/HOKURIKU_95.md` の裁定リスト A-4（越中・越後の境界エッジ接続）は今回の範囲外。`etchu~echigo` に経路の格は付けず、境界エッジの追加も扱わない。
- 除外中の4辺（`kai~musashi`・`hida~shinano_south`・`musashi~shinano_south`・`echizen~kaga`）は本 PR では世界に復帰せず、計測用に組み立てて評価する。`musashi~shinano_south` は §4-2 の出典対象外のため格なし（`unknown`）として扱う。摂津の2辺（`harima~settsu_akutagawa`・`settsu_akutagawa~tamba`）は局地拠点の都合（#88）により計測にも含めない。

## 計測計画（実行前に固定）

### 共通条件

- 振幅0は決定的（検証ではなく当てはめの確認）。
- 振幅>0（10・20・40）はシード 0〜9 を調整用、シード 10〜19 を評価用に分けて集計する。

### M1: 因子分解（16組）

- 世界: `{現行の辺, 4辺を復帰（excluded_edges の摂津2辺を除く4辺を足し、passage 記録の格を補う）}`
- 層: `{C: 0/1} × {A: 0/1} × {B: 0/1}` の計16組
  - C 有効: `PROVISIONAL_VACANCY_CLOSED: 1`
  - A 有効: `ROUTE_PASSAGE_ENABLED: 1`（`ROUTE_TROOP_CAP`・`ROUTE_SUPPLY_PERCENT`・`ROUTE_HOLD_PERCENT` は既定表）
  - B 有効: `TARGET_RESOURCE_WEIGHT: 25, TARGET_COST_WEIGHT: 25`（位置の重みは 0、閾値に効かせる `TARGET_VALUE_IN_THRESHOLD: 1`）
- 振幅: `0, 10, 20, 40` × シード `0..19`（計 1,280 走行）
- 指標: 仮置き地域への侵攻 run 数（地域別）、武田の西・南侵攻 run 数、総出兵数、再戦数、当主戦死数、1567-12 の主要支配。

### M2: C＋4辺復帰の受け入れ線

- 振幅0・シード `0..19` で `$BASE` と比較:
  - (a) 既存18地域の月末 `controller`・`occupier`
  - (b) `$BASE` の全勢力の月末 `status`・`head`
  - (c) 年代記の全文
  - (d) 命名の結果

### M3: C の振幅>0の影響

- `measure-invasion.ts --config '{"PROVISIONAL_VACANCY_CLOSED":1}' --compact`（`--summary` なし）と `$BASE` の比較。
- 指標: 武田の西・南への侵攻 run 数と上限（0/4/6/7、§11-20）、出兵・再戦・当主戦死（`totals.headDeaths`）の前後比較（シード 0〜9 と 10〜19 を分けて記録）。

### M4: 仮置き地域への侵攻 run 数と取り手

- `docs/STUBS_127.md` と同じ表を `$BASE` で取り直し、16組の主要条件と並べる。

### M5: 史実の出兵

- 桶狭間 exact、越山、川中島。全国版、予定なし対照（`--control`）、北条フィクスチャ（`build-hojo-fixture.ts`、SHA-256 を記録）。

### M6: 感度（一度に一つだけ動かす）

- 峠道の上限: `null / 600 / 300`
- 難路の上限: `250 / 0`（0 は閉鎖の例）
- 欠測の兵糧倍率: `100 / 115 / 140`
- 占領の維持倍率（峠道・難路）: `100 / 150`
- 資源・位置・費用の重み: 各 `10 / 25 / 50`
- 閾値への効かせ方: `TARGET_VALUE_IN_THRESHOLD = 1 / 0`

## 計測結果

（第6段で追記する）
