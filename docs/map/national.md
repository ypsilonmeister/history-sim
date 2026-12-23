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

生成は固定入力のハッシュと陸域上の地点を検査し、400 KiB / gzip 120 KiB を上限にする。固定入力は `scripts/map/national/inputs/` に格納されており、オフラインでも生成できる。UI は生成済みの JSON を使う。パスは [svg_paths.py](../../scripts/map/svg_paths.py) で相対座標にする（無損失）。固定環境の Docker の手順は [chubu.md](chubu.md) にある。

## 勢力の塗りと境界

56地域の面と境界線は、1920年の郡界を令制国に束ねて作る（[Issue #134](https://github.com/ypsilonmeister/history-sim/issues/134)、DESIGN_11.md §11-78）。局地拠点14件（芥川・信貴山・七尾・松倉と四国の10件）は領域の根拠がないので、実座標を中心とする同じ大きさの四角を印として置く。支配者のいない地域にも境界線を描き、描画時に陸域で切り抜く。通行不可の境界を表す破線は、通行可能性の設計（Issue #127）の後に扱う。

### 出典と利用条件

- [国土数値情報「行政区域データ」（N03）](https://nlftp.mlit.go.jp/ksj/gml/datalist/KsjTmplt-N03-2015.html) の大正9年（1920-01-01時点）版、府県別45件（02〜46）。国土交通省。このデータを加工して作成した。
- 2026-12-24 に確認した条件: 上記ページの「このデータの使用許諾条件」が「商用可」。[旧約款準拠版の規約](https://nlftp.mlit.go.jp/ksj/other/agreement_02.html) は「商用可」を「商用目的での利用（複製物の再配布を含む）が可能なもの」と定義する。
- 同じ規約は、加工物の利用者にも約款の内容（データごとのライセンス、不完全性、適用限界など）を伝達・継承するよう求める。この地図データを再利用するときは、出典と加工の明示に加えて、上の規約に従う。
- 配布 URL、SHA-256、固定入力の SHA-256 は [boundaries_manifest.json](../../scripts/map/national/boundaries_manifest.json) に置く。

### 束ね方

対応表は [province_counties.json](../../scripts/map/national/province_counties.json)。全郡・市を1回ずつ書き、未割り当て・重複・未知の郡名は生成を止める。水面（`所属未定` と属性のない面）はどこにも割り当てず、陸を埋める工程で最寄りの面に入れる。小笠原は範囲外。

- 1国＝1地域が基本。駿河は遠江を含む。南伊勢は一志・飯南・多気・度会の各郡と宇治山田市（残りは地域のない北伊勢）。
- 近江の北は伊香・東浅井・坂田の各郡。上野の西は碓氷・群馬・北甘楽・多野の各郡と高崎市、東は新田・山田・邑楽・佐波、北は東西の残り（郡の記述を持たない補集合）。信濃の北は水内・高井・更級・埴科・小県・安曇・東筑摩の各郡と長野・上田・松本市、南は諏訪・伊那・西筑摩・佐久。
- 地域のない16国（山城・河内・和泉・摂津・大和・伊賀・紀伊・伊豆・丹後・但馬・美作・隠岐・佐渡・壱岐・対馬・北伊勢）は塗らない。地域のない国どうしの線は描かない。

### 町村単位の例外

1896〜97年ごろの郡の再編で国をまたいで合併した郡は、町村で指定する。出典（URL と該当の文言）は対応表の `exceptions` にある。

| 町村 | 国 |
|---|---|
| 囎唹郡の志布志町・西志布志村・大崎村・野方村・松山村・月野村 | 日向 |
| 伊佐郡の菱刈村・東太良村・西太良村 | 大隅 |
| 鹿児島郡の東桜島村・西桜島村 | 大隅 |
| 大島郡の十島村 | 薩摩 |
| 北葛飾郡の南桜井村・川辺村・富多村・宝珠花村・桜井村・金杉村・豊岡村 | 下総 |

CODH との不一致は候補を探す手がかりにだけ使い、CODH に合わせる変更はしない。

### 限界

- 1920年の郡界で1560年の国境を代用する（`basis: inference`）。国境の変更、河川の付け替え、干拓は反映しない。たとえば下総と武蔵の境は、寛永年間の変更より前は西の古利根川にあったが、この地図は変更後の区分に近い。
- 信濃・上野・近江・伊勢の内側の線はゲーム用の区分（`basis: model`）で、細く薄い線にする。
- 中部シートの面は作り直していない。相模・武蔵などの形は2つのシートで異なる。

### 再生成

府県別 ZIP を `/tmp/n03` に置く（コミットしない）。`boundaries.json.gz` から先はオフラインで生成できる。Python 3.12 と中部図と同じ固定依存を使う。

```sh
/tmp/history-sim-map/bin/python scripts/map/national/prepare_boundaries.py /tmp/n03 /tmp/national-boundaries
cmp /tmp/national-boundaries/boundaries.json.gz scripts/map/national/inputs/boundaries.json.gz
/tmp/history-sim-map/bin/python scripts/map/national/generate_regions.py --output /tmp/national-regions.json
cmp /tmp/national-regions.json ui/src/data/generated/national-regions.json
(cd scripts/map/national && /tmp/history-sim-map/bin/python test_regions.py)
```

生成の順序は、郡を地域と国に束ねる → 一つの線分網で対象の陸を埋める → 共有線を両側で同時に簡略化する（許容値1.5単位、海岸線は動かさない） → 境界線を取り出す → 塗りの面だけを海へ8単位広げる。境界線を海へ広げる前の面から取るので、海峡をまたぐ境界はできない。上限は `national-regions.json` が 256 KiB / gzip 80 KiB、`boundaries.json.gz` が 3 MiB。面と境界線のパスは下地と同じ相対座標（`scripts/map/svg_paths.py`）で書く。`national-regions.json` は全国版の JS に入るので、[初回ロードの上限](../LOADING_156.md)（`npm run bundle:check`）にも数えられる。2026-12-24 の計測は入口＋全国版が gzip 257,050 B で、上限の 240,000 B を超える。

生成器は、対応表の網羅、面の重なりと未充填（0.05%以下）、境界線が内陸で途切れないこと、地点の所属、移動グラフとの差、海への拡張が他の面の陸に出ないこと（陸の0.001%以下）、容量を検査し、違反したら出力しない。拡張のはみ出しは、埋めた面の和に対して測る。面の海岸は描く海岸線と格子の丸めの分だけ違い、その細い帯はどの面の陸でもない。

### 移動グラフとの差

境界は地理を示し、移動できるかは世界データの `neighbors` が決める。「接する」は海へ広げる前の面の共有線が合計1.0単位（約0.7 km）以上のこと。正本は [expected_adjacency_diff.json](../../scripts/map/national/expected_adjacency_diff.json)。

| 組 | 差 | 理由 |
|---|---|---|
| `kozuke_east`～`sagami` | 辺があるのに接しない | 間に武蔵がある。中部シートは相模の面を武蔵まで伸ばして上野と接続していた |
| `kozuke_west`～`sagami` | 辺があるのに接しない | 間に武蔵がある。中部シートは相模の面を武蔵まで伸ばして上野と接続していた |
| `bingo`～`iyo` | 接するのに辺がない | N03 では陸で接しない。瀬戸内の島が下地の粗い海岸線の上でつながり、約1 kmの接触になる |
| `bizen`～`sanuki` | 接するのに辺がない | 瀬戸内の島（直島諸島の北）で県境が陸上を通る。移動経路ではない |
| `echizen`～`hida` | 接するのに辺がない | CODH の共有境界が 8 km 未満で、§11-36 が辺にしなかった組 |
| `echizen`～`kaga` | 接するのに辺がない | §11-36 で意図して外した辺（足すと振幅0の結果が変わる） |
| `echizen`～`mino` | 接するのに辺がない | 中部シート由来の移動グラフ（ゲーム上の移動経路のモデル）に辺がない |
| `echizen`～`omi_south` | 接するのに辺がない | 中部シート由来の移動グラフ（ゲーム上の移動経路のモデル）に辺がない |
| `hida`～`shinano_north` | 接するのに辺がない | 中部シート由来の移動グラフ（ゲーム上の移動経路のモデル）に辺がない |
| `hida`～`shinano_south` | 接するのに辺がない | §11-36 で意図して外した辺（足すと振幅0の結果が変わる） |
| `hyuga`～`satsuma` | 接するのに辺がない | CODH の共有境界が 8 km 未満で、§11-36 が辺にしなかった組 |
| `ise_south`～`shima_tashiro` | 接するのに辺がない | 中部シート由来の移動グラフ（ゲーム上の移動経路のモデル）に辺がない |
| `kai`～`musashi` | 接するのに辺がない | §11-36 で意図して外した辺（足すと振幅0の結果が変わる） |
| `kozuke_north`～`shinano_north` | 接するのに辺がない | 中部シート由来の移動グラフ（ゲーム上の移動経路のモデル）に辺がない |
| `kozuke_north`～`shinano_south` | 接するのに辺がない | 中部シート由来の移動グラフ（ゲーム上の移動経路のモデル）に辺がない |
| `mikawa`～`mino` | 接するのに辺がない | 中部シート由来の移動グラフ（ゲーム上の移動経路のモデル）に辺がない |
| `mino`～`omi_north` | 接するのに辺がない | 中部シート由来の移動グラフ（ゲーム上の移動経路のモデル）に辺がない |
| `musashi`～`shimotsuke` | 接するのに辺がない | CODH の共有境界が 8 km 未満で、§11-36 が辺にしなかった組 |
| `musashi`～`shinano_south` | 接するのに辺がない | §11-36 で意図して外した辺（足すと振幅0の結果が変わる） |
| `omi_south`～`tamba` | 接するのに辺がない | CODH の共有境界が 8 km 未満で、§11-36 が辺にしなかった組 |
| `omi_south`～`wakasa` | 接するのに辺がない | 中部シート由来の移動グラフ（ゲーム上の移動経路のモデル）に辺がない |
| `shinano_south`～`suruga` | 接するのに辺がない | 中部シート由来の移動グラフ（ゲーム上の移動経路のモデル）に辺がない |

### CODH との照合（2026-12-24、参考値）

CODH『旧国・旧郡境界データセット』の68国と、束ねた面の一致度（IoU）を手元で比べた。合格条件ではなく、CODH の座標は取り込まない。0.95以上は、町村の例外の適用前が56国、適用後が59国。適用で大隅（0.843）・薩摩（0.903）・日向（0.937）が0.95以上になった。

| 国 | IoU | 主な差 |
|---|---:|---|
| 伊豆 | 0.820 | 伊豆諸島（大島・八丈）を含むかの違い |
| 近江 | 0.831 | 琵琶湖。N03 の水面は郡に入らない |
| 河内 | 0.918 | 摂津の東成郡との境、南河内郡の一部 |
| 出雲 | 0.923 | 郡単位の大きな差はない（湖や海岸の扱い。個別には切り分けていない） |
| 飛騨 | 0.926 | 美濃の郡上郡の一部が CODH では飛騨 |
| 遠江 | 0.926 | 志太郡の一部が CODH では遠江。対応表は郡単位で駿河とする |
| 志摩 | 0.930 | 志摩郡と度会郡の境 |
| 駿河 | 0.943 | 同じ志太郡の差 |
| 備前 | 0.946 | 郡単位の大きな差はない（個別には切り分けていない） |
