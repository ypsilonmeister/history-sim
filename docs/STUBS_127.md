# 全国の仮置きの観測（Issue #127）

> 注記（Issue #136）: 以下の数値は `RULE_VERSION` `e4-0.17` 時点の観測。以後の規則・データの変更（`e4-0.21`、奥羽・丹波などの統合）は反映していない。層C・A・B による変化は `docs/PASSABILITY_136.md`。

生成: `node scripts/run-ts.mjs scripts/observe-stubs127.ts`（振幅 0・10・20・40 × シード 0..19、命名なし）の出力を集計した。**受け入れ線は置かない観測値**（`docs/PERIOD_101.md` の流儀。Issue 本文の「§10-4 の形」は DESIGN.md・DESIGN_11.md に無いので、これに読み替えた）。

**どの世界の値か**: 既存×新規の辺のうち `kai~musashi`・`shinano_south~musashi`・`shinano_south~hida`・`echizen~kaga`（受け入れ線のため）と `settsu_akutagawa~tamba/harima`（局地拠点の形のため）を外した世界。外した辺は `sources/stubs_*.json` の `meta.excluded_edges`。外した辺を戻すと振幅0でも既存18地域が変わる（DESIGN_11.md §11-36）。

## 新しい地域へ実勢力が侵攻した run 数（20 run 中）と、最初の月

| 振幅 | 侵攻のあった run | 最初の侵攻（月番号） | 地域別（run 数） |
|---|---|---|---|
| 0 | 0 | - | - |
| 10 | 10 | 18725 | tamba 7, etchu 4 |
| 20 | 17 | 18725 | hida 14, tamba 10, etchu 6, kaga 3, noto 1, harima 1 |
| 40 | 16 | 18725 | hida 13, tamba 12, etchu 6, harima 4, kaga 2, noto 2, inaba 1 |

月番号 18725 は 1560-05（実行の最初の月）。

1567-12 の取り手（20 run 中）: 振幅20は越中・能登・加賀が20 run とも武田、飛騨が武田17・斎藤3、丹波が若狭武田10、播磨が若狭武田1。振幅40は越中・能登・加賀が武田20、飛騨が武田16・斎藤4、丹波が若狭武田9、播磨が若狭武田2。振幅10は越中が武田4、丹波が若狭武田7。武田が北陸へ広がる主な経路は、残した辺 `shinano_north~etchu`（越中）と、そこから先の無支配域づたい（能登・加賀）。外した辺（`shinano_south~hida` ほか）を戻すと、この広がりはさらに大きくなる見込み（計測していない）。

## 支配が初期値（毛利・尼子の4地域以外は無支配）から変わった run 数（20 run 中）

| 振幅 | 時点 | 変わった地域（run 数） |
|---|---|---|
| 0 | 1567-12 | - |
| 0 | 1573-12 | - |
| 10 | 1567-12 | tamba 7, etchu 4 |
| 10 | 1573-12 | tamba 7, etchu 4 |
| 20 | 1567-12 | etchu 20, noto 20, kaga 20, hida 20, tamba 10, harima 1 |
| 20 | 1573-12 | etchu 20, noto 20, kaga 20, hida 20, tamba 10, harima 1 |
| 40 | 1567-12 | etchu 20, noto 20, kaga 20, hida 20, tamba 9, harima 2 |
| 40 | 1573-12 | etchu 20, noto 20, kaga 20, hida 20, tamba 12, harima 2 |

## 新しい地域での合戦のあった run 数

| 振幅 | 地域別（run 数） |
|---|---|
| 0 | - |
| 10 | tamba 7, etchu 4 |
| 20 | hida 14, tamba 10, etchu 6, kaga 3, noto 1, harima 1 |
| 40 | hida 13, tamba 12, etchu 6, harima 4, kaga 2, noto 2, inaba 1 |

## 新しい仮勢力の断絶

毛利・尼子の `status` が 1573-12 に `active` でなかった run×勢力: **0**（全 80 run）。地域を失っても `status` は `active` のまま残る（`stubHeadless.test.ts` の観測と同じ）。


## 外した6辺を戻した世界の観測（`observe-stubs127.ts --with-excluded`、振幅 0・20・40 × シード 0..19）

外した辺（`kai~musashi`・`shinano_south~musashi`・`shinano_south~hida`・`echizen~kaga`・`settsu_akutagawa~tamba/harima`）を全部戻した世界。受け入れ線なしの観測値。`settsu_akutagawa` の2辺は戻しても侵攻に現れない（芥川は三好の局地拠点）。

| 振幅 | 侵攻のあった run | 最初の侵攻（月番号） | 地域別（run 数） | 1573-12 に初期値と違う地域（取り手 run 数、上位10） |
|---|---|---|---|---|
| 0 | 20 | 18726 | kaga 20, hida 20, musashi 20, shimousa 20, hitachi 20 | kaga=asakura 20, hida=takeda 20, shimousa=takeda 20, musashi=takeda 20 |
| 20 | 20 | 18725 | hida 19, kaga 18, tamba 10, etchu 8, musashi 7, shimousa 3, shimotsuke 1, hitachi 1, awa_boso 1 | mutsu=takeda 20, dewa=takeda 20, etchu=takeda 20, noto=takeda 20, hitachi=takeda 20, shimotsuke=takeda 20, shimousa=takeda 20, kazusa=takeda 20, awa_boso=takeda 20, musashi=takeda 20 |
| 40 | 20 | 18725 | hida 19, kaga 17, tamba 12, etchu 8, musashi 7, shimotsuke 2, kazusa 1, noto 1, mutsu 1 | mutsu=takeda 20, dewa=takeda 20, etchu=takeda 20, noto=takeda 20, hitachi=takeda 20, shimotsuke=takeda 20, shimousa=takeda 20, kazusa=takeda 20, awa_boso=takeda 20, musashi=takeda 20 |

