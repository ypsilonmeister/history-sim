# 途中仕官（浪人登用）・上洛要請の分裂奪還修正・入口バンドル余白確保（#448 / #503 / #280 / #156）

- 日付: 2027-01-02
- 対象 Issue: #448 / #503 / #280 / #156
- ルール版: `e4-0.57`（変更なし。ベース: PR #546 `d7f613e`）
- 状態: 採用（既定の `national_1560`・`golden.json` は無変化）

## 背景・設計

1. **上洛要請の分裂奪還による早期完了（`#543 × #544`）**:
   `#544` の2死盤面（三好義興 `1563-08`・三好長慶 `1564-07`）では、`1564-08` に松永久秀が山城を持って分かれた後、`1566-03` に三好が山城を奪還したことで `INFILTRATION_CONTROL_COOLDOWN_MONTHS > 0` と共有していた `last_control_change_month` が更新され、上洛要請が誤って完了していた。これにより織田が南近江に届かず、振幅0で `15/5`、振幅10（`seed=0..7`）で `12.75 / 4.00`（`spine-07`: `0/8`）まで低下していた。
   - `PassageRequest` に `fulfilled_month?: number` を追加し、浸透クールダウンの `last_control_change_month` から分離した。
   - `Context.takeControl` で、旧支配者と新支配者が `split_origin.faction` を介した同一分裂系統（`sameSplitLine`）でない場合だけ `fulfilled_month` を記録し、`activePassageRequests` は `pr.fulfilled_month !== undefined` で完了判定する。
2. **途中仕官・浪人登用の一般則（`resolveServiceEntry`）**:
   明智光秀・前田利家・荒木村重・細川藤孝・斎藤利三ら、`1560-05` 時点で所属が確定しない人物が後の盤面へ参入する土台として、`Person.location?: string | null` と月次の `resolveServiceEntry` を追加した。
   - 無所属・生存・成人の非制限役職の人物について、所在地域または非閉鎖の隣接地域を支配する、通常・活動中・非崩壊・疲弊 `80` 未満・成人実権者／当主を持つ勢力を候補にする。
   - `sameRegion(30) + politics + min(30, regions*5) + (ambition>=60 ? floor(ruler.ambition/4) : 0) - floor(exhaustion/2) >= 90` の最良勢力へ仕官し、`service_entered` を記録する（`role: 'retainer'`, `location: null`, 初期忠誠 `55..80`）。
   - 不変条件検査（`state.ts`）、匿名化（`transforms.ts`）、日本語表記（`text.ts`）へ統合した。
3. **入口バンドル余白確保（`#156` / `#422`）**:
   PR #546 時点で入口が `189,594 / 190,000 B`（残余 `406 B`）に達していたため、`ui/src/state/specimenDb.ts` を `dialogs.ts` 経由の遅延チャンクへ移動し、`data/integration/okehazama_reference.json` を `ui/src/engine/integration/okehazamaReference.ts` へ分離して入口チャンクから外した（`okehazama_world.json` は `check-bundle.mjs` の検査どおり入口に維持）。

## 測定・検証結果

### 1. `#544` 2死・5死（`national_1560`, 層C ON, `e4-0.57`）

| 盤面 | 修正前 | 修正後 | 備考 |
|---|---:|---:|---|
| 2死（振幅0） | `15/5`（`oda: 2`） | **`16/6`**（`oda: 3`） | `omi_south`: `1567-11 oda`、`yamashiro`: `1568-07 oda` |
| 5死（振幅0） | `17/6`（`oda: 4, miyoshi: 5`） | **`17/6`**（`oda: 4, miyoshi: 5`） | 無変化 |
| 2死（振幅10, `seed=0..7` 平均） | `12.75 / 4.00`（`spine-07`: `0/8`） | **`13.13 / 4.75`**（`spine-07`: **`5/8`**） | 基準水準へ回復 |

### 2. バンドルサイズ（`npm run bundle:check`）

- 入口: `189,594 B → 188,821 B`（**`-773 B`**、上限 `190,000 B`、残余 **`1,179 B`**）
- 入口+全国版: `245,928 B → 245,156 B`（上限 `260,000 B`）
- 入口+既定全国版（加賀仮説あり）: `254,272 B → 253,501 B`（上限 `260,000 B`）

### 3. 単体テスト

`ui/src/engine/incident/serviceEntryAndPassageSplit.test.ts`（5/5）、`captureGarrisonAndPassage.test.ts`（6/6）、`passageRequest.test.ts`（8/8）、`houseSplit.test.ts`（18/18）が通過した。

## 未検証・次段

- `data/national/world_1560.json` への明智光秀・前田利家らの実データ投入（`oda_1582.json` の史料条件と照合したうえで別 PR で実施）
- 織田の `1568-12` 以降の停止（`corps-oda-omi_south` の受動性・浅井離反の欠落）および武田の `1568-05..1573-11` `mutual_peace` の解消（必須 `11 北近江`・`12 越前`・`40 三方ヶ原`）
