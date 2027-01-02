# 前田利家（1560-05 浪人）の実データ配置と途中仕官の実地検証

- 日付: 2027-01-02
- 対象 Issue: #448, #503
- ルール版: `e4-0.57`（変更なし）
- 状態: 採用（PR #549）

## 背景・設計

PR #548 で実装した途中仕官（`resolveServiceEntry`）を全国版 `world_1560.json` 上で実地検証するため、既存台帳で 1560-05 時点の浪人・出仕停止が確認済みの最初の1名である前田利家（`maeda-toshiie`）を盤面へ配置した。

### 史料根拠と能力値

- 根拠: `data/national/sources/oda.json` `O-P11`（`S13` 名古屋市中川区公式、`S14` 安八町歴史民俗資料館、`official_secondary` / `probable`）および `data/national/sources/oda_1582.json` `O82-TOSHIIE`（コトバンク、`compiled` / `viewed`）。既存台帳 `oda.json` は凍結維持し、`oda_1582.json` 側で `held_candidates`（7名→6名）から `records`（`person` + `stats`、`evidence_type` は同台帳の `O82-TOSHIIE` に合わせて `compiled` / `probable`、`S13`/`S14` は `cross_ref` に記録）へ移した。
- 初期状態（1560-05）: `faction: null`, `role: "ronin"`, `location: "owari"`, `alive: true`, `active_campaign_id: null`。後継・没年・`life_history` は盤面に置かない。
- 生年: 1537年（`O-P11`）と1538年（`O82-TOSHIIE`）の両説があり、暫定的に1537年1月の仮置き（`birth_month: 18445`、§11-82）とした。
- 能力値（`basis: "model"`、固有調整なし）: `world_1560.json` の生存・成人扱い（`!minor`）`role: "retainer"` 126名の項目別上側中央値 `sorted[floor(n/2)]` を一律に使用した。
  - `leadership: 65, valor: 61, intellect: 67, politics: 66, loyalty: 80, ambition: 45`（参考: 厳密な算術中央値は `politics: 65.5, loyalty: 79.5`）。

### 実地検証で判明した `resolveServiceEntry` の偏りと修正

初回計測で `maeda-toshiie` は `service_entered` を発火したものの、仕官先が織田ではなく**三河の松平（`matsudaira`）**になった。原因は以下の2点である。

1. `resolveServiceEntry` の評価式が `politics` 単項目を使っていた。
2. `world_1560.json` の初期配置組8家（`oda`, `imagawa`, `saito`, `uesugi`, `yukawa-hidaka`, `yamana-tajima`, `miura-mimasaka`, `so-tsushima`）の当主は仮値 `politics: 50` のままで、後発勢力（`matsudaira: 90`, `miyoshi: 90`, `takeda: 92`, `hojo: 96` など）より極端に低い。結果として `1560-05` の織田は `sameRegion(30) + politics(50) + size(5) = 85 < 90` で失格し、`1560-06` に独立した隣国・松平が `0 + 90 + 5 = 95 >= 90` で登用していた。

`world_1560.json` 側の主要当主 `politics` 一括調整は経済・判断への影響範囲が広いため PR #549 では行わず、エンジン既存の当主掌握表現と同じ統率・政治の平均 **`merit = floorDiv(leadership + politics, 2)`** を `resolveServiceEntry` の評価式および初期忠誠計算に採用した（PR #548 の CI を乱さないため PR #549 内で修正）。

- 織田（尾張・同国）: `30 + floor((95+50)/2)=72 + 5 = 107 >= 90`（初期忠誠 `65 + floor((72-45)/4) = 71`）
- 上杉（越後・同国）: `30 + 70 + 5 = 105 >= 90`、斎藤（美濃・同国）: `30 + 57 + 5 = 92 >= 90`
- 松平（三河・隣国）: `0 + floor((85+90)/2)=87 + 5 = 92 < 107`（同国優先）
- 弱小・仮値当主は除外を維持: `imagawa-ujizane`（`30 + 40 + 10 = 80 < 90`）、`yukawa-hidaka`（`30 + 50 + 5 = 85 < 90`）

## 測定・検証結果

- 既定走行（`national_1560`・振幅0・シード0・1560-05〜1582-06）:
  - `1560-05` に `service_entered` が発火（`person: "maeda-toshiie"`, `faction: "oda"`, `location: "owari"`, `score: 107`, `loyalty: 80 -> 71`）。
  - 1582-06 まで生存（関連年代記20件、期末 `loyalty: 67`）。
- 背骨（`npm run spine`、層C ON、振幅0・シード0）: `16/43（必須 6/9）` で全合格項目・移行月が不変。
- 世界線レコード（`docs/worldline/national_1560.md`）: `npm run worldline` の再生成差分は 0（支配・当主・背骨・参照事実すべて不変）。
- 全フラグOFF固定ハッシュ（`ui/src/integration/authority.integration.test.ts`、1573-12まで）:
  - `maeda-toshiie` 除去時は旧基準値 `07cf6c146cbdce4f:be780fc4bc2a3670:440a56c6835b139d` に完全一致。
  - 配置後は `4c43e251ba9aaade:be780fc4bc2a3670:a238d66285cadda3`。`decisionLog`（`be780fc4bc2a3670`）は不変で、年代記は `1717 -> 1720`（`1560-05` の `service_entered` ほか3件増）。
- 単体・データ検証: `pack-world.test.ts`（6/6）、`stubs127.data.test.ts`（10/10）、`oda1582.data.test.ts`（4/4）、`serviceEntryAndPassageSplit.test.ts`（5/5）が通過。
- 明智光秀など 1560-05 時点の所属が未確定の人物は配置しない。初期仮値 `politics: 50` の8家そのものの能力値見直しは別課題とする。
