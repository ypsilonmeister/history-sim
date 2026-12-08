# 戦国箱庭 — S0 ビューア

`data/` の JSON を読み込んで動く静的アプリ（Vite + React + TypeScript）。既定の画面は発生型ビューア（`data/integration/`・`data/patterns/`）で、台本型（`data/pilot/`）は `?mode=scripted` かボタンで切り替える。

```sh
npm ci
npm run dev        # 開発サーバー
npm test           # TS エンジン・地図座標のテスト（python3 で engine/core.py との一致も検証）
npm run build      # 型チェックして dist/ へ静的出力
npm run preview    # dist/ を配信
```

- `src/engine/` は UI に依存しない `engine/core.py` の移植。意味論を変えるときは両方を直し、`parity.test.ts` で一致を確認する。
- `src/engine/incident/` は発生型エンジン `engine/incident/` の移植。上の台本型とは独立で、共有するのは `sha256.ts` だけ。詳しくは次節。
- 操作キー（台本型）: Space で再生／一時停止、← → で1ステップ移動、Ctrl+Z で直前の世界線へ戻る。

## 発生型ビューア

- `src/engine/naming/` は命名器 `engine/naming/` の移植、`src/engine/integration/` は `engine/integration/` のうち実行・参照照合の移植（4軸ゲートとフィッティングは移植していない）と、画面用のキーフレーム・世界線比較・ダイジェスト。正本は Python で、`parity.test.ts` と `integration.test.ts` が毎回 Python を実行して照合する。
- 月末状態は6か月ごとのキーフレームから再実行して作る。月ごとの全スナップショットは持たない。
- 標本は IndexedDB（`history-sim-viewer`）に保存する。台本型の標本（localStorage）とは別。
- 発生型エンジンに引き戻し機構はない。手入れの反応は、同じ seed・振幅の無介入の世界との差分で示す。

## 発生型エンジン（`src/engine/incident/`）

正本は Python。React / DOM / `node:*` に依存せず、状態・記録のキー名は Python のままなので、スナップショット（JSON）を相互に読める。

```sh
npx vitest run src/engine/incident/              # Python とのパリティ（python3 が必要）
npx playwright install chromium && npm run test:browser   # headless Chromium での実行確認
python3 scripts/gen_incident_fixtures.py         # fixtures.json の再生成（--check でずれを検出）
```

### 版と保証範囲

一致を保証するのは、`rule_version = e3-0.2` かつ `rng_salt = e1-0.1` の下で、fixture と差分スイープが通る入力のうち、下の言語差に当たらないもの。Python・TS・fixture の版がずれるとテストが失敗し、版の違うスナップショットは読み込みを拒否する。版を上げるときは Python を先に変え、TS を追随させ、fixture を再生成する。版を上げずに Python の意味論を変えた場合は、パリティテストが差分として検出できる範囲に限られる。なお、Python 正本は E4 以降（`e4-0.2`）へ先行しており、E4 の TS 移植までは TS・fixture とも `e3-0.2` 止めの状態（`gen_incident_fixtures.py --check`、`src/engine/incident/parity.test.ts`、および `src/engine/integration/integration.test.ts` の `E2 統合の Python parity` は E4 差分で失敗する）。

### 言語差（移植できなかった意味論）

1. 安全整数（±(2^53−1)）を超える値、非整数、0 以下の除数になる状態計算は、TS では例外にする（Python は続ける場合がある）。
2. JS は `1` と `1.0` を区別できない。Python が拒否する float の介入値 `5.0` を TS は受け入れる。
3. Python は `bool` を `int` として受け入れる（介入値・`amplitude`）。TS は拒否する。
4. 例外は種類（`ValueError`↔`IncidentValueError`、`KeyError`↔`MissingKeyError`、`InvariantViolationError`）を合わせるだけで、型名と文面は一致しない。型そのものが壊れた入力（配列の位置に文字列など）では種類も保証しない。
5. Python は `world_seed` の型を検査しない。TS は安全整数だけを受ける。float の `1.0` は Python では `"1.0"` として乱数キーに入るが、JSON を読んだ TS では `1` になり、**例外にならず乱数がずれる**。相互読込の保証は整数の seed に限る。
6. 出生中止の原因を集める ID の解析で、Python の `int()` が受ける前後の空白・`+`・`_` を TS は受けない（エンジンが作る ID には現れない）。
7. `canonical_state_hash` は安全整数でない数値を含む状態を TS では拒否する（Python は float もハッシュする）。
8. 未知の config キーは、TS では `IncidentValueError`（Python は `TypeError`）。
9. `__proto__` という ID は TS では扱えない。
