# 正室・側室の非戦闘制約（#384）と攻囲（#313）の同時既定昇格（`e4-0.46`）

- 日付: 2026-12-31
- 対象 Issue: #384, #313
- ルール版: `e4-0.45` → `e4-0.46`
- 状態: 採用（既定有効）

## 変更内容（既定値の昇格）

既存エンジンに実装済みだった 2 件のオプトイン試作を同時に既定有効化する（ルール本体への新規分岐・人物/勢力/年月の個別処理は一切追加しない）。

| 設定キー | `e4-0.45`（変更前） | `e4-0.46`（変更後） | 由来 |
|---|---:|---:|---|
| `NON_COMBATANT_WIFE_ENABLED` | `0` | `1` | #384（正室・側室 `role === 'wife'` を指揮官・浸透工作員から除外） |
| `SIEGE_MONTHS` | `0` | `1` | #313（残存守備が上限超えかつ優勢維持時の攻囲・開城） |
| `SIEGE_GARRISON_RATIO` | `0` | `70` | #313（守備兵に対する攻撃兵の比で攻囲月数を比例延長） |

## 選定根拠（相互作用監査・プラトー確認）

基準 `03752b3`（`e4-0.45`）上で `W`（#384）・`S`（#313）・`C`（#226 `STALEMATE_CONTAIN_*`）の全 8 組合せ（$2^3$）を監査した（詳細は [Issue #384 相互作用監査](https://github.com/ypsilonmeister/history-sim/issues/384#issuecomment-8230550382) および [因果分析・プラトー検証](https://github.com/ypsilonmeister/history-sim/issues/384#issuecomment-8231397669)）。

1. **単独 `S`（`SIEGE_GARRISON_RATIO=45`）と `W+S_R45` の因果分離**:
   - 単独 `S`（`W=0, R=45`）では 1560-07 に毛利隆元の正室・尾崎局（`role="wife"`）が石見へ出陣していた。
   - `W=1` で尾崎局の出陣を止めると、毛利の出雲攻略が 1564-12 へ早まり、必須背骨 `spine-39`（出雲・1565〜1567 窓）を 1 か月外す（`14/43 (4/9)`）ことが判明した。
   - 原因は `R=45` が攻囲の進行を速めすぎた点にあり、`SIEGE_GARRISON_RATIO` を引き上げることで `W=1` を保ったまま一般則として解消できる。
2. **平坦プラトー（`R=65..80`）と `R=70` の選定**:
   - 全国版（`amp=0, seed=0`, 層 C ON）および桶狭間版（`#313` 信長統率 `0`）の測定結果:

| 構成 | 全国 `amp=0` 背骨（必須） | 逆転（異常） | 出雲支配交代 | `#313` 桶狭間（信長統率0）尾張 |
|---|---|---:|---|---|
| `BASE` (`e4-0.45`) | 15/43 (5/9) | 1 (1) | 1566-02 | `1560-08: saito` |
| `W+S_R45` | 14/43 (4/9) (`-39`) | 2 (1) | 1564-12 | `1561-08: imagawa` |
| `W+S_R65` | 15/43 (5/9) | 1 (0) | 1565-11 | `1562-06: imagawa` |
| **`W+S_R70`（採用）** | **15/43 (5/9)** | **1 (0)** | **1566-01** | **`1562-08: imagawa`** |
| `W+S_R75` | 15/43 (5/9) | 1 (0) | 1566-04 | `1562-09: imagawa` |
| `W+S_R80` | 15/43 (5/9) | 1 (0) | 1566-06 | `1562-11: imagawa` |

   - `R=65..80` の 15 刻み幅で `amp=0` 背骨 `15/43 (5/9)`・異常逆転 `1→0`・`#313` 尾張 `imagawa` 奪取がすべて成立する。端（65/80）を避けた中央付近の `R=70` を採用した。
3. **全国版 10 シード（`amp=20`, 層 C ON, seeds `0..9`）**:

| 構成 | 10 シード合計背骨（必須） | 合戦総数 | 支配交代 | 逆転（異常） |
|---|---:|---:|---:|---:|
| `BASE` (`e4-0.45`) | 87 (15) | 1,975 | 157 | 55 (25) |
| `W+S_R45` | 87 (15) | 1,794 | 136 | 39 (17) |
| **`W+S_R70`（採用）** | **93 (21)** | **1,793** | **136** | **38 (14)** |
| `W+S_R75` | 93 (21) | 1,793 | 136 | 38 (14) |

   - 合計背骨 `+6`（必須 `+6`）、異常逆転 `25 → 14`（`-44%`）、合戦数 `1,975 → 1,793`。
