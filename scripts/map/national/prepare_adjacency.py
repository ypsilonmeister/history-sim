"""CODH『旧国・旧郡境界データセット』から、令制国どうしの接し方（事実の表）だけを計算する。

出典: https://geoshape.ex.nii.ac.jp/kg/ （人間文化研究機構「幕末明治地勢地図境界データ」を加工、
doi:10.20676/00000454、CC BY-NC 4.0）。ポリゴンはリポジトリに置かない。置くのは国の組と
共有境界の長さだけ（province_adjacency.json）。

使い方: python3 prepare_adjacency.py [取得先ディレクトリ]   （既定 /tmp/codh。無ければ取得する）
必要: shapely, numpy
"""
import hashlib, json, math, os, re, sys, urllib.request

BASE = "https://geoshape.ex.nii.ac.jp/kg"
WORK = sys.argv[1] if len(sys.argv) > 1 else "/tmp/codh"
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "province_adjacency.json")
MIN_KM = 8.0  # 共有境界の長さの閾値（基準緯度36°の km）。これ未満は山中の三国境などの点接触に近いとみなして辺にしない（モデルの判断、basis=model）

# 明治の分割国を1560年の区分に合わせて束ねる（陸奥・出羽は分割しない）
MERGE = {"K27": "mutsu", "K28": "mutsu", "K29": "mutsu", "K30": "mutsu", "K31": "mutsu",
         "K32": "dewa", "K33": "dewa"}
ROMAJI = {
 "山城": "yamashiro", "大和": "yamato", "河内": "kawachi", "和泉": "izumi", "摂津": "settsu", "伊賀": "iga",
 "伊勢": "ise", "志摩": "shima", "尾張": "owari", "三河": "mikawa", "遠江": "totomi", "駿河": "suruga",
 "甲斐": "kai", "伊豆": "izu", "相模": "sagami", "武蔵": "musashi", "安房": "awa_boso", "上総": "kazusa",
 "下総": "shimousa", "常陸": "hitachi", "近江": "omi", "美濃": "mino", "飛騨": "hida", "信濃": "shinano",
 "上野": "kozuke", "下野": "shimotsuke", "若狭": "wakasa", "越前": "echizen", "加賀": "kaga", "能登": "noto",
 "越中": "etchu", "越後": "echigo", "佐渡": "sado", "丹波": "tamba", "丹後": "tango", "但馬": "tajima",
 "因幡": "inaba", "伯耆": "hoki", "出雲": "izumo", "石見": "iwami", "隠岐": "oki", "播磨": "harima",
 "美作": "mimasaka", "備前": "bizen", "備中": "bitchu", "備後": "bingo", "安芸": "aki", "周防": "suo",
 "長門": "nagato", "紀伊": "kii", "淡路": "awaji", "阿波": "awa", "讃岐": "sanuki", "伊予": "iyo",
 "土佐": "tosa", "筑前": "chikuzen", "筑後": "chikugo", "豊前": "buzen", "豊後": "bungo", "肥前": "hizen",
 "肥後": "higo", "日向": "hyuga", "大隅": "oosumi", "薩摩": "satsuma", "壱岐": "iki", "対馬": "tsushima", "對馬": "tsushima",
}


def fetch(k):
    p = os.path.join(WORK, k + ".geojson")
    if not os.path.exists(p):
        os.makedirs(WORK, exist_ok=True)
        urllib.request.urlretrieve(f"{BASE}/geojson/{k}.geojson", p)
    return p


def main():
    from shapely.geometry import shape
    from shapely.ops import unary_union
    import shapely

    def transform(g):  # 緯度経度 -> 等距離円筒の km（基準緯度 36°）
        return shapely.transform(g, lambda c: c * [111.0 * math.cos(math.radians(36)), 111.0])
    html = urllib.request.urlopen(f"{BASE}/resource/").read().decode()
    names = {}
    for m in re.finditer(r'<tr class="r\d" id="(K\d+)">(.*?)</tr>', html, re.S):
        tds = re.findall(r"<td[^>]*>(.*?)</td>", m.group(2), re.S)
        names[m.group(1)] = re.sub(r"<[^>]*>", "", tds[2]).strip()
    sums, geoms = {}, {}
    for k in sorted(names):
        if k not in MERGE and names[k] not in ROMAJI:
            print("skip", k, names[k])  # 琉球など、1560年の全国版の範囲外
            continue
        p = fetch(k)
        sums[k] = hashlib.sha256(open(p, "rb").read()).hexdigest()
        feats = json.load(open(p))["features"]
        g = transform(unary_union([shape(f["geometry"]).buffer(0) for f in feats])).simplify(0.02)
        pid = MERGE.get(k) or ROMAJI[names[k]]
        geoms[pid] = unary_union([geoms[pid], g]) if pid in geoms else g
    ids = sorted(geoms)
    edges, below = [], []
    for i, a in enumerate(ids):
        for b in ids[i + 1:]:
            ga, gb = geoms[a], geoms[b]
            if not ga.envelope.buffer(0.1).intersects(gb.envelope):
                continue
            if ga.distance(gb) > 0.1:
                continue
            # 共有境界の長さ: a の境界のうち b から 50 m 以内の部分（km 座標で測る）
            km = ga.boundary.intersection(gb.buffer(0.05, quad_segs=2)).length
            if km >= MIN_KM:
                edges.append({"a": a, "b": b, "shared_km": round(km, 1)})
            elif km >= 2.0:
                below.append({"a": a, "b": b, "shared_km": round(km, 1)})
    pts = {}
    for pid in ids:
        g = geoms[pid]
        if g.geom_type == "MultiPolygon":  # 離島ではなく本土側の最大の面から取る
            g = max(g.geoms, key=lambda x: x.area)
        r = g.representative_point()
        pts[pid] = [round(r.y / 111.0, 3), round(r.x / (111.0 * math.cos(math.radians(36))), 3)]
    manifest_sha = hashlib.sha256("".join(f"{k}:{sums[k]}" for k in sorted(sums)).encode()).hexdigest()
    json.dump({
        "meta": {
            "source": "CODH 旧国・旧郡境界データセット（幕末の国境）",
            "url": BASE + "/", "doi": "10.20676/00000454", "license": "CC BY-NC 4.0（ポリゴンは配布しない。国の組と共有境界長のみ）",
            "credit": "人間文化研究機構「幕末明治地勢地図境界データ」を加工",
            "basis": "inference", "note": "幕末の国境で1560年の国境を代用。陸奥（K27-K31）・出羽（K32,K33）は明治の分割国を束ねた。海峡は陸で接しないので辺にしない。",
            "min_shared_km": MIN_KM, "points_note": "representative_points は国ポリゴンの代表点（[緯度, 経度]、小数3桁）。地図の地点の座標に使う",
            "geojson_sha256_of_hashes": manifest_sha,
            "geojson_sha256": sums,
            "computed_with": "shapely; shared_km は基準緯度36°の等距離円筒で測った概算。辺の有無の判定にだけ使う",
        },
        "provinces": ids,
        "below_threshold": below,
        "representative_points": pts,
        "edges": edges,
    }, open(OUT, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    print(len(ids), "provinces", len(edges), "edges ->", OUT)


if __name__ == "__main__":
    main()
