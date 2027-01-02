# 地域規模の比例伸縮（`REGION_SCALE_INCOME`）の導入と土佐266か月検証

- 日付: 2027-01-02
- 対象 Issue: #430（#92、#226）
- 基準: `a4d4e47`（`e4-0.52`、全国版 `stub` 全廃後・124 地域 / 73 勢力 / 276 人物、実行期間 `1560-05〜1582-06`）
- 状態: **採用済み（PR #532 でエンジン規則・単体テスト導入 → PR #2 で既定 `3000` 有効化および土佐実データ適用）**。

## 背景

[土佐（長宗我部・本山）診断](2027-01-02_issue-430_tosa-chosokabe-motoyama.md)で、標準 10,000 人・収入 3,000 の令制国を資源保存で 2 局地以上に分割すると、`MIN_INVASION_TROOPS = 200`（必要人口 5,330 人以上）により両家とも永久に `no_candidate` になる構造制約が確認された。

加えて今回の試作で、第 2 の構造壁として `estimateInvasion`（`ui/src/engine/incident/processes.ts`）の兵力比評価式：

```
strength = floor(floor(attack * 100 / max(1, effVisible + 100)) * INVASION_STRENGTH_PERCENT / 100)
```

の分母にある固定定数 **`+ 100`** が、小規模拠点（例: 守備 `100`）では分母を倍増させて評価点を大幅に削る（土佐 20% 分割で長宗我部評価点が `111 < 120` に張り付く）ことも特定した。

## 設計（一般規則・既定無効）

`IncidentConfig` に `REGION_SCALE_INCOME`（基準収入、既定 `0`＝無効）を追加し、`kokudaka > 0` の地域に対して `scaleForRegion(cfg, region, base) = max(1, floor(base * kokudaka / REGION_SCALE_INCOME))` で以下の区画規模依存定数を比例伸縮する（固有名・年・勢力での分岐は行わない）。

| 定数 | 基準（収入 3,000） | 適用基準 |
|---|---:|---|
| `MIN_INVASION_TROOPS` | 200 | 出撃元地域（勢力維持判定は保有地域の最小値、無領・収入0は既定 200） |
| `MIN_LAUNCH_SUPPLY` | 20 | 出撃元地域（`launchSupply` 下限含む） |
| `MAX_MONTHLY_RECRUIT` | 150 | 対象地域 |
| `MAX_MONTHLY_GARRISON_REINFORCE` | 100 | 対象地域（補充・予備解放とも） |
| `MIN_OCCUPATION_GARRISON` | 150 | 目標地域 |
| `MAX_RESIDUAL_GARRISON_FOR_OCCUPATION` | 100 | 目標地域 |
| `MIN_OCCUPATION_SUPPLY` | 10 | 目標地域 |
| `estimateInvasion` 分母補正 | 100 | 目標地域 |

- `REGION_SCALE_INCOME <= 0`（既定）または `kokudaka <= 0` では元の定数をそのまま返すため、既定盤面・全フラグ OFF 固定ハッシュ・資源 0 拠点の挙動は一切変わらない。

## 検証結果（`amp=0, seed=0`, C ON, 266 か月）

| 対照 | `REGION_SCALE_INCOME` | Spine（必須） | 土佐外 地域月差 | 土佐内の展開 |
|---|---:|---|---:|---|
| 全国基準（無変更） | `0` | 16/43（5/9） | 基準（events 1608） | — |
| 全国基準（無変更） | `3000` | 16/43（5/9） | `iwami: 1, iwami_yamabuki: 1`（events 1608） | — |
| 土佐 20% 分割 + `war` | `3000` | 16/43（5/9） | **0** | 1560-06 より各75兵・兵糧11で相互侵攻（合戦6・調略成功）→ 長宗我部が本山制圧・本山離散、国親→元親継承維持 |
| 土佐 10% 分割 + `war` | `3000` | 16/43（5/9） | **0** | 1560-06 より各37兵・兵糧5で相互侵攻（合戦4・攻囲開城）→ 長宗我部が本山制圧・本山離散、国親→元親継承維持 |
| 土佐 20% 分割（外交なし） | `3000` | 16/43（5/9） | **0** | 不戦維持（国親→元親継承のみ） |

### 既定 `3000` 採用と土佐実データ適用（PR #2、2027-01-02）
- **尾張掌握 S-1（`owari_1552`）の再確認**: `REGION_SCALE_INCOME = 3000` で A1〜A5・B1〜B5（全 10 項目）、C1・C2・C3 がすべて合格し、C1 対照分布の比較可能件数は `amp=20` が `18 → 20/20`、`amp=40` が `15 → 18/20` へ改善した（対照の向きも全件維持）。これにより全盤面共通の既定値を `3000` に採用した。
- **土佐（長宗我部・本山）の実データ適用**: `data/national/world_1560.json` で親面 `tosa` の資源（人口・石高・守備・動員・兵糧・参照石高）から各 20% を `tosa_okou` / `tosa_motoyama` へ保存分割し、双方向隣接 `tosa_okou ↔ tosa_motoyama` と初期関係 `war`（裁定 C-1 承認、`sources/shikoku.json`・`sources/appraisal.json` 更新）を配置した。
- **全国版 266 か月結果（`docs/worldline/national_1560.md`）**: `tosa_motoyama` は `1561-08` に長宗我部が制圧、本山家は `1562-08` に離散、長宗我部国親→元親の継承（`1562-04`）を維持。土佐外は石見・山吹城の 1 か月前倒しのみで、背骨・全主要イベント・他 121 地域の推移は不変。
