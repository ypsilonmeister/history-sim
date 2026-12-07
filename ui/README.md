# 戦国箱庭 — S0 ビューア

`data/pilot/` の JSON を読み込んで動く静的アプリ（Vite + React + TypeScript）。

```sh
npm ci
npm run dev        # 開発サーバー
npm test           # TS エンジン・地図座標のテスト（python3 で engine/core.py との一致も検証）
npm run build      # 型チェックして dist/ へ静的出力
npm run preview    # dist/ を配信
```

- `src/engine/` は UI に依存しない `engine/core.py` の移植。意味論を変えるときは両方を直し、`parity.test.ts` で一致を確認する。
- 操作キー: Space で再生／一時停止、← → で1ステップ移動、Ctrl+Z で直前の世界線へ戻る。
