#!/usr/bin/env python3
"""全国シートと残り全圏の仮置き（Issue #127）の取り込み。

下書き（W-164〜W-170）と検証（W-174〜W-180）を地点 ID で結合し、令制国1つ＝地域1つで
data/national/world_1560.json に足す。出力は決定的（2回実行して一致する）。
入力はリポジトリの外（HS_INPUTS、既定 /home/yuya/agent-work/hs-inputs）。標準ライブラリのみ。

  python3 scripts/stubs/build_stubs.py            # 書き出す
  python3 scripts/stubs/build_stubs.py --check    # 書き出さず、現在の data/ と一致するか確かめる
"""
import json, os, sys

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(os.path.dirname(HERE))
sys.path.insert(0, HERE)
import inputs as I  # noqa: E402

DATA = os.path.join(REPO, "data", "national")
ADJ = os.path.join(REPO, "scripts", "map", "national", "province_adjacency.json")
EXCLUDED = os.path.join(HERE, "excluded_edges.json")

# 国名 -> 地域 ID（G7）。新しい地域にする国
NEW = {
    "丹波": "tamba", "播磨": "harima", "備前": "bizen", "安芸": "aki", "周防": "suo", "長門": "nagato", "出雲": "izumo",
    "備後": "bingo", "石見": "iwami", "伯耆": "hoki", "因幡": "inaba", "備中": "bitchu", "土佐": "tosa", "伊予": "iyo",
    "阿波": "awa", "讃岐": "sanuki", "淡路": "awaji", "薩摩": "satsuma", "大隅": "oosumi", "日向": "hyuga",
    "豊前": "buzen", "豊後": "bungo", "筑前": "chikuzen", "筑後": "chikugo", "肥前": "hizen", "肥後": "higo",
    "陸奥": "mutsu", "出羽": "dewa", "越中": "etchu", "能登": "noto", "加賀": "kaga", "飛騨": "hida",
    "常陸": "hitachi", "下野": "shimotsuke", "下総": "shimousa", "上総": "kazusa", "安房": "awa_boso", "武蔵": "musashi",
}
# G3: 既存地域が表す国。サイドカーにだけ残す
EXISTING_PROVINCE = {"上野": "kozuke", "摂津": "settsu_akutagawa", "大和": "yamato_shigisan"}
# 世界の地域 ID -> CODH 側の国 ID（province_adjacency.json）。既存地域が表す国
EXISTING_FACE = {
    "owari": ["owari"], "mikawa": ["mikawa"], "suruga": ["suruga", "totomi"], "mino": ["mino"], "kai": ["kai"],
    "shinano_south": ["shinano"], "shinano_north": ["shinano"], "echigo": ["echigo"], "kozuke": ["kozuke"],
    "sagami": ["sagami"], "ise_south": ["ise"], "shima_tashiro": ["shima"], "omi_north": ["omi"], "omi_south": ["omi"],
    "echizen": ["echizen"], "wakasa": ["wakasa"], "settsu_akutagawa": ["settsu"], "yamato_shigisan": ["yamato"],
}
# 1つの国を2地域に分けている信濃の辺（§2-4、basis=model）
SHINANO_SIDE = {"hida": "shinano_south", "etchu": "shinano_north", "musashi": "shinano_south"}
# CODH の国 ID（新しい地域の ID と同じ綴りにしてある）。安房だけ CODH 側も awa_boso
CODH_ID = {rid: rid for rid in NEW.values()}

# 結果の期待値（設計 §2-2）: 地域 -> (主たる圏, 採用系の地点数, その国の地点数)
EXPECTED = {
    "tamba": ("tanba", 6, 10), "harima": ("tanba", 9, 9), "bizen": ("tanba", 7, 8),
    "aki": ("chugoku", 7, 9), "suo": ("chugoku", 2, 3), "nagato": ("chugoku", 1, 2), "izumo": ("chugoku", 2, 3),
    "bingo": ("chugoku", 3, 3), "iwami": ("chugoku", 3, 3), "hoki": ("chugoku", 1, 1), "inaba": ("chugoku", 3, 3),
    "bitchu": ("chugoku", 5, 6),
    "tosa": ("shikoku", 9, 12), "iyo": ("shikoku", 10, 11), "awa": ("shikoku", 4, 6), "sanuki": ("shikoku", 3, 5),
    "awaji": ("shikoku", 1, 1),
    "satsuma": ("kyushu", 4, 4), "oosumi": ("kyushu", 5, 5), "hyuga": ("kyushu", 6, 6), "buzen": ("kyushu", 3, 3),
    "bungo": ("kyushu", 4, 4), "chikuzen": ("kyushu", 7, 7), "chikugo": ("kyushu", 2, 2), "hizen": ("kyushu", 8, 8),
    "higo": ("kyushu", 5, 5),
    "mutsu": ("ou", 26, 31), "dewa": ("ou", 17, 18),
    "etchu": ("hokuriku", 9, 11), "noto": ("hokuriku", 4, 8), "kaga": ("hokuriku", 10, 11), "hida": ("hokuriku", 19, 20),
    "hitachi": ("kanto", 6, 8), "shimotsuke": ("kanto", 7, 9), "shimousa": ("kanto", 7, 9), "kazusa": ("kanto", 2, 4),
    "awa_boso": ("kanto", 1, 1), "musashi": ("kanto", 9, 9),
}
CONTROLLERS = {"aki": "mori", "suo": "mori", "nagato": "mori", "izumo": "amago"}
FACTIONS = {
    "mori": {"name": "毛利", "candidate_key": "mori"},
    "amago": {"name": "尼子", "candidate_key": "amago"},
}
ADOPTED = ("採用", "注記つき採用")

