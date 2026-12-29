# 相互和睦と無領勢力の離散を既定へ昇格（`e4-0.42`）

- 日付: 2026-12-29
- 対象 Issue: #226（`MUTUAL_PEACE`）、#160（`LANDLESS_DISPERSAL_MONTHS`）
- 基準: `main` = `6e47371`（`e4-0.41`）
- ルール版: `e4-0.41` → `e4-0.42`
- 状態: 既定化（`MUTUAL_PEACE: 0 → 1`, `LANDLESS_DISPERSAL_MONTHS: 0 → 12`）。オーナー承認あり（テスト期待値更新 2 件を含む）

## 1. 背景と動機

`e4-0.41`（`6e47371`）において、既存の連続ノブ 6 種および未昇格メカニズム 8 種の感度マップ・`amp=20` 10-seed ペア比較・Issue #366 の微小超過耐性反証を実施した結果、既存単一ノブ調整は局所最適に達していた。そこで `e4-0.41` の全 43 spine 失敗分解と未有効メカニズム 15 種の横断スキャンを行い、2 つの独立した一般規則が相乗的に機能することを確認した。

- **`MUTUAL_PEACE`（§11-79 / Issue #226）**: 互いに別の隣接敵を抱え、二正面を支えきれない隣接勢力同士が停戦（`truce`）を結ぶ一般規則。`e4-0.36` 時点の `amp=0` 単点計測で `spine-22` が落ちたため既定 0 で保留されていたが、`amp=20` 分布は未計測だった。
- **`LANDLESS_DISPERSAL_MONTHS`（§11-79 / Issue #160）**: 領地を失った勢力が一定月数（12 か月）の漂流後に離散（`faction_dispersed`）する一般規則。既定 0 のため、`spine-32`（今川氏の滅亡）等の `faction_extinct` 系項目が構造的に成立不能だった。

いずれも家・人物・地域・年月を条件に使わない一般規則（§11-12）である。

## 2. 計測結果（`national_1560`, 基準 `e4-0.41` / `6e47371`）

### 2.1 `amp=0, seed=0`（Layer C ON / OFF）および `owari` S-1

| 設定 | Layer C ON spine (req) | Layer C ON reversals (short) | Layer C OFF spine (req) | Layer C OFF reversals (short) | `owari` S-1 | ON 増減 |
|---|---:|---:|---:|---:|---:|---|
| `base (e4-0.41)` | 14/43 (4/9) | 8 (3) | 10/43 (3/9) | 21 (9) | 10/10 | — |
| `MUTUAL_PEACE=1` | 13/43 (4/9) | 2 (1) | 10/43 (3/9) | 7 (2) | 10/10 | `-spine-22` |
| `LANDLESS_DISPERSAL_MONTHS=12` | 15/43 (4/9) | 14 (5) | 11/43 (3/9) | 21 (9) | 10/10 | `+spine-32` |
| **`MUTUAL_PEACE=1` + `LANDLESS_DISPERSAL_MONTHS=12`** | **14/43 (4/9)** | **3 (1)** | **11/43 (3/9)** | **7 (2)** | **10/10** | `+spine-32`, `-spine-22` |

### 2.2 `amp=20` 10-seed ペア比較（`seed=0..9`, Layer C ON）

| 設定 | avg spine (勝敗分) | avg req (勝敗分) | avg trace | avg ref | avg rev (改善/悪化) | avg short rev |
|---|---:|---:|---:|---:|---:|---:|
| `base (e4-0.41)` | 7.60 | 1.00 | 6.30 | 4.60 | 19.40 | 8.50 |
| `MUTUAL_PEACE=1` 単独 | 7.80 (3W-1L-6T) | 1.40 (5W-1L-4T) | 6.40 | 4.40 | 9.30 (9W-0L-1T) | 3.50 |
| `LANDLESS_DISPERSAL_MONTHS=12` 単独 | 7.80 (2W-0L-8T) | 1.00 (0W-0L-10T) | 6.30 | 4.60 | 19.00 (3W-2L-5T) | 8.30 |
| **`MUTUAL_PEACE=1` + `LANDLESS_DISPERSAL_MONTHS=12`** | **8.10 (6W-1L-3T)** | **1.40 (5W-1L-4T)** | **6.40** | **4.40** | **9.70 (9W-0L-1T)** | **3.40** |

- `MUTUAL_PEACE=1` が制御往復を半減（`19.40 → 9.30`、9勝0敗1分）かつ required spine を `+0.40` 押し上げ、`LANDLESS_DISPERSAL_MONTHS=12` が負けなし（2勝0敗8分）で spine と Layer C OFF を押し上げる。
- 両者の併用で `avg spine` は単体和（`+0.20 + +0.20`）を上回る **`+0.50`（`7.60 → 8.10`, 6勝1敗3分）** に達し、制御往復は `19.40 → 9.70`（short `8.50 → 3.40`）へ半減した。

## 3. 変更内容

- `ui/src/engine/incident/engine.ts`: `MUTUAL_PEACE: 1`, `LANDLESS_DISPERSAL_MONTHS: 12` を既定に変更。
- `ui/src/engine/incident/rng.ts`: `RULE_VERSION` を `'e4-0.42'` に更新。
- `ui/src/state/mechanismSwitches.ts`: 既定 0 でなくなった `LANDLESS_DISPERSAL_MONTHS` を実験スイッチ一覧から除外。
- テスト・参照データの更新:
  - `ui/src/engine/incident/landless.test.ts`: 既定値（`[0, 12]`）の検証と明示無効時のテスト更新。
  - `ui/src/integration/authority.integration.test.ts`: 既定 0 固定対照に `MUTUAL_PEACE: 0, LANDLESS_DISPERSAL_MONTHS: 0` を明示。
  - `ui/src/core/national.core.test.ts`: 今川家が 1569 年に離散（`spine-32` 成立）するため、存続中の全月で当主が氏真であることを検証するよう更新（1564 年末までの存続検証は維持）。
  - `ui/src/engine/integration/digest.test.ts`: 重み 0 の勢力離散（`faction_dispersed`）が重み 1 の支配変化より先に来る仕様に合わせ、支配変化が病死・合戦より先に並ぶことを検証するよう更新。
  - `ui/src/engine/incident/golden.test.ts`: 新たに被覆された `faction_dispersed`・`relation_changed` を追加。
  - `golden` / `fixtures` / `docs/worldline/national_1560.md` を再生成。

## 4. 検証したこと・未検証事項

- **検証したこと**: `national_1560`（`amp=0` Layer C ON/OFF、`amp=20` 10-seed 2×2 アブレーション）、`owari` S-1 統合スイート、`okehazama` ゲート、全ユニットテスト、全統合テスト、`typecheck`、`build`、`bundle:check`、`data:py`。
- **未検証事項**: `seed >= 10` での `amp=20` 分布、`LANDLESS_DISPERSAL_MONTHS` の 12 以外の値（6 / 24 / 36）での `amp=20` 10-seed 比較、Playwright ブラウザ UI テスト（CI の `ui` ジョブで検証）。
