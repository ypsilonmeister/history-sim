# 残存仮勢力 20 家の一括通常化（全国版から `stub` を全廃）

- 日付: 2027-01-02
- 対象 Issue: #430
- 基準: `732e044`（`e4-0.52`、全国 124 地域・73 勢力・276 人物、`1560-05〜1582-06`）
- 状態: 採用（オーナー承認の上、残存 20 家の `stub` を一括削除し固定ハッシュを再採取）

## 変更内容

`data/national/world_1560.json` に残っていた 20 家すべての `stub` キーを削除し、全国版 73 勢力すべてを通常勢力とした（既存の領地・資源・隣接・外交・人物・当主欠測は一切変更しない）。

- **領地・資源・隣接あり（1 家）**: `yura`（由良）
- **四国 8 家（局地領あり・資源 0・隣接なし）**: `chosokabe`・`motoyama`・`aki-tosa`・`tosa-ichijo`・`kono`・`saionji-iyo`・`utsunomiya-iyo`・`kagawa-sanuki`
- **関東無領 4 家（当主あり・領地 0）**: `oda-hitachi`・`nasu`・`numata`・`narita`
- **当主欠測 7 家（`head: null`・局地領あり）**: `kanbe-ise`・`honma-hamochi`・`isshiki-tango`・`yamana-inaba`・`tateishi-iki`・`momochi-iga`・`oki-kounoo`

あわせて、`data/national/sources/kanto.json`（5 件）・`shikoku.json`（8 件）の `placements` の `stub` を `false` に整合し、`ui/src/engine/integration/text.ts` へ 13 家の静的日本語名を追加、`docs/worldline/national_1560.md` を再生成した。

## 測定・検証結果（`amp=0`, `seed=0`, 266 か月）

- **既定（層 C ON）**:
  - 背骨採点: `16/43（必須 5/9・任意 11/34）` — 変更前と合格 ID 完全一致
  - 全 124 地域の支配月差: **0**、人物生死差: **0**、当主差: **0**、年代記件数: **1,608 → 1,608**
  - 無領 4 家は離散せず `exists: true`（`cannot_maintain_army` 266 月）、当主欠測 7 家は `no_living_head` 266 月、四国 8 家は `cannot_maintain_army`（香川のみ自然死後 `regency` 36 月）、由良は `below_threshold` 266 月。
  - `docs/worldline/national_1560.md` の差分は 88 行すべて「（仮）」表記の削除のみ。
- **参考（層 C OFF、`PROVISIONAL_VACANCY_CLOSED = 0`）**:
  - 由良の出兵（25 回）および当主欠測局地 3 件（丹後府中・百地砦・神戸城）の周辺吸収により、2,097 地域月差・背骨 `9/43 → 8/43`（必須 2/9 は維持、任意 7→6）。
- **全フラグ OFF 固定ハッシュ（`authority.integration.test.ts`）**:
  - 旧 `national_1560`: `e309aa3fd66bad6e:b9db94de85c0f2d2:a88a3684abff2814`
  - 新 `national_1560`: `5f92f69de5f539ca:5c99b86b742dd77b:4441bd7d80ccd3ad`
  - `owari_1552`・`okehazama` のハッシュおよび匿名化・100 年移動等の統合検査は変更なし。
