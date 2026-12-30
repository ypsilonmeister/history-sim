# `role === 'wife'` を指揮官・浸透工作員から除外する（`NON_COMBATANT_WIFE_ENABLED`）

- 日付: 2026-12-30
- 対象 Issue: #384
- ルール版: `e4-0.45`（変更なし、既定無効で実装）
- 状態: `e4-0.46` で統合採用済み（詳細は [2026-12-31_issue-313-384_e4-046-defaults.md](2026-12-31_issue-313-384_e4-046-defaults.md)）

## 背景・設計

- Issue #384 の独立診断および攻囲試験（`SIEGE_MONTHS=1, SIEGE_GARRISON_RATIO=45`）において、`role === 'wife'`（例: 毛利隆元の正室・尾崎局）が `freeCommanders`（野戦の代将・本領の守将）および `isFreeAgent`（浸透工作員）の候補に含まれ、当主不在時に出陣・守備に選ばれる不整合が確認された。
- `NON_COMBATANT_WIFE_ENABLED`（0/1、既定 `0`）を追加し、`1` のときに `freeCommanders` と `isFreeAgent` から `role === 'wife'` を除外する（既存の `house_authority` の扱いと同じ一般則で、人物名・勢力名・年月による分岐なし）。

## 測定・検証結果

基準 `0738477`（`e4-0.45`）上で確認した。

- **全国版（振幅 0・シード 0）**:
  - `NON_COMBATANT_WIFE_ENABLED=1`: 背骨 **15/43（必須 5/9）完全一致**、出来事・月末の支配・当主・生死の差分 **0 件**。
- **`wife` 誤出陣・工作の解消確認（全国版 `role === 'wife'` 11 名、尾張版 0 名、桶狭間版 0 名）**:
  - 既定（`amp=0`, `amp=20` シード `0..4`）: `0 → 0`
  - 攻囲試験（`SIEGE_MONTHS=1, SIEGE_GARRISON_RATIO=45`, `amp=0`）: 尾崎局の石見出陣（1 件）が **0 件**に解消。
- **既定昇格時の既存テスト影響（裁定が必要な 2 件）**:
  1. `ui/src/integration/decisionRngAudit.integration.test.ts:69`（Issue #380）: 「尾崎局除去（`amp=20, seed=7`, 層 C OFF）で現行に 53 地域月差が出る」前提のテストが、尾崎局が指揮官・工作員にならなくなることで **53 → 0** に解消される。
  2. `ui/src/engine/incident/golden.test.ts:142`: パイロット人工世界の築山殿（`role: "wife"`）の工作が止まることで、同世界線に依存していた被覆 2 種別（`faction_dispersed`, `intrigue_failed`）の調整が必要になる。
  - 上記 2 件のテスト期待値変更は裁定を要するため、本 PR ではオプトイン（既定 `0`）で実装し、既定世界線・全テストを無変更・全緑に保っている。
