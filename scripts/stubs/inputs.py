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
