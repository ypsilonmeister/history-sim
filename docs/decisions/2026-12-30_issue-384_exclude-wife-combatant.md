# `role === 'wife'` を指揮官・浸透工作員から除外する

- 日付: 2026-12-30
- 対象 Issue: #384
- ルール版: `e4-0.46`（基準 `f533906` / `e4-0.45`）
- 状態: 採用（既定世界線に差分なし）

## 背景・設計

- Issue #384 の独立診断および攻囲試験（`SIEGE_MONTHS=1, SIEGE_GARRISON_RATIO=45`）において、`role === 'wife'`（例: 毛利隆元の正室・尾崎局）が `freeCommanders`（野戦の代将・本領の守将）および `isFreeAgent`（浸透工作員）の候補に含まれ、当主不在時に出陣・守備に選ばれる不整合が確認された。
- `ui/src/engine/incident/state.ts` で以下を適用する:
  - `NON_COMMANDER_ROLES = ['house_authority', 'wife']` を定義し、`freeCommanders` から `wife` を除外する。
  - `NON_AGENT_ROLES` に `'wife'` を追加し、浸透工作員の候補から除外する。
- 既存の `house_authority` の扱いと同じ一般則であり、人物名・勢力名・年月による分岐はない。

## 測定・検証結果

基準 `f533906`（`e4-0.45`）上で確認した。

- **既定走行（全国版 `national_1560`・振幅 0・シード 0）**:
  - `npm run diff -- --base origin/main`: 背骨 **15/43（必須 5/9）完全一致**、出来事・月末の支配・当主・生死の差分 **0 件**。
- **`wife` 誤出陣・工作の解消確認（全国版 `role === 'wife'` 11 名、尾張版 0 名、桶狭間版 0 名）**:
  - 既定（`amp=0`, `amp=20` シード `0..4`）: `0 → 0`
  - 攻囲試験（`SIEGE_MONTHS=1, SIEGE_GARRISON_RATIO=45`, `amp=0`）: 尾崎局の石見出陣（1 件）が **0 件**に解消。
- **テスト・回帰**:
  - 新規単体テスト `ui/src/engine/incident/rolePermissions.test.ts`（3 件）追加。
  - パイロット人工世界の `fixtures.json`（築山殿 `role: "wife"` を含む）のみ最終ハッシュが更新されるため、`RULE_VERSION` を `e4-0.46` へ上げ、`golden.json`・`fixtures.json`・`docs/worldline/national_1560.md` を再生成した。
