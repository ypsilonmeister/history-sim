# 土佐（長宗我部・本山）の局地実行基盤と通常化の診断

- 日付: 2027-01-02
- 対象 Issue: #430（#92、#44、#448）
- 基準: `cf968d5`（`e4-0.52`、実行期間 `1560-05〜1582-06`・266 か月）
- 状態: 診断完了・通常化とデータ変更は保留。エンジン・世界データ・期待値は変更しない。

## 史料上の位置づけ（既存台帳の確認）

`data/national/sources/shikoku.json` の採用済み台帳には、土佐の 2 勢力と 1560 年 5 月の交戦が記録されている。

- **長宗我部**（`chosokabe`）：当主 `chosokabe-kunichika`（`health: "frail"`）、後継 `chosokabe-motochika`、本拠 `tosa_okou`（岡豊城、`W166-S01`/`S03`/`S16`）。
- **本山**（`motoyama`）：当主 `motoyama-shigetoki`、本拠 `tosa_motoyama`（本山、`W166-S02`/`S03`）。
- **1560 年 5 月の長浜・戸ノ本の交戦**（`W166-R06`・`W166-E05`、`adopted`、高知市『長浜城』等）：ただし月内順序が未裁定（裁定 C-1）のため、初期 `relations` には未配置。
- **現行盤面の制約**：親面 `tosa` は無支配（`controller: null`, `provisional: true`, `population: 10000`, `kokudaka: 3000`, `garrison: 500`, `mobilizable_troops: 200`, `supply_stock: 200`, `appraised_kokudaka: 98200`, `neighbors: ["awa", "iyo"]`）。一方 `tosa_okou` / `tosa_motoyama` は全資源 `0`・`neighbors: []` の局地拠点。

## 対照の設計

再現 CLI: `cd ui && node scripts/run-ts.mjs scripts/measure-tosa-seats.ts [--initial] [--shares] [--ceiling] [--open] [--legacy] [--full]`

親面 `tosa` の資源を保存則（各 `sharePercent` を整数切り捨てで `tosa_okou`・`tosa_motoyama` へ配分し、残余を `tosa` に残す。既定 `20% × 2`、残余 `60%`）で分配し、6 対照を比較した。

| 対照 | 資源・隣接 | 仮指定・外交 |
|---|---|---|
| `baseline` | 現行（`tosa_okou` / `tosa_motoyama` 資源 0・隣接なし） | `stub`・関係なし |
| `pair-stub` | 各 20% 分配、`tosa_okou ↔ tosa_motoyama` 1 辺 | `stub`・関係なし |
| `pair-normal-neutral` | 同上 | 両家 `stub` 解除・関係なし |
| `pair-normal-hostile` | 同上 | 両家 `stub` 解除・`hostile` |
| `pair-normal-war` | 同上 | 両家 `stub` 解除・`war`（`W166-R06` 想定） |
| `parent-edge-normal-war` | 同上 + `tosa_okou ↔ tosa`・`tosa_motoyama ↔ tosa` | 両家 `stub` 解除・`war` |

## 測定結果

### 1. 層 C ON / OFF の全国比較（`amp=0`, `seed=0`, 266 か月）

| 条件 | 対照 | 背骨（必須） | 土佐外の地域月差 | 土佐（親面）支配 | 両家の 266 か月判断理由 |
|---|---|---:|---:|---|---|
| 層 C ON | `baseline` | 16/43（5/9） | 0 | 無支配 266 | 両家 `stub` 266 |
| 層 C ON | `pair-stub` | 16/43（5/9） | 0 | 無支配 266 | 両家 `stub` 266 |
| 層 C ON | `pair-normal-*` / `parent-edge-normal-war` | 16/43（5/9） | 0 | 無支配 266 | **両家 `no_candidate` 266** |
| 層 C OFF | `baseline` | 9/43（2/9） | 0 | 無支配 266 | 両家 `stub` 266 |
| 層 C OFF | `pair-stub` および通常化 4 対照 | 9/43（2/9） | **502**（伊予 253・和泉 249） | 無支配 4・**三好 262** | 通常化 4 対照はいずれも両家 `no_candidate` 266 |

全対照で不変量違反 0、土佐外の生死差・当主差 0、背骨合格 ID 一致、`chosokabe-kunichika` 死去→`chosokabe-motochika` 継承（`m=18748`）は維持された。

