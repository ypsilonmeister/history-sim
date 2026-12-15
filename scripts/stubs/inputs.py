"""下書き（W-164〜W-170）と検証報告（W-174〜W-180）の読み込み。入力はリポジトリの外。"""
import glob, hashlib, json, os, re

ROOT = os.environ.get("HS_INPUTS", "/home/yuya/agent-work/hs-inputs")
# サイドカー名 -> (入力ディレクトリ, 下書き W, 検証 W)
BATCHES = {
    "tanba": ("tanba", "W-164", "W-174"),
    "chugoku": ("mori", "W-165", "W-175"),
    "shikoku": ("shikoku", "W-166", "W-176"),
    "kyushu": ("kyushu", "W-167", "W-177"),
    "ou": ("ou", "W-168", "W-178"),
    "hokuriku": ("hokuriku", "W-169", "W-179"),
    "kanto": ("kanto", "W-170", "W-180"),
}


def sha256(path):
    return hashlib.sha256(open(path, "rb").read()).hexdigest()


def paths(batch):
    d, w_draft, w_rep = BATCHES[batch]
    draft = glob.glob(os.path.join(ROOT, d, w_draft + "_draft.md"))[0]
    rep = glob.glob(os.path.join(ROOT, d, w_rep + "_report.txt"))[0]
    return draft, rep


def load_geography(batch):
    """下書き 2本目の JSON ブロックの geography（地点ID -> 項目）。"""
    draft, _ = paths(batch)
    blocks = re.findall(r"```json\n(.*?)```", open(draft, encoding="utf-8").read(), re.S)
    return json.loads(blocks[1])["geography"]


# 最終チェック判定（hs-inputs/final-checks/<圏>.md）を W-178 の判定に重ねる圏。奥羽（Issue #94）は
# 最終チェックが W-178 から5件を格下げしたので、地点の判定に反映する。ほかの圏は従来どおり W-17x の判定のまま。
FINAL_CHECK_BATCHES = ("ou",)


def final_check_path(batch):
    return os.path.join(ROOT, "final-checks", batch + ".md")


def load_final_check(batch):
    """最終チェックの末尾 JSON 付録を {id: 項目} で返す。"""
    t = open(final_check_path(batch), encoding="utf-8").read().replace("\x0b", " ")
    blocks = re.findall(r"```json\n(.*?)\n```", t, re.S)
    return {it["id"]: it for it in json.loads(blocks[-1])}


def apply_final_check(batch, ver):
    """地点の判定へ最終チェックの判定を重ねる。違いがあるのは判定・出典の強さ・確度・注記だけ。"""
    if batch not in FINAL_CHECK_BATCHES:
        return ver
    fc = load_final_check(batch)
    out = {}
    for pid, v in ver.items():
        f = fc[pid]
        if f["kind"] != "region":
            raise SystemExit(f"{batch}: 最終チェックの {pid} が地点でない")
        if f["verdict"] == v["verdict"]:
            out[pid] = v
            continue
        out[pid] = {**v, "verdict": f["verdict"], "evidence_type": f["evidence_type"], "confidence": f["confidence"],
                    "note": f["basis"], "w178_verdict": v["verdict"]}
    return out


def load_verdicts(batch):
    """検証報告 末尾の個別判定配列から kind == region のものを {id: 項目} で返す。"""
    _, rep = paths(batch)
    t = open(rep, encoding="utf-8").read().replace("\x0b", "\n")
    # 末尾の個別判定配列: 行頭の "[" の次の非空白が "{" で、最後まで読めるもの（最後の候補）
    arr = None
    for m in re.finditer(r"\[\s*\{", t):
        try:
            cand, _ = json.JSONDecoder().raw_decode(t[m.start():])
        except json.JSONDecodeError:
            continue
        if isinstance(cand, list) and cand and all(isinstance(x, dict) and "verdict" in x for x in cand):
            arr = cand
    if arr is None:
        raise SystemExit(f"{batch}: 判定配列が見つからない")
    out = {}
    for it in arr:
        if it.get("kind") == "region":
            if it["id"] in out:
                raise SystemExit(f"{batch}: 判定の重複 {it['id']}")
            out[it["id"]] = it
    return out