TEMPLATE = {
    "region": {"terrain": "plain", "population": 10000, "kokudaka": 3000, "devastation": 0, "garrison": 500,
               "mobilizable_troops": 200, "supply_stock": 200},
    "faction": {"treasury_supply": 200, "maintainable_troops": 0, "exhaustion": 0},
}
TEMPLATE_NOTE = ("史実の推定値ではない調整値（basis=model）。地域間・勢力間の差を付けないことで、推定値に見えることを避けた。"
                 "既存の仮勢力の地域（echigo・kozuke・sagami）と既存の仮勢力（uesugi・hojo）と同じ値。")

# W-164 は province 欄が無いので、地点 ID -> 国の対応表を持つ（settsu/yamato の8件は既存地域）
TANBA_PROVINCE = {
    "tamba-taki": "丹波", "yakami": "丹波", "kuroi": "丹波", "hikami": "丹波", "yagi-tamba": "丹波", "funai": "丹波",
    "kuwata": "丹波", "amada": "丹波", "ikaruga": "丹波", "tanno": "丹波",
    "oshio": "播磨", "tatsuno": "播磨", "miki": "播磨", "gochaku": "播磨", "himeji": "播磨", "aga": "播磨",
    "kozuki": "播磨", "harima-east": "播磨", "harima-west": "播磨",
    "tenjinyama": "備前", "kameyama-numa": "備前", "otogo": "備前", "toishi": "備前", "kanagawa-bizen": "備前",
    "ishiyama-bizen": "備前", "tatsunokuchi": "備前", "myozenji": "備前",
    "ikeda": "摂津", "itami": "摂津", "ibaraki": "摂津", "takatsuki": "摂津", "akutagawa": "摂津",
    "takayama-settsu": "摂津", "settsu-north": "摂津", "sawa-yamato": "大和",
}
SHIKOKU_AREA = {"土佐": "土佐", "伊予": "伊予", "瀬戸内": "伊予", "阿波": "阿波", "讃岐": "讃岐", "域外接続": "淡路"}
SHIKOKU_PROVINCE_POINTS = {"tosa": "土佐", "iyo": "伊予", "awa": "阿波", "sanuki": "讃岐"}
# ID 衝突の改名（Issue #78・#89・#93）: 入力の下書きは変えず、出力時の地点 ID だけを改名する
PLACE_RENAMES = {
    ("kyushu", "funai"): "funai-bungo",
    ("tanba", "funai"): "funai-tamba",    # 丹波・船井郡
    ("tanba", "toishi"): "toishi-bizen",  # 備前・砥石城（信濃の戸石城 toishi と区別）
}


def province_of(batch, pid, item):
    """地点の国名と、境界にまたがるか。戻り値 (国名 or None, 境界か)"""
    if batch == "tanba":
        return TANBA_PROVINCE[pid], False
    if batch == "shikoku":
        if pid in SHIKOKU_PROVINCE_POINTS:
            return SHIKOKU_PROVINCE_POINTS[pid], False
        return SHIKOKU_AREA[item["area"]], False
    p = item["province"]
    if "・" in p:  # 「薩摩・大隅境」「飛騨・越中」「陸奥・出羽境」「越後・上野」
        return None, True
    if batch == "ou":
        return ("陸奥" if p.startswith("陸奥") else "出羽" if p.startswith("出羽") else p), False
    return p, False


def candidate_controller(item):
    """国の地点の支配候補が単一の勢力ならその勢力 ID。null・複数・未知なら None"""
    for key in ("controller_candidate", "controller"):
        if key in item:
            c = item[key]
            return c if isinstance(c, str) else None
    return None