4. **#380 乱数ズレ分離監査（`W+S_R70`, `amp=20`, 層 C ON, seeds `0..2`）**:
   - Seed 0: `current`（`RegMoDiff=64, EndDiff=0, CommonKey=3265(133)`）と `baseline-replay`（`RegMoDiff=64, EndDiff=0, CommonKey=3261(0), Fallback=55`）ともに `11/43 (2/9) → 13/43 (3/9)`。
   - Seed 1: `current`（`RegMoDiff=86, EndDiff=1, CommonKey=3117(150)`）と `baseline-replay`（`RegMoDiff=89, EndDiff=1, CommonKey=3131(0), Fallback=147`）ともに `9/43 (1/9) → 11/43 (3/9)`。
   - Seed 2: `current`（`RegMoDiff=184, EndDiff=2, CommonKey=3089(107)`）と `baseline-replay`（`RegMoDiff=175, EndDiff=2, CommonKey=3060(0), Fallback=292`）ともに `10/43 (1/9) → 10/43 (1/9)`。
   - 改善は乱数ズレではなく規則効果によるものであることを確認した。
5. **層 C OFF での留意点（`amp=0, seed=0`）**:
   - `BASE`: `10/43 (2/9)`, 合戦 `235`, 逆転 `7 (2)`。
   - `W+S_R70`: `10/43 (1/9)`（`+09, -04`）, 合戦 `221`, 逆転 `21 (4)`。
   - 既定（層 C ON）では 4 軸ゲート・背骨・異常逆転すべて改善する一方、層 C OFF 時の逆転増は既知の留意点として記録する。

## テスト・記録への影響棚卸し

既定昇格に伴い、以下の既存テスト・記録を更新した（不変条件の緩和は行っていない）。

- **設定既定値テストの更新**: `rolePermissions.test.ts`（`NON_COMBATANT_WIFE_ENABLED=1`）、`winpath.test.ts`（`SIEGE_MONTHS=1, SIEGE_GARRISON_RATIO=70`）。
- **攻囲状態の整合**: `sensitivity.test.ts`（`residual_garrison` 判定で `failed_garrison_held` に加え `besieged` を守備残存扱い）。
- **`failed_garrison_held`／牽制の単体検証での明示固定**: `mechanisms.test.ts`・`preparedRelief.test.ts`・`stub.test.ts`（S13）は `SIEGE_MONTHS: 0` を明示して元の単体検証条件を保持。`stubHeadless.test.ts` は無主地 `n1` の初期守備を `0` にして攻囲既定のまま仮勢力との交戦を検証。
- **Golden・世界線記録の更新**: `golden.json`・`fixtures.json`・`golden.test.ts`（`siege_lifted`, `siege_surrendered`, `besieged` の被覆追加。パイロット人工世界の築山殿に依存していた `faction_dispersed`, `intrigue_failed` は専用単体テスト `landless.test.ts` / `frontTruce.test.ts` / `defectionGates.test.ts` で検証継続）、`docs/worldline/national_1560.md`。
- **L4 統合テスト**:
  - `authority.integration.test.ts`: 過去の既定昇格と同様、`e4-0.46` の 3 設定を `0` に固定して変更前基準との一致検証を維持。
  - `decisionRngAudit.integration.test.ts`: 尾崎局除去の #380 再現テストに `e4-0.45` 以前の 3 設定を明示して基準実抽選再生の検証を維持（既定 `e4-0.46` では尾崎局が出陣・工作対象外になり再現差自体が `53 → 0` に解消されるため）。
  - `owari.integration.test.ts`: 尾張掌握 C1（`amp=40`）比較可能数が `14 → 15` に改善。
  - `incidentView.integration.test.ts` / `integration.integration.test.ts` / `trace.integration.test.ts` / `viewer.integration.test.ts`: 桶狭間版の無介入では駿河の史実にない合戦が `13 → 9` に減少（完全一致 3・部分一致 2 は維持）、信長統率 `0` 介入では尾張の最終支配が `saito → imagawa`（#313 の狙い通り）に更新。
