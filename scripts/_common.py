"""CLI の共通部品。"""
import hashlib
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

DATA = ROOT / "data"
DEFAULT_WORLD = DATA / "integration" / "okehazama_world.json"
DEFAULT_REFERENCE = DATA / "integration" / "okehazama_reference.json"
DEFAULT_PATTERNS = DATA / "patterns" / "s0_patterns.json"
DEFAULT_EVAL_CASES = DATA / "integration" / "naming_eval_cases.json"


def int_list(text):
    """"0:12"（半開区間）か "0,20,40"。"""
    if ":" in text:
        start, end = text.split(":")
        return list(range(int(start), int(end)))
    return [int(x) for x in text.split(",")]


def read_json(path):
    with open(path, encoding="utf-8") as f:
        return json.load(f)


def input_hashes(**paths):
    return {name: hashlib.sha256(Path(p).read_bytes()).hexdigest() for name, p in paths.items()}


def emit(report, markdown, out_json, out_md):
    text = json.dumps(report, ensure_ascii=False, indent=2, sort_keys=True, allow_nan=False) + "\n"
    if out_json:
        Path(out_json).write_text(text, encoding="utf-8")
    if out_md:
        Path(out_md).write_text(markdown, encoding="utf-8")
    if not (out_json or out_md):
        sys.stdout.write(markdown)


def cell(value):
    if isinstance(value, float):
        return f"{value:.4f}"
    return "-" if value is None else str(value)


def table(headers, rows):
    lines = ["| " + " | ".join(headers) + " |", "|" + "---|" * len(headers)]
    lines += ["| " + " | ".join(cell(v) for v in row) + " |" for row in rows]
    return lines


def block(value):
    return ["```json", json.dumps(value, ensure_ascii=False, indent=2, allow_nan=False), "```"]
