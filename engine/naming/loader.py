"""JSON のパターン定義を読み込み、静的に検証して PatternRegistry を作る。"""
import hashlib
import json
from pathlib import Path
from types import MappingProxyType

from .schema import (CompositeChain, HistoryPattern, PatternDictionaries, PatternRegistry,
                     Predicate, SourceConfidence)

DEFAULT_PATTERN_PATH = Path(__file__).resolve().parents[2] / "data" / "patterns" / "s0_patterns.json"
ENTITY_KINDS = ("regions", "factions", "persons")

_PARAMS = {
    "incident_kind": ("kind",),
    "party_role": ("role", "entity", "equals"),
    "location": ("exact_regions", "allow_neighbor_hops"),
    "time_window": ("start_month_index", "end_month_index"),
    "pre_state": (),
}
_OUTCOME_PARAMS = {
    "battle_outcome": ("equals",),
    "causal_person_death": ("target_person", "allowed_reasons"),
}


class PatternValidationError(ValueError):
    pass


def _require(ok, message):
    if not ok:
        raise PatternValidationError(message)


def _freeze(value):
    if isinstance(value, dict):
        return MappingProxyType({k: _freeze(v) for k, v in value.items()})
    if isinstance(value, list):
        return tuple(_freeze(v) for v in value)
    return value


def _predicate(raw, where):
    for key in ("id", "category", "exact_required", "partial_core", "params"):
        _require(key in raw, f"{where}: predicate lacks {key}")
    where = f"{where}.{raw['id']}"
    category, params = raw["category"], raw["params"]
    if category == "outcome":
        _require(params.get("type") in _OUTCOME_PARAMS, f"{where}: unknown outcome type")
        needed = _OUTCOME_PARAMS[params["type"]]
    else:
        _require(category in _PARAMS, f"{where}: unknown category {category}")
        needed = _PARAMS[category]
    for key in needed:
        _require(key in params, f"{where}: params lacks {key}")
    if category == "party_role":
        _require(params["entity"] in ("factions", "persons"), f"{where}: bad entity")
    if category == "time_window":
        _require(params["start_month_index"] <= params["end_month_index"], f"{where}: empty window")
    if category == "pre_state":
        _require(params.get("persons_alive") or params.get("relation_not_friendly"),
                 f"{where}: no sub-condition")
    return Predicate(raw["id"], category, bool(raw["exact_required"]), bool(raw["partial_core"]),
                     _freeze(params))


def _pattern(raw):
    for key in ("pattern_id", "version", "display_name", "partial_display_template",
                "primary_kind", "unique_per_world", "source_confidence", "predicates"):
        _require(key in raw, f"pattern {raw.get('pattern_id')}: lacks {key}")
    where = raw["pattern_id"]
    predicates = tuple(_predicate(p, where) for p in raw["predicates"])
    ids = [p.predicate_id for p in predicates]
    _require(len(ids) == len(set(ids)), f"{where}: duplicate predicate id")
    _require(any(p.exact_required for p in predicates), f"{where}: exact_required is empty")
    _require(any(p.partial_core for p in predicates), f"{where}: partial_core is empty")
    _require(all(p.exact_required for p in predicates if p.partial_core),
             f"{where}: partial_core must be a subset of exact_required")

    chain = None
    raw_chain = raw.get("composite_chain")
    if raw_chain is not None:
        _require(raw_chain.get("require_causal_link", True) is True,
                 f"{where}: only causal-link chaining is supported")
        months = raw_chain.get("max_chain_months")
        _require(isinstance(months, int) and months >= 0, f"{where}: bad max_chain_months")
        _require(raw["primary_kind"] not in raw_chain["chain_kinds"],
                 f"{where}: chain_kinds must not contain primary_kind")
        chain = CompositeChain(tuple(raw_chain["chain_kinds"]), months,
                               raw_chain.get("max_causal_depth", 4))
    if any(p.params.get("type") == "causal_person_death" for p in predicates):
        _require(chain is not None and "person_died" in chain.chain_kinds,
                 f"{where}: causal_person_death needs a person_died composite_chain")

    source = raw["source_confidence"]
    return HistoryPattern(
        where, raw["version"], raw["display_name"], raw["partial_display_template"],
        raw["primary_kind"], bool(raw["unique_per_world"]), chain,
        SourceConfidence(source["evidence_type"], source["confidence"],
                         tuple(source["claims_ref"]), source["source_note"]),
        predicates)


def build_registry(data):
    """辞書形式の定義から PatternRegistry を作る。入力は変更しない。"""
    patterns = tuple(sorted((_pattern(p) for p in data.get("patterns", ())),
                            key=lambda p: p.pattern_id))
    ids = [p.pattern_id for p in patterns]
    _require(len(ids) == len(set(ids)), "duplicate pattern_id")
    dictionaries = data.get("dictionaries", {})
    aliases = dictionaries.get("aliases", {})
    _require(set(aliases) <= set(ENTITY_KINDS), "unknown alias kind")
    text = json.dumps(data, sort_keys=True, separators=(",", ":"), ensure_ascii=False)
    digest = hashlib.sha256(text.encode("utf-8")).hexdigest()[:16]
    return PatternRegistry(
        patterns,
        PatternDictionaries(
            _freeze({kind: dict(aliases.get(kind, {})) for kind in ENTITY_KINDS}),
            _freeze(dict(dictionaries.get("geography_hierarchy", {})))),
        f"{data.get('version', 'unversioned')}+sha256:{digest}")


def load_registry(path=DEFAULT_PATTERN_PATH):
    with open(path, encoding="utf-8") as f:
        return build_registry(json.load(f))
