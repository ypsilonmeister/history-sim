# 上杉（越後）の本データ化 検証記録（Issue #87）

- 基点: `origin/main` = `cf3bbb0`（ルール `e4-0.15`）。エンジン・`RULE_VERSION`・golden は変更なし
- 変更: 新規人物9名、景虎の出生所属（`nagao-fuchu-house`）と名跡継承（`uesugi-house` の `adoption`、`from` 18736）、撤収予定 `uesugi-1560-etsuzan-withdraw` の削除、サイドカーの判定反映（W-173、138件）
- 再現: `cd ui && npm run typecheck && npm test && npm run test:integration && npm run data:py`、`npm run worldline -- --check`
- 世界線の差分: `docs/worldline/national_1560.md` はデータのハッシュ行だけが変わり、支配・当主・トレース・参照事実の記録は同一
- 未達: 滞陣・小田原包囲・帰国の3点目標。越山は 2026-12-11 の試走（80run）で上野を占領できず、作戦が残らないため（DESIGN.md §11-28）。小田原3件の `excluded` の理由更新は #110 のマージ後
