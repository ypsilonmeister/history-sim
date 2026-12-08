# 戦国箱庭 — S0 ビューア

`data/` の JSON を読み込んで動く静的アプリ（Vite + React + TypeScript）。既定の画面は発生型ビューア（`data/integration/`・`data/patterns/`）で、台本型（`data/pilot/`）は `?mode=scripted` かボタンで切り替える。

```sh
npm ci
npm run dev        # 開発サーバー
npm test           # エンジン・地図座標のテスト（Python 不要）
npm run gates      # 4軸ゲートの実測（例: -- --seeds 20:120 --deaths --out-md gates.md）
npm run fit        # パラメータのフィッティング
npm run golden     # golden の更新（-- --check でずれを検出）
npm run build      # 型チェックして dist/ へ静的出力
npm run preview    # dist/ を配信
```

- `src/engine/` は UI に依存しないエンジンの**正本**（DESIGN.md §12）。Python の `engine/` は凍結した参照実装で、更新しない。`src/engine/` 直下は台本型。
- `src/engine/incident/` は発生型エンジン。上の台本型とは独立で、共有するのは `sha256.ts` だけ。詳しくは次節。
- 操作キー（台本型）: Space で再生／一時停止、← → で1ステップ移動、Ctrl+Z で直前の世界線へ戻る。

## 発生型ビューア

- `src/engine/naming/` は命名器、`src/engine/integration/` は実行・参照照合・4軸ゲート・フィッティングと、画面用のキーフレーム・世界線比較・ダイジェスト。計測の CLI は `scripts/`（ファイル I/O は CLI 側だけで、`src/engine/` は `node:*` に依存しない）。
- 月末状態は6か月ごとのキーフレームから再実行して作る。月ごとの全スナップショットは持たない。
- 標本は IndexedDB（`history-sim-viewer`）に保存する。台本型の標本（localStorage）とは別。
- 発生型エンジンに引き戻し機構はない。手入れの反応は、同じ seed・振幅の無介入の世界との差分で示す。地図のゴーストもこの無介入の世界で、史実ではない。
- 画面は台本型と同じ戦略画面シェル（HUD・地図・右パネル・コマンドデッキ）。レイアウトは `styles/layout.css` を共有し、差分は `styles/incident.css` に書く。表示部品は `components/incident/`、エンジンの型から表示モデルを作る純関数は `src/adapter/`。
- 命名された大事件（完全一致・部分一致と差異）と無名の大事件は、再生・「次の月」・手入れの直後にカットインで出る。表示中は再生が止まる。
- 操作部品は DOM に1つだけ置き、PC・観察モード・スマホ縦横はグリッドの切り替えで対応する。

## 発生型エンジン（`src/engine/incident/`）

React / DOM / `node:*` に依存しない。状態・記録のキー名はスネークケース。

```sh
npx vitest run src/engine/incident/                       # 発生型のテスト
npx playwright install chromium && npm run test:browser   # headless Chromium での実行確認
```

### 版と golden

`src/engine/golden/golden.json` は、固定した入力（台本型・発生型・命名器・統合）の出力の SHA-256。テストはこれと比較して、意図しない意味論の変化を検出する。golden が示すのは「以前の TS と同じ」ことまでで、Python との一致の根拠は切替時の記録（[docs/PARITY_FINAL.md](../docs/PARITY_FINAL.md)）だけ。

意味論を意図して変えるときの手順:

1. TS を変える。
2. 版（`incident/rng.ts` の `RULE_VERSION`）を上げる。版の違うスナップショットは読み込みを拒否する。
3. `npm run golden` で `golden.json` と `incident/fixtures.json` の導出行（版・乱数見本・最終ハッシュ）を更新し、変わったケースが意図どおりか確かめる。

`fixtures.json` の入力（runs / stages など）は静的なファイルで、ケースを足すときは直接編集してから `npm run golden` を実行する。

### 入力の制約

1. 安全整数（±(2^53−1)）を超える値、非整数、0 以下の除数になる状態計算は例外にする。
2. `world_seed` は安全整数、`amplitude` は 0 以上の整数。`bool` は拒否する。
3. JSON を読むと `1.0` は `1` と区別できないので、整数の欄の `5.0` は受け付ける。
4. 未知の config キーは `IncidentValueError`。
5. `canonical_state_hash` は安全整数でない数値を含む状態を拒否する。
6. `__proto__` という ID は扱えない。