振幅0でも、20 run すべてで武田が飛騨・武蔵・下総を、朝倉が加賀を取る。つまり外した辺を戻すと振幅0の既存18地域の結果が変わる（既存の支配・年代記の変化は、この表の外で `compare-worlds.ts --stubs127` が検出する）。振幅20・40 では武田が奥羽・関東残部・北陸の広い範囲を取る。辺を戻す判断（受け入れ線を満たす歴史的な見え方か）はオーナーの裁定事項。

## 測っていないこと

- （外した辺を戻した世界は上で測った。）武田の西・南への侵攻 run の既存の上限（0/4/6/7、§11-20 裁定）との比較。新しい辺で武田（`shinano_north~etchu`）や斎藤（`mino~hida`）の前線が変わるので、振幅>0の比較は別に取る必要がある。
- 新しい仮勢力を相手にした `stub_front`（§11-20）の発火数。仮勢力は予定が空なので 0 の見込みだが、数えていない。
- 振幅>0 の既存トレース・参照事実の変化。`docs/worldline/national_1560.md` は振幅0・シード0 の記録で、既存部分は不変。

## 設計の論点: 通行できる辺と価値・費用の軸（コーディネーター指示 2026-12-13、未設計）

- 現状のエンジンの隣接は「通行できる」と「国が接している」を区別しない。山国（飛騨など）は、国境が接していても峠・街道が細いのに、平地と同じ辺として侵攻先になる。出荷した世界では、飛騨への侵攻が 14/20 run（振幅20）・13/20 run（振幅40）、1567-12 に武田が持つのが 17/20 run（振幅20）。これは歴史的に不自然な結果で、`shinano_south~hida` を入れない判断の根拠になっている。
- 論点1: 辺を「通行できる辺（峠・街道）」と「国が接しているだけの辺」に分けるか。分けるなら根拠の形は `sources/terrain.json` の `crossings` に倣う（今回の新しい辺には `crossings` を置いていない）。ゲームの意味が変わる設計なので、DESIGN.md への追記と裁定が先で、本 PR では実装しない。
- 論点2: 侵攻先の選択に、目標の価値と費用（地形・距離・守備）の軸があるか。Issue #71（戦争コア）の線で扱う。
- 本 PR の範囲では、上の観測（侵攻 run 数）を記録するまで。設計は別 Issue で起こす。

## 未計測の項目と扱い

- 武田の西・南への侵攻 run の既存の上限（0/4/6/7）との振幅>0の比較: 本 PR では測らない。外した辺の裁定と通行の設計が決まってから、辺の構成を固定して測る（それまでの数は、構成ごとに変わり比較にならない）。
- `stub_front`（§11-20）の発火数: 年代記の出来事ではなく侵攻判定の理由なので、数えるには判定側に計測用の出口が要る。仮勢力は予定が空なので発火の見込みは 0。エンジンを変えない本 PR では測らない。

## 再現手順

入力（下書き W-164〜W-170、検証 W-174〜W-180）はリポジトリの外（`HS_INPUTS`、既定 `/home/yuya/agent-work/hs-inputs/`）。サイドカーの `meta.inputs` に W 番号とファイルの SHA-256 を残してある。

```sh
# 国の接し方の表と代表点（shapely が要る。CODH から85件の GeoJSON を取得する）
python3 scripts/map/national/prepare_adjacency.py /tmp/codh
# 世界・サイドカー・map_sites への取り込み（標準ライブラリのみ。決定的）
python3 scripts/stubs/build_stubs.py            # 書き出し
python3 scripts/stubs/build_stubs.py --check    # 現在の data/ と一致するか
# 振幅0の不変（基準は仮置きを足す前の worktree）
cd ui && node scripts/run-ts.mjs scripts/compare-worlds.ts --stubs127 <基準のルート> <このリポジトリ> --seeds 0:20
# 既存×新規の辺を1本ずつ足したときの影響
cd ui && node scripts/run-ts.mjs scripts/measure-stubs127-edges.ts <基準のルート> <このリポジトリ> --seeds 0:2
```

## 出典とクレジット

国の接し方と地図の代表点は、CODH『旧国・旧郡境界データセット』（https://geoshape.ex.nii.ac.jp/kg/ 、人間文化研究機構「幕末明治地勢地図境界データ」を加工、doi:10.20676/00000454、[CC BY-NC 4.0](https://creativecommons.org/licenses/by-nc/4.0/)）から計算した。リポジトリに置くのは国の組と共有境界長、代表点（小数3桁）だけで、ポリゴンは置かない。**非商用ライセンスの派生値を含む（座標を含む）。この扱いでよいかはオーナーの判断事項**。幕末の国境で1560年の国境を代用している（`basis: inference`）。

## 仮アンカー（描画の仮置き）

全国シートと2シートUI（Range 1）は別 Issue に分離した（Issue #127 の裁定）。`ui/src/data/geography.national.ts` は、現行の投影の外にある新規地域に、緯度経度を投影した点を図の内側へ寄せ、既存拠点から52以上離れる最寄りの空きへずらした**仮の拠点・仮の四角形**を置く。表示位置は地理を表さない。Range 1 の投影で全アンカーが再配置されるまでの仮置きで、`worlds.test.ts` の期待値は変えていない。