### 2. 構造的な壁（3 点）

#### 壁 1：10,000 人親面の保存分割では、2 勢力とも永久に `no_candidate` になる
`--shares`（5〜40%）および `--ceiling`（非保存診断）で原因を特定した。

- `ui/src/engine/incident/processes.ts` の仕様上、`MOBILIZATION_RATE_PERMILLE = 100` のとき `popCeiling = floor(population * 100 / 1000)`。
- 守備兵 `garrison` は `floor(popCeiling / 2)` まで自動補充されるため、単一地域の `mobilizable_troops` 上限は最大 `ceil(popCeiling / 2)`。
- 出兵時は `COMMIT_RATIO_PERCENT = 75` が掛かり、`floor(mobilizable_troops * 75 / 100) >= MIN_INVASION_TROOPS (200)` を満たすには **`mobilizable_troops >= 267`**、すなわち **`population >= 5,330`（標準 10,000 人国の 53.3%）** が必要になる。

| 診断人口（1 拠点あたり） | 維持可能兵 | 守備 / 動員上限 | 初月判断（`pair-normal-war`） |
|---:|---:|---:|---|
| `2,000`（20%） | 200 | 100 / 100 | 両家 `no_candidate`（出撃上限 75 < 200） |
| `5,000`（50%、親面 0） | 500 | 250 / 250 | 両家 `no_candidate`（出撃上限 187 < 200） |
| `5,320`（非保存） | 532 | 266 / 266 | 両家 `no_candidate`（出撃上限 199 < 200） |
| **`5,330`（非保存）** | **533** | **266 / 267** | **両家 `invade`（長宗我部 128・本山 122、各 200 兵・30 兵糧）** |

15% 以下（人口 1,500 以下）は `cannot_maintain_army`、20%〜50% は `cannot_maintain_army` を抜けても 266 か月すべて `no_candidate` となる。**`53.3% × 2 = 106.6% > 100%` のため、10,000 人の 1 令制国を資源保存で 2 局地以上へ分割する限り、通常化しても自律出兵が成立しない。**

#### 壁 2：層 C OFF で親面 `tosa` の減資が三好の土佐侵攻を誘発する
層 C OFF（`PROVISIONAL_VACANCY_CLOSED = 0`）では、`tosa` から 40%（20% × 2）を差し引くだけで守備兵が `500 → 300` に低下し、仮勢力のまま（`pair-stub`）でも `1560-06` に三好実休が `tosa` へ侵攻・`1560-09` に占領する。これが伊予（253 地域月）・和泉（249 地域月）の計 **502 地域月差** に波及する。

#### 壁 3：全フラグ OFF 固定ハッシュの変化
`--legacy` 実行では、`baseline` の署名 `c62e1cb2a53d9469:e3a6278f9721f583:a4bca32a594c5524`（2608 件）に対し、通常化 4 対照はいずれも `cbf3212ee71751d0:ac51702c0443ccc2:...`（2611 件）へ変化する。

## 判断と次への示唆

- 成田忍城（[2026-12-31 診断](2026-12-31_issue-430_narita-oshi-seat.md)）では「支配済み親面の 10% 分割が初月滅亡する」問題を確認したが、今回の土佐では「無支配親面からの保存分割でも、**`MIN_INVASION_TROOPS = 200` と守備兵 50% 枠・動員率 75% の積（人口 5,330 人下限）により、1 国を 2 局地以上に割ると自律行動できない**」という一般制約が判明した。
- したがって、四国 8 家（土佐 4・伊予 3・讃岐 1）を含む複数局地勢力の通常化は、データ側の分割比率調整だけでは解決しない。次は以下のいずれかの設計判断（裁定）が必要になる：
  1. **局地スケールの動員・最小出兵数規則の見直し**（例：小規模国衆・局地拠点での最小出兵数や守備比率の一般規則）
  2. **令制国を分割する際の基準人口モデルの見直し**（1 地域 = 10,000 人固定から、実規模・複数地域合算への移行）
  3. **局地拠点は `stub` 維持のまま観賞・継承枠とし、通常化は独立 1 地域を持つ勢力に限定する**
- 今回はエンジン・世界データ・固定ハッシュを変更せず、再現スクリプトと本診断記録のみを残す。
