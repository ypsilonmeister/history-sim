# 全国シートの SVG 地図

全国シートは東経128–143度・北緯30–42度を表示する。基準緯度36度で、経度1度を (2000/15)、緯度1度を ((2000/15)/\cos 36°) SVG 単位にする。地点の印には `map_sites.json` の実座標を使い、選択位置は48 SVG単位以上離す。位置を調整した地点は引き出し線で結ぶ。全景では支配者のいる地域と選択中の地域に支配チップを出す。

## 出典と抽出

- 海岸線は [Natural Earth 1:10m Land 5.1.1](https://www.naturalearthdata.com/downloads/10m-physical-vectors/10m-land/)、河川は [Natural Earth 1:10m Rivers and Lake Centerlines 5.0.0](https://www.naturalearthdata.com/downloads/10m-physical-vectors/10m-rivers-lake-centerlines/)。データは [Public domain](https://www.naturalearthdata.com/about/terms-of-use/)。
- 標高は [NOAA NCEI ETOPO 2022 v1](https://www.ncei.noaa.gov/products/etopo-global-relief-model) の60秒 surface GeoTIFF。出典情報と利用条件は [メタデータ](https://www.ncei.noaa.gov/access/metadata/landing-page/bin/iso?id=gov.noaa.ngdc.mgg.dem%3Aetopo_2022%3Bview%3Diso) を参照。範囲内の格子を切り出し、標高と局所起伏から山地を描く。

[manifest.json](../../scripts/map/national/manifest.json) に配布 URL、ファイル名、SHA-256 を記録する。配布元から取得したファイルを `/tmp/national-archives` にマニフェストのファイル名で置く。認証は不要。Python 3.12 と中部図と同じ固定依存を使う。

```sh
python3.12 -m venv /tmp/history-sim-map
/tmp/history-sim-map/bin/pip install -r scripts/map/chubu/requirements.txt
/tmp/history-sim-map/bin/python scripts/map/national/national_inputs.py /tmp/national-archives /tmp/national-inputs
/tmp/history-sim-map/bin/python scripts/map/national/generate.py --input-dir /tmp/national-inputs --output /tmp/national-map.json
cmp /tmp/national-map.json ui/src/data/generated/national-basemap.json
```

生成は固定入力のハッシュと陸域上の地点を検査し、400 KiB / gzip 120 KiB を上限にする。固定入力は `scripts/map/national/inputs/` に格納されており、オフラインでも生成できる。UI は生成済みの JSON を使う。

## #131 で残る作業

全国の地形・地点・シート切り替えを先に実装した。勢力の塗りには中部の既存18面を再投影し、残る38地域には実座標を中心とする暫定の四角形を置く。描画時に陸域で切り抜く。全国56面の共有境界と根拠、通行不可境界の破線、中部の追加地域レイヤーは未実装。
