# 中部シートの SVG 地図

全国版 `national_1560` の地形には現代の公開地理データを使う。勢力圏と無支配域は移動グラフを表現するゲーム用のモデル。無支配域では地色が見える。勢力の塗りはゲーム用の区域を示す。地域間を直接移動できる組は世界データの隣接で決まる。遠江は駿河の面に含め、相模の面は武蔵まで伸ばして上野と利根川流域で接続する。桶狭間シートの地図は従来の座標を使う。

## SVG を再生成する

Python 3.12 とリポジトリ直下から実行する。固定入力の入手先と SHA-256 は [manifest.json](../../scripts/map/chubu/manifest.json) にある。通常の UI ビルド、閲覧、SVG の再生成は地理データ配信サービスに接続しない。

出力は2ファイル。`chubu-shapes.json`（地域の塗り。全国シートにも再投影する）と `chubu-terrain.json`（海岸・河川・山地。「中部」シートを開いたときだけ読み込む）。

```sh
python3.12 -m venv /tmp/history-sim-map
/tmp/history-sim-map/bin/pip install -r scripts/map/chubu/requirements.txt
/tmp/history-sim-map/bin/python scripts/generate-chubu-map.py --output-dir /tmp/chubu-a
/tmp/history-sim-map/bin/python scripts/generate-chubu-map.py --output-dir /tmp/chubu-b
for f in chubu-shapes.json chubu-terrain.json; do
  cmp /tmp/chubu-a/$f /tmp/chubu-b/$f
  cmp /tmp/chubu-a/$f ui/src/data/generated/$f
done
/tmp/history-sim-map/bin/python scripts/map/chubu/test_geometry.py
```

手元に Python 3.12 がない場合は、Docker の `python:3.12-slim` が固定環境になる（全国シートの生成器も同じ環境で動く）。

```sh
mkdir -p /tmp/map-out
docker run --rm -v "$PWD":/repo:ro -v /tmp/map-out:/out -w /repo -e PYTHONDONTWRITEBYTECODE=1 python:3.12-slim sh -c '
  apt-get update -qq && apt-get install -y -qq libexpat1
  pip install -q -r scripts/map/chubu/requirements.txt
  python scripts/generate-chubu-map.py --output-dir /out
  python scripts/map/national/generate.py --output /out/national-basemap.json'
```

既定の出力先は `ui/src/data/generated`。生成時に SHA-256、量子化後の隣接グラフ、峠・河川の根拠、地点の所属、2ファイル合計で 200 KiB / gzip 60 KiB の上限を検査する。Python と依存は固定版を使う。

地形のパスは [svg_paths.py](../../scripts/map/svg_paths.py) で相対座標（`M…l…z`）にする。0.1 単位の格子上の整数差分なので無損失。`chubu-shapes.json` は、UI が座標の組を拾って全国シートへ再投影するため、絶対座標のまま出力する。

## 地形の入力を再抽出する

- [Natural Earth 1:10m Land 5.1.1](https://www.naturalearthdata.com/downloads/10m-physical-vectors/)（[Public domain](https://www.naturalearthdata.com/about/terms-of-use/)）。配布 ZIP を取得する。
- [Geofabrik Japan 2014-01-01](https://download.geofabrik.de/asia/japan/japan-140101.osm.pbf)。`waterway=river` の本流を名前、relation ID、way ID で追う。抽出は [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/) で配布する。 [© OpenStreetMap contributors](https://www.openstreetmap.org/copyright)
- NASA JPL SRTMGL1 1 秒メッシュ（DOI [10.5067/MEaSUREs/SRTM/SRTMGL1.003](https://doi.org/10.5067/MEaSUREs/SRTM/SRTMGL1.003)）。固定入力には ESA SNAP ミラーの ZIP を使った。ファイルごとにマニフェスト記載の取得先からダウンロードし、`<granule>.zip` の名前で同じディレクトリに置く。別配布元の ZIP は圧縮方法が異なる場合があるため、ZIP のハッシュはミラーのアーカイブに対応する。

NASA から直接取得するときは [Earthdata Login](https://urs.earthdata.nasa.gov/) に登録し、 Earthdata Search で LP DAAC アプリへのアクセスを許可する。`~/.netrc` に `machine urs.earthdata.nasa.gov login ユーザー名 password パスワード` を設定し、`chmod 600 ~/.netrc` で保護する。権限がなければ `curl --netrc --location --fail --cookie-jar /tmp/chubu-earthdata.cookies --cookie /tmp/chubu-earthdata.cookies` は HTTP エラーで止まる。Earthdata 側の認証とアプリの承認を確認する。資格情報はリポジトリに保存しない。

各アーカイブをマニフェストの SHA-256 と照合する。次のコマンドで別ディレクトリに抽出し、生成時に固定入力の SHA-256 と照合できる。

```sh
mkdir -p /tmp/chubu-inputs
map_python=/tmp/history-sim-map/bin/python
"$map_python" scripts/map/chubu/prepare.py land /path/to/ne_10m_land.zip /tmp/chubu-inputs/land.json
"$map_python" scripts/map/chubu/prepare.py rivers /path/to/japan-140101.osm.pbf /tmp/chubu-inputs/rivers.json
"$map_python" scripts/map/chubu/prepare.py dem /path/to/granule-directory /tmp/chubu-inputs/elevation.npz
"$map_python" scripts/generate-chubu-map.py --input-dir /tmp/chubu-inputs --output-dir /tmp/chubu-a
```

## 描画データ

- 投影は [map_projection.json](../../data/national/map_projection.json)、地点の緯度・経度は [map_sites.json](../../data/national/map_sites.json) が正本。GeoJSON は経度・緯度の順。城と地点の印、街道、作戦矢印は投影座標を参照し、選択用のコールアウトは引き出し線で地物と結ぶ。伊勢・志摩は線形投影のまま全国版の表示高（`viewportHeight`）を 780 に広げ、既存の地形抽出範囲に含まれる南側の余白を使う。両区画の境界線はゲーム用の概略で、海岸線で閉じた面を使う。
- およそ 500 m の格子上で標高を平滑化し、標高と局所起伏で山地を面にする。D8 の流下先の異なる集水域の間から分水界を抽出し、短い枝を除いて間隔を空けた稜線記号を描く。低地は地色を残す。
- [territory.geojson](../../scripts/map/chubu/territory.geojson) の共有線と内点で領域を指定する。河川・峠の区間は地物 ID と接続位置を記録し、生成した地物の線形を共有線に取り込む。線分網を海岸で閉じて面にし、指定した無支配域と外周の残りの面は勢力塗りから除外する。峠・河川の対応は [terrain.json](../../data/national/sources/terrain.json) のゲーム設定と照合する。
- 海岸・河川の単純化許容値は 0.75 SVG 単位、山地・稜線は 1.5 単位。共通の 0.1 単位グリッドで境界を節点化してから面を作る。合流点を共有する河川は合流点で分割してから単純化する。