def build():
    adj = json.load(open(ADJ, encoding="utf-8"))
    points = adj["representative_points"]
    excluded = json.load(open(EXCLUDED, encoding="utf-8")) if os.path.exists(EXCLUDED) else []
    world = json.load(open(os.path.join(DATA, "world_1560.json"), encoding="utf-8"))
    # 取り込み済みの世界から出発しても同じ結果になるよう、この取り込みが足した地域を外す
    # 仮勢力（mori・amago）は本統合後に当主・後継・家を持つため、既に world にあれば保持する（Issue #90）
    # 地域の並びは保持し、crossings・appraised_kokudaka は正本サイドカーから導く（Issue #136）
    original_order = list(world["regions"])
    terrain_path = os.path.join(DATA, "sources", "terrain.json")
    stub_passages = {}
    if os.path.exists(terrain_path):
        for rec in json.load(open(terrain_path, encoding="utf-8")).get("records", []):
            if rec.get("kind") == "passage" and rec.get("in_world") is True:
                a, b = rec["id"].split("~")
                for x, y in ((a, b), (b, a)):
                    if x in NEW.values():
                        stub_passages.setdefault(x, {})[y] = {"obstacle": "none", "route": rec["value"]}
    appraisal_path = os.path.join(DATA, "sources", "appraisal.json")
    stub_appraisals = {}
    if os.path.exists(appraisal_path):
        for rec in json.load(open(appraisal_path, encoding="utf-8")).get("records", []):
            if rec["id"] in NEW.values():
                stub_appraisals[rec["id"]] = rec["appraised_kokudaka"]
    for rid in NEW.values():
        world["regions"].pop(rid, None)
    for r in world["regions"].values():
        r["neighbors"] = [n for n in r["neighbors"] if n not in NEW.values()]

    existing_ids = list(world["regions"])
    sidecars, region_info, order = {}, {}, []
    for batch in I.BATCHES:
        geo, ver = I.load_geography(batch), I.apply_final_check(batch, I.load_verdicts(batch))
        if set(geo) != set(ver):
            raise SystemExit(f"{batch}: 下書きと検証の地点が一致しない {set(geo) ^ set(ver)}")
        places, boundary = [], []
        for pid, item in geo.items():
            v = ver[pid]
            prov, is_boundary = province_of(batch, pid, item)
            out_pid = PLACE_RENAMES.get((batch, pid), pid)
            former_key = "draft_id" if batch == "tanba" else None
            rec = {
                "id": out_pid,
                **({former_key: pid} if former_key and out_pid != pid else {}),
                "name": item["name"], "province": prov, "kind": item.get("kind"),
                "candidates": {k: item[k] for k in ("controller_candidate", "claimant_candidates", "effective_controller",
                                                    "claimed_by", "local_control_candidate", "controller", "authority_or_contest")
                               if k in item},
                "verdict": v["verdict"], "evidence_type": v.get("evidence_type"), "confidence": v.get("confidence"),
                "note": v.get("note") or item.get("note"),
            }
            if out_pid != pid and not former_key:
                rec["former_id"] = pid
            if is_boundary:
                rec["province"] = item["province"]
                rec["placed_in"] = None
                rec["reason"] = "境界にまたがる地点。どの地域の根拠にも数えない（G6）"
                boundary.append(rec)
            elif prov in NEW:
                rid = NEW[prov]
                rec["placed_in"] = rid
                places.append(rec)
                ri = region_info.setdefault(rid, {"batch_counts": {}, "points": []})
                c = ri["batch_counts"].setdefault(batch, [0, 0])
                c[1] += 1
                if v["verdict"] in ADOPTED:
                    c[0] += 1
                ri["points"].append((batch, out_pid, v["verdict"], item))
            elif prov in EXISTING_PROVINCE:
                rec["placed_in"] = None
                rec["existing_region"] = EXISTING_PROVINCE[prov]
                rec["reason"] = "既存地域が表す国（G3）。既存地域の値は変えない"
                boundary.append(rec)
            else:
                raise SystemExit(f"{batch}/{pid}: 国 {prov!r} を割り付けられない")
        sidecars[batch] = {"places": places, "boundary_or_existing": boundary}

    # 検査: §2-2 の表と一致
    problems = []
    for rid, (batch, ad, tot) in EXPECTED.items():
        got = region_info.get(rid, {}).get("batch_counts", {}).get(batch)
        if got != [ad, tot]:
            problems.append(f"{rid}: 期待 {ad}/{tot}、実際 {got}")
    extra = set(region_info) - set(EXPECTED)
    if extra:
        problems.append(f"期待に無い地域 {sorted(extra)}")
    # G2: 採用系の地点が1件以上ある国だけを置く
    for rid, ri in region_info.items():
        if sum(c[0] for c in ri["batch_counts"].values()) < 1:
            problems.append(f"{rid}: 採用系の地点が無い")
    # G4: 国の地点が単一の勢力、かつ採用系のときだけ controller
    derived = {}
    for rid, ri in region_info.items():
        for batch, pid, verdict, item in ri["points"]:
            is_prov_point = pid == rid or (batch == "kanto" and pid == "awa-boso") or (batch == "shikoku" and pid == rid)
            if not is_prov_point:
                continue
            c = candidate_controller(item)
            if c is not None and verdict in ADOPTED:
                derived[rid] = c
    if derived != CONTROLLERS:
        problems.append(f"controller が §2-2 と食い違う: {derived} != {CONTROLLERS}")
    if problems:
        raise SystemExit("取り込みの検査に失敗（設計の表か規則のどちらを直すか決めてから進む）:\n  " + "\n  ".join(problems))

    # 地域の並び: 圏の順、表の順
    for rid in EXPECTED:
        order.append(rid)

    # 辺
    def existing_for(codh_pid, new_pid):
        for rid, faces in EXISTING_FACE.items():
            if codh_pid in faces:
                if codh_pid == "shinano":
                    return SHINANO_SIDE.get(new_pid)  # 信濃は新しい国ごとに側を決める
                return rid
        return None

    new_codh = {rid: rid for rid in NEW.values()}
    edges = set()
    for e in adj["edges"]:
        a, b = e["a"], e["b"]
        na, nb = a in new_codh, b in new_codh
        if na and nb:
            edges.add(tuple(sorted((a, b))))
        elif na or nb:
            new, old = (a, b) if na else (b, a)
            r = existing_for(old, new)
            if r:
                edges.add(tuple(sorted((new, r))))
    ex_keys = {tuple(sorted((x["a"], x["b"]))) for x in excluded}
    missing = ex_keys - edges
    if missing:
        raise SystemExit(f"excluded_edges に、辺として存在しない組がある: {sorted(missing)}")
    edges -= ex_keys

    nb = {rid: [] for rid in order}
    ex_nb = {r: [] for r in existing_ids}
    for a, b in sorted(edges):
        for x, y in ((a, b), (b, a)):
            if x in nb:
                nb[x].append(y)
            else:
                ex_nb[x].append(y)
    for rid in order:
        nb[rid] = sorted(nb[rid])

    # 世界へ
    for rid in order:
        reg = {
            "controller": CONTROLLERS.get(rid), "occupier": None, "occupying_campaign_id": None, "occupation_months": 0,
            "neighbors": nb[rid], **TEMPLATE["region"], "provisional": True,
        }
        crossings = {n: v for n, v in sorted(stub_passages.get(rid, {}).items()) if n in nb[rid]}
        if crossings:
            reg["crossings"] = crossings
        if rid in stub_appraisals:
            reg["appraised_kokudaka"] = stub_appraisals[rid]
        world["regions"][rid] = reg
    if all(rid in original_order for rid in world["regions"]):
        world["regions"] = {rid: world["regions"][rid] for rid in original_order}
    for rid in existing_ids:
        for n in sorted(ex_nb[rid]):
            if n not in world["regions"][rid]["neighbors"]:
                world["regions"][rid]["neighbors"].append(n)
    for fid, f in FACTIONS.items():
        if fid not in world["factions"]:
            world["factions"][fid] = {
                "exists": True, "status": "active", "head": None, "heir_status": "unknown", "heirs": [],
                **TEMPLATE["faction"], "name": f["name"], "stub": {"replace_with": fid, "schedule": []},
            }
    world["meta"]["stubs_127_note"] = (
        f"全国シートと残り全圏の仮置き（Issue #127）: 令制国1つ＝地域1つで {len(order)} 地域（支配者あり {len(CONTROLLERS)}、"
        f"無支配 {len(order) - len(CONTROLLERS)}）と仮勢力 {len(FACTIONS)}（{'・'.join(FACTIONS)}）を足した。"
        f"人物は置かない。資源・兵力は全地域で同じテンプレート値（人口10000・石高3000・守備500・動員200・補給200・地形plain）で、"
        f"史実の推定値ではない（basis=model）。支配は下書きが国の項目に単一の勢力を書き検証が採用したものだけで、"
        f"それ以外は無支配。出典と判定は sources/stubs_*.json、設計は DESIGN_11.md §11-36。")

    # map_sites（後続の本統合で追加された拠点はそのまま残す）
    sites_path = os.path.join(DATA, "map_sites.json")
    sites = json.load(open(sites_path, encoding="utf-8"))
    for rid in order:
        sites[rid] = [points[CODH_ID[rid]][0], points[CODH_ID[rid]][1]]
    map_sites = json.dumps(sites, ensure_ascii=False, indent=2) + "\n"

    # サイドカー
    out = {}
    all_edges_rows = []
    for batch, (d, wd, wr) in I.BATCHES.items():
        dp, rp = I.paths(batch)
        regs = [r for r in order if EXPECTED[r][0] == batch]
        meta = {
            "issue": 127, "unit": f"{wd}/{wr}", "provisional": True, "basis": "model",
            "note": ("仮置き。地域・勢力・値は圏ごとの本統合で置き換える（§11-18）。" + TEMPLATE_NOTE),
            "template": TEMPLATE,
            "inputs": {wd: {"file": os.path.basename(dp), "sha256": I.sha256(dp)},
                       wr: {"file": os.path.basename(rp), "sha256": I.sha256(rp)},
                       **({"final_check": {"file": os.path.basename(I.final_check_path(batch)), "sha256": I.sha256(I.final_check_path(batch))}}
                          if batch in I.FINAL_CHECK_BATCHES else {}),
                       "location": "リポジトリ外（調査入力）。再現は HS_INPUTS で場所を指す"},
            "adjacency": {"file": "scripts/map/national/province_adjacency.json",
                          "source": "CODH 旧国・旧郡境界データセット（幕末の国境。人間文化研究機構「幕末明治地勢地図境界データ」を加工、doi:10.20676/00000454、CC BY-NC 4.0）",
                          "basis": "inference", "min_shared_km": adj["meta"]["min_shared_km"]},
            "map_sites_note": "新しい地域の座標は CODH 国ポリゴンの代表点（小数3桁）。同データの派生値",
            "excluded_edges": [x for x in excluded if EXPECTED[x["a"] if x["a"] in EXPECTED else x["b"]][0] == batch],
            "rules": "G1 令制国1地域 / G2 採用系の地点がある国だけ / G3 既存地域の国は足さない / G4 国の地点が単一勢力かつ採用系のときだけ controller / G5 地域を持つ勢力だけ仮勢力 / G6 境界にまたがる地点は数えない（DESIGN §2）",
        }
        regions = {}
        for rid in regs:
            ri = region_info[rid]
            regions[rid] = {
                "controller": CONTROLLERS.get(rid),
                "controller_basis": "source（国の地点の支配候補が単一で、検証が採用）" if rid in CONTROLLERS else "無支配。下書きが国単位の支配を保留したので、城・郡から推定しない",
                "neighbors": nb[rid],
                "adopted_places": {b: c[0] for b, c in ri["batch_counts"].items()},
                "total_places": {b: c[1] for b, c in ri["batch_counts"].items()},
            }
        sc = {"meta": meta, "regions": regions, "places": sidecars[batch]["places"],
              "boundary_or_existing_places": sidecars[batch]["boundary_or_existing"]}
        if batch == "chugoku":
            sc["factions"] = {fid: {"name": f["name"], "stub": {"replace_with": fid, "schedule": []}, "head": None,
                                    "basis": "source（W-165 faction_identity_candidates の当主候補は置かない）"}
                              for fid, f in FACTIONS.items()}
            sc["relations_not_placed"] = "新しい仮勢力は人物も予定も無く、関係（relations）を置かない。採用された関係の判定は圏ごとの本統合で置く"
        if batch == "hokuriku":
            sc["kaga_note"] = "加賀一向一揆の指導部は通常勢力にはしない（#95）。正統性・宗教層の仕組みは #102。controller は null"
        out[os.path.join(DATA, "sources", f"stubs_{batch}.json")] = json.dumps(sc, ensure_ascii=False, indent=2) + "\n"

    out[os.path.join(DATA, "world_1560.json")] = json.dumps(world, ensure_ascii=False, indent=2)
    if map_sites:
        out[sites_path] = map_sites
    return out, order, nb


def main():
    out, order, nb = build()
    if "--check" in sys.argv:
        bad = [p for p, s in out.items() if not os.path.exists(p) or open(p, encoding="utf-8").read() != s]
        print("一致" if not bad else "不一致: " + ", ".join(bad))
        sys.exit(1 if bad else 0)
    for p, s in out.items():
        open(p, "w", encoding="utf-8").write(s)
    print(f"{len(order)} 地域を書き出した:", ", ".join(f"{r}({len(nb[r])})" for r in order))


if __name__ == "__main__":
    main()
