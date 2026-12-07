#!/usr/bin/env python3
"""パイロットの静的検証（設計 4-2 手順3 の先行実施）。

初期状態にイベントを order 順に適用し、各イベントの前提条件が
その時点の状態で満たされるかを確認する。
「史実初期状態から全イベントが史実順に発火できる」ことの最小検証。
設計 v0.8: 硬い前提（hard）のみ発火を妨げ、factor は不成立でも発火する（寄与として記録）。
"""
import copy
import datetime
import json
import math
import re
import sys
from pathlib import Path

HERE = Path(__file__).parent

SOURCE_ID_RE = re.compile(r"^RS-\d+$")
CLAIM_ID_RE = re.compile(r"^R-[A-Z]{2}-(POP|KOKU|MOBB|MOBT|FLD)-\d+$")
DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
LEDGER_CLAIM_RE = re.compile(r"^\|\s*(R-[A-Z]{2}-[A-Z]+-\d+)\s*\|", re.MULTILINE)
LEDGER_SOURCE_RE = re.compile(r"^\|\s*(RS-\d+)\s*\|", re.MULTILINE)

METRIC_UNIT = {
    "population": "persons",
    "kokudaka": "koku",
    "mobilization_base": "persons_per_100koku",
    "mobilizable_troops": "persons",
    "field_troops": "persons",
}
METRIC_ABBR = {
    "population": "POP",
    "kokudaka": "KOKU",
    "mobilization_base": "MOBB",
    "mobilizable_troops": "MOBT",
    "field_troops": "FLD",
}
PROVINCE_METRICS = set(METRIC_UNIT.keys())
CASTLE_METRICS = {"population", "kokudaka"}
METHOD_CATEGORY_METRICS = {
    "source_value": PROVINCE_METRICS,
    "published_estimate": PROVINCE_METRICS,
    "later_value_backapplication": PROVINCE_METRICS,
    "later_census_backprojection": {"population"},
    "kokudaka_conversion": {"population"},
    "military_levy_inversion": {"population"},
    "levy_case": {"mobilization_base"},
    "kokudaka_levy": {"mobilizable_troops"},
    "model_assumption": PROVINCE_METRICS,
}
SOURCE_CLASSES = {"primary", "secondary"}
SOURCE_EVIDENCE_TYPES = {"primary", "official_secondary", "compiled", "unverified"}
RECORD_EVIDENCE_TYPES = SOURCE_EVIDENCE_TYPES | {"model"}
ACCESS_VALUES = {"viewed", "cited_only"}
GRANULARITIES = {"province", "castle_or_fort", "out_of_scope"}
STATUS_VALUES = {"attested", "estimated", "provisional", "unknown"}
CONFIDENCE_VALUES = {"confirmed", "probable", "tradition"}
REQUIRED_RECORD_KEYS = (
    "claim_id",
    "status",
    "range",
    "unit",
    "data_year",
    "applies_to_year",
    "geography",
    "method_category",
    "method",
    "derived_from",
    "source_ids",
    "evidence_type",
    "confidence",
    "retroactive",
    "retroactive_note",
    "limitations",
)


def _is_int(value):
    return isinstance(value, int) and not isinstance(value, bool)


def _is_finite_nonneg_number(value):
    if isinstance(value, bool):
        return False
    if isinstance(value, int):
        return value >= 0
    if isinstance(value, float):
        return math.isfinite(value) and value >= 0
    return False


def _is_nonempty_str(value):
    return isinstance(value, str) and bool(value.strip())


def _validate_range_obj(obj, strict_lt, label, errors):
    if not isinstance(obj, dict):
        errors.append(f"{label}: dict 形式の {{low, high}} が必要")
        return False
    if "low" not in obj or "high" not in obj:
        errors.append(f"{label}: low と high が必要")
        return False
    low, high = obj["low"], obj["high"]
    if not _is_finite_nonneg_number(low) or not _is_finite_nonneg_number(high):
        errors.append(f"{label}: low と high は有限の非負数が必要（bool 不可）")
        return False
    if strict_lt:
        if not (low < high):
            errors.append(f"{label}: low < high が必要（点値は不可: {low}..{high}）")
            return False
    else:
        if not (low <= high):
            errors.append(f"{label}: low <= high が必要（{low}..{high}）")
            return False
    return True


def validate_resources(doc, region_ids, ledger_text) -> list[str]:
    """資源データ（resources.json）を静的検証し、エラー文字列のリストを返す。"""
    errors: list[str] = []

    if not isinstance(doc, dict):
        return ["トップレベルは JSON オブジェクト（dict）である必要があります"]

    if not isinstance(ledger_text, str):
        errors.append("ledger_text は文字列である必要があります")

    # 1. トップレベル
    if not _is_int(doc.get("schema_version")) or doc.get("schema_version") != 1:
        errors.append("schema_version は整数 1 である必要があります")
    if doc.get("calendar") != "wareki_month":
        errors.append("calendar は 'wareki_month' である必要があります")
    if doc.get("usage") != "initial_and_sensitivity_only":
        errors.append("usage は 'initial_and_sensitivity_only' である必要があります")

    ref_date = doc.get("reference_date")
    ref_year = 1560
    if not isinstance(ref_date, dict):
        errors.append("reference_date は dict である必要があります")
    else:
        y = ref_date.get("year")
        m = ref_date.get("month")
        if not _is_int(y) or y != 1560 or not _is_int(m) or m != 5:
            errors.append("reference_date は year=1560, month=5 である必要があります")
        else:
            ref_year = y

    # 6. 出典（sources[]）
    sources_raw = doc.get("sources")
    source_map: dict[str, dict] = {}
    if not isinstance(sources_raw, list):
        errors.append("sources はリストである必要があります")
    else:
        for idx, src in enumerate(sources_raw):
            prefix = f"sources[{idx}]"
            if not isinstance(src, dict):
                errors.append(f"{prefix}: dict である必要があります")
                continue
            sid = src.get("id")
            if not isinstance(sid, str) or not SOURCE_ID_RE.match(sid):
                errors.append(f"{prefix}: id は ^RS-\\d+$ 形式が必要（実際: {sid!r}）")
            elif sid in source_map:
                errors.append(f"{prefix}: 出典 id '{sid}' が重複しています")
            else:
                source_map[sid] = src
                prefix = f"sources[{sid}]"

            for req_field in ("title", "author_or_editor", "locator"):
                if not _is_nonempty_str(src.get(req_field)):
                    errors.append(f"{prefix}: {req_field} は非空文字列が必要")

            for opt_field in ("publication", "url"):
                if opt_field in src and src[opt_field] is not None and not isinstance(src[opt_field], str):
                    errors.append(f"{prefix}: {opt_field} は文字列または null が必要")

            checked_on = src.get("checked_on")
            if not isinstance(checked_on, str) or not DATE_RE.match(checked_on):
                errors.append(f"{prefix}: checked_on は YYYY-MM-DD 形式が必要")
            else:
                try:
                    datetime.date.fromisoformat(checked_on)
                except ValueError:
                    errors.append(f"{prefix}: checked_on が不正な日付です（{checked_on}）")

            sclass = src.get("source_class")
            if not isinstance(sclass, str) or sclass not in SOURCE_CLASSES:
                errors.append(f"{prefix}: source_class が不正です（{sclass!r}）")

            sev = src.get("evidence_type")
            if not isinstance(sev, str) or sev not in SOURCE_EVIDENCE_TYPES:
                errors.append(f"{prefix}: evidence_type が不正です（{sev!r}）")

            access = src.get("access")
            if not isinstance(access, str) or access not in ACCESS_VALUES:
                errors.append(f"{prefix}: access は 'viewed' または 'cited_only' が必要（実際: {access!r}）")

            if access == "cited_only" and sev != "unverified":
                errors.append(f"{prefix}: access='cited_only' の出典は evidence_type='unverified' が必要")
            if sclass == "secondary" and sev == "primary":
                errors.append(f"{prefix}: source_class='secondary' の出典は evidence_type='primary' 不可")

    # 2. 地域（regions[]）
    try:
        expected_regions = set(region_ids)
    except TypeError:
        errors.append("region_ids は反復可能である必要があります")
        expected_regions = set()

    regions_raw = doc.get("regions")
    records_by_id: dict[str, dict] = {}
    record_meta: dict[str, tuple[str, str, str]] = {}  # claim_id -> (region_id, granularity, metric_name)

    if not isinstance(regions_raw, list):
        errors.append("regions はリストである必要があります")
    else:
        seen_regions: set[str] = set()
        province_ids: set[str] = set()
        for reg in regions_raw:
            if isinstance(reg, dict) and _is_nonempty_str(reg.get("region_id")) and reg.get("granularity") == "province":
                province_ids.add(reg["region_id"])

        for idx, reg in enumerate(regions_raw):
            rprefix = f"regions[{idx}]"
            if not isinstance(reg, dict):
                errors.append(f"{rprefix}: dict である必要があります")
                continue
            rid = reg.get("region_id")
            if not _is_nonempty_str(rid):
                errors.append(f"{rprefix}: region_id は非空文字列が必要")
                continue
            rprefix = f"regions[{rid}]"
            if rid in seen_regions:
                errors.append(f"{rprefix}: region_id が重複しています")
            seen_regions.add(rid)

            gran = reg.get("granularity")
            if not isinstance(gran, str) or gran not in GRANULARITIES:
                errors.append(f"{rprefix}: granularity が不正です（{gran!r}）")
                continue

            if gran == "out_of_scope":
                if not _is_nonempty_str(reg.get("reason")):
                    errors.append(f"{rprefix}: out_of_scope は非空の reason が必要")
                if "metrics" in reg:
                    errors.append(f"{rprefix}: out_of_scope は metrics を持てません")
                continue

            if gran == "castle_or_fort":
                inc = reg.get("included_in")
                if not isinstance(inc, str) or inc not in province_ids:
                    errors.append(f"{rprefix}: included_in は province 地域のいずれかが必要（実際: {inc!r}）")

            metrics = reg.get("metrics")
            if not isinstance(metrics, dict):
                errors.append(f"{rprefix}: metrics は dict である必要があります")
                continue

            expected_metrics = PROVINCE_METRICS if gran == "province" else CASTLE_METRICS
            actual_metrics = set(metrics.keys())
            missing_m = expected_metrics - actual_metrics
            extra_m = actual_metrics - expected_metrics
            if missing_m:
                errors.append(f"{rprefix}: metrics に必須指標が欠落しています: {sorted(missing_m)}")
            if extra_m:
                errors.append(f"{rprefix}: metrics に許可されない指標があります: {sorted(extra_m)}")

            for mname, recs in metrics.items():
                if mname not in expected_metrics:
                    continue
                if not isinstance(recs, list):
                    errors.append(f"{rprefix}.metrics.{mname}: リストである必要があります")
                    continue

                if gran == "castle_or_fort" and len(recs) < 1:
                    errors.append(f"{rprefix}.metrics.{mname}: castle_or_fort は 1 件以上のレコードが必要")

                has_base_year_record = False
                for ridx, rec in enumerate(recs):
                    rec_label = f"{rprefix}.metrics.{mname}[{ridx}]"
                    if not isinstance(rec, dict):
                        errors.append(f"{rec_label}: レコードは dict である必要があります")
                        continue

                    cid = rec.get("claim_id")
                    if isinstance(cid, str) and cid:
                        rec_label = f"{cid} ({rid}.{mname})"

                    # 必須キー欠落チェック
                    for k in REQUIRED_RECORD_KEYS:
                        if k not in rec:
                            errors.append(f"{rec_label}: 必須フィールド '{k}' が欠落しています")

                    # claim_id 形式・一意性・指標略号一致
                    if not isinstance(cid, str):
                        errors.append(f"{rec_label}: claim_id は文字列が必要")
                    else:
                        m_cid = CLAIM_ID_RE.match(cid)
                        if not m_cid:
                            errors.append(f"{rec_label}: claim_id の形式が不正です（{cid!r}）")
                        else:
                            if m_cid.group(1) != METRIC_ABBR[mname]:
                                errors.append(
                                    f"{rec_label}: claim_id の指標略号 '{m_cid.group(1)}' が指標 '{mname}'（期待: {METRIC_ABBR[mname]}）と不一致"
                                )
                        if cid in records_by_id:
                            errors.append(f"{rec_label}: claim_id '{cid}' が重複しています")
                        else:
                            records_by_id[cid] = rec
                            record_meta[cid] = (rid, gran, mname)

                    # sub_area チェック
                    if gran == "castle_or_fort":
                        if "sub_area" in rec:
                            errors.append(f"{rec_label}: sub_area は province のみ許可されます")
                    else:
                        if "sub_area" in rec and rec["sub_area"] is not None and not _is_nonempty_str(rec["sub_area"]):
                            errors.append(f"{rec_label}: sub_area は非空文字列または null が必要")

                    # unit
                    if "unit" in rec and rec["unit"] != METRIC_UNIT[mname]:
                        errors.append(
                            f"{rec_label}: unit は '{METRIC_UNIT[mname]}' が必要（実際: {rec['unit']!r}）"
                        )

                    # applies_to_year
                    applies_year = rec.get("applies_to_year")
                    if "applies_to_year" in rec:
                        if not _is_int(applies_year):
                            errors.append(f"{rec_label}: applies_to_year は整数が必要")
                        elif gran == "province" and applies_year == ref_year and rec.get("sub_area") is None:
                            has_base_year_record = True

                    # geography / method / limitations
                    if "geography" in rec and not _is_nonempty_str(rec["geography"]):
                        errors.append(f"{rec_label}: geography は非空文字列が必要")
                    if "method" in rec and not _is_nonempty_str(rec["method"]):
                        errors.append(f"{rec_label}: method は非空文字列が必要")
                    if "limitations" in rec and not isinstance(rec["limitations"], str):
                        errors.append(f"{rec_label}: limitations は文字列が必要")

                    # retroactive / retroactive_note（型と基本整合）
                    retro = rec.get("retroactive")
                    if "retroactive" in rec and not isinstance(retro, bool):
                        errors.append(f"{rec_label}: retroactive は bool が必要")
                    if "retroactive_note" in rec and isinstance(retro, bool):
                        if retro and not _is_nonempty_str(rec["retroactive_note"]):
                            errors.append(f"{rec_label}: retroactive=true のため retroactive_note は非空文字列が必要")
                        elif not retro and rec["retroactive_note"] is not None:
                            errors.append(f"{rec_label}: retroactive=false のため retroactive_note は null が必要")

                    # source_ids
                    sids = rec.get("source_ids")
                    if "source_ids" in rec:
                        if not isinstance(sids, list):
                            errors.append(f"{rec_label}: source_ids はリストが必要")
                        else:
                            for s in sids:
                                if not isinstance(s, str):
                                    errors.append(f"{rec_label}: source_ids の要素は文字列が必要（{s!r}）")
                                elif s not in source_map:
                                    errors.append(f"{rec_label}: 未知の出典 ID '{s}' を参照しています")

                    # derived_from 要素形状
                    df = rec.get("derived_from")
                    if "derived_from" in rec:
                        if not isinstance(df, list):
                            errors.append(f"{rec_label}: derived_from はリストが必要")
                        else:
                            for didx, dep in enumerate(df):
                                dlabel = f"{rec_label}.derived_from[{didx}]"
                                if not isinstance(dep, dict):
                                    errors.append(f"{dlabel}: dict である必要があります")
                                    continue
                                if not _is_nonempty_str(dep.get("claim_id")):
                                    errors.append(f"{dlabel}: claim_id は非空文字列が必要")
                                if "factor_range" not in dep:
                                    errors.append(f"{dlabel}: factor_range キーが必要（係数なしは null）")
                                elif dep["factor_range"] is not None:
                                    _validate_range_obj(dep["factor_range"], False, f"{dlabel}.factor_range", errors)
                                if "note" not in dep or not isinstance(dep["note"], str):
                                    errors.append(f"{dlabel}: note は文字列が必要")
                                elif dep.get("factor_range") is not None and not _is_nonempty_str(dep["note"]):
                                    errors.append(f"{dlabel}: factor_range がある場合は note（単位と根拠）が非空である必要があります")

                    # status 別の許容表（4-4）と searched（4-3 / 検査7）
                    status = rec.get("status")
                    if "status" in rec and (not isinstance(status, str) or status not in STATUS_VALUES):
                        errors.append(f"{rec_label}: status が不正です（{status!r}）")
                        continue

                    if gran == "castle_or_fort" and status != "unknown":
                        errors.append(f"{rec_label}: castle_or_fort のレコードは status='unknown' のみ許可")

                    ev_type = rec.get("evidence_type")
                    conf = rec.get("confidence")
                    rng = rec.get("range")
                    dy = rec.get("data_year")
                    mc = rec.get("method_category")

                    if "evidence_type" in rec and (not isinstance(ev_type, str) or ev_type not in RECORD_EVIDENCE_TYPES):
                        errors.append(f"{rec_label}: evidence_type が不正です（{ev_type!r}）")
                    if "confidence" in rec and conf is not None and (not isinstance(conf, str) or conf not in CONFIDENCE_VALUES):
                        errors.append(f"{rec_label}: confidence が不正です（{conf!r}）")
                    if ev_type == "unverified" and conf == "confirmed":
                        errors.append(f"{rec_label}: evidence_type='unverified' に confidence='confirmed' は不可")

                    # method_category の指標適合
                    if mc is not None:
                        if not isinstance(mc, str) or mc not in METHOD_CATEGORY_METRICS:
                            errors.append(f"{rec_label}: method_category が不正です（{mc!r}）")
                        elif mname not in METHOD_CATEGORY_METRICS[mc]:
                            errors.append(
                                f"{rec_label}: method_category='{mc}' は指標 '{mname}' では使用できません"
                            )

                    if status == "unknown":
                        if "searched" not in rec:
                            errors.append(f"{rec_label}: status='unknown' には searched が必要")
                        else:
                            searched = rec["searched"]
                            if not isinstance(searched, list) or not all(_is_nonempty_str(x) for x in searched):
                                errors.append(f"{rec_label}: searched は非空文字列のリストが必要")
                            elif gran == "province" and mname != "field_troops" and len(searched) == 0:
                                errors.append(f"{rec_label}: province の unknown（field_troops 以外）は searched を 1 件以上記載する必要があります")
                    else:
                        if "searched" in rec:
                            errors.append(f"{rec_label}: searched は status='unknown' だけが持てます")

                    if status == "attested":
                        if "evidence_type" in rec and (not isinstance(ev_type, str) or ev_type not in SOURCE_EVIDENCE_TYPES):
                            errors.append(f"{rec_label}: attested に evidence_type='{ev_type}' は不可")
                        if "confidence" in rec and (not isinstance(conf, str) or conf not in CONFIDENCE_VALUES):
                            errors.append(f"{rec_label}: attested は confidence が必須（confirmed/probable/tradition）")
                        if "range" in rec:
                            _validate_range_obj(rng, False, f"{rec_label}.range", errors)
                        if isinstance(sids, list) and len(sids) < 1:
                            errors.append(f"{rec_label}: attested は source_ids が 1 件以上必要")
                        if "data_year" in rec:
                            if not _is_int(dy):
                                errors.append(f"{rec_label}: attested の data_year は整数が必要")
                            elif _is_int(applies_year) and dy != applies_year:
                                errors.append(f"{rec_label}: attested の data_year ({dy}) は applies_to_year ({applies_year}) と一致する必要あり")
                        if isinstance(df, list) and len(df) != 0:
                            errors.append(f"{rec_label}: attested の derived_from は空である必要があります")
                        if "method_category" in rec and mc != "source_value":
                            errors.append(f"{rec_label}: attested の method_category は 'source_value' のみ許可")
                        if "retroactive" in rec and retro is not False:
                            errors.append(f"{rec_label}: attested の retroactive は false である必要があります")

                    elif status == "estimated":
                        if "evidence_type" in rec and (not isinstance(ev_type, str) or ev_type not in SOURCE_EVIDENCE_TYPES):
                            errors.append(f"{rec_label}: estimated に evidence_type='{ev_type}' は不可")
                        if "confidence" in rec and (not isinstance(conf, str) or conf not in {"probable", "tradition"}):
                            errors.append(f"{rec_label}: estimated の confidence は probable または tradition のみ許可（confirmed/null 不可）")
                        if "range" in rec:
                            _validate_range_obj(rng, True, f"{rec_label}.range", errors)
                        if isinstance(sids, list) and len(sids) < 1:
                            errors.append(f"{rec_label}: estimated は source_ids が 1 件以上必要")
                        if "data_year" in rec and not _is_int(dy):
                            errors.append(f"{rec_label}: estimated の data_year は整数が必要")
                        if "method_category" in rec and (mc is None or (isinstance(mc, str) and mc in {"source_value", "model_assumption"})):
                            errors.append(f"{rec_label}: estimated に method_category={mc!r} は不可")

                    elif status == "provisional":
                        if "evidence_type" in rec and ev_type != "model":
                            errors.append(f"{rec_label}: provisional の evidence_type は 'model' のみ許可")
                        if "confidence" in rec and conf is not None:
                            errors.append(f"{rec_label}: provisional の confidence は null である必要があります")
                        if "range" in rec:
                            _validate_range_obj(rng, True, f"{rec_label}.range", errors)
                        if "data_year" in rec and dy is not None and not _is_int(dy):
                            errors.append(f"{rec_label}: provisional の data_year は整数または null が必要")
                        if "method_category" in rec and (mc is None or (isinstance(mc, str) and mc in {"source_value", "published_estimate"})):
                            errors.append(f"{rec_label}: provisional に method_category={mc!r} は不可")

                    elif status == "unknown":
                        if "evidence_type" in rec and ev_type != "unverified":
                            errors.append(f"{rec_label}: unknown の evidence_type は 'unverified' のみ許可")
                        if "confidence" in rec and conf is not None:
                            errors.append(f"{rec_label}: unknown の confidence は null である必要があります")
                        if "range" in rec and rng is not None:
                            errors.append(f"{rec_label}: unknown の range は null である必要があります")
                        if isinstance(sids, list) and len(sids) != 0:
                            errors.append(f"{rec_label}: unknown の source_ids は空である必要があります")
                        if "data_year" in rec and dy is not None:
                            errors.append(f"{rec_label}: unknown の data_year は null である必要があります")
                        if isinstance(df, list) and len(df) != 0:
                            errors.append(f"{rec_label}: unknown の derived_from は空である必要があります")
                        if "method_category" in rec and mc is not None:
                            errors.append(f"{rec_label}: unknown の method_category は null である必要があります")
                        if "retroactive" in rec and retro is not False:
                            errors.append(f"{rec_label}: unknown の retroactive は false である必要があります")

                    # 年代差がある場合の limitations 非空（検査9）
                    if _is_int(dy) and _is_int(applies_year) and dy != applies_year:
                        if not _is_nonempty_str(rec.get("limitations")):
                            errors.append(f"{rec_label}: data_year ({dy}) != applies_to_year ({applies_year}) のため limitations が非空である必要があります")

                if gran == "province" and not has_base_year_record:
                    errors.append(
                        f"{rprefix}.metrics.{mname}: province には applies_to_year={ref_year} かつ sub_area=null のレコードが 1 件以上必要"
                    )

        missing_regions = expected_regions - seen_regions
        extra_regions = seen_regions - expected_regions
        if missing_regions:
            errors.append(f"regions に欠落している地域があります: {sorted(missing_regions)}")
        if extra_regions:
            errors.append(f"regions に initial_state.json にない余分な地域があります: {sorted(extra_regions)}")

    # 8. 派生グラフ参照チェック・循環検出
    parents_map: dict[str, list[str]] = {}
    for cid, rec in records_by_id.items():
        deps = rec.get("derived_from")
        plist: list[str] = []
        if isinstance(deps, list):
            for dep in deps:
                if not isinstance(dep, dict):
                    continue
                target = dep.get("claim_id")
                if not _is_nonempty_str(target):
                    continue
                if target not in records_by_id:
                    errors.append(f"{cid}: derived_from が存在しない claim_id '{target}' を参照しています")
                else:
                    if records_by_id[target].get("status") == "unknown":
                        errors.append(f"{cid}: derived_from は status='unknown' のレコード '{target}' を参照できません")
                    plist.append(target)
        parents_map[cid] = plist

    # 3色 DFS で循環を検出
    color: dict[str, int] = {cid: 0 for cid in records_by_id}
    in_cycle: set[str] = set()

    def _dfs_cycle(node: str, stack: list[str]):
        color[node] = 1
        stack.append(node)
        for nxt in parents_map.get(node, []):
            if color[nxt] == 1:
                idx = stack.index(nxt)
                cycle_nodes = stack[idx:]
                in_cycle.update(cycle_nodes)
                errors.append(f"derived_from に循環参照があります: {' -> '.join(cycle_nodes + [nxt])}")
            elif color[nxt] == 0:
                _dfs_cycle(nxt, stack)
        stack.pop()
        color[node] = 2

    for cid in records_by_id:
        if color[cid] == 0:
            _dfs_cycle(cid, [])

    # 9 & 4-4 追加制約: 推移閉包（先祖）・出典継承・確度/種別伝播・data_year・retroactive
    ancestors_cache: dict[str, set[str]] = {}

    def _get_ancestors(node: str) -> set[str]:
        if node in ancestors_cache:
            return ancestors_cache[node]
        anc: set[str] = set()
        for p in parents_map.get(node, []):
            if p not in in_cycle:
                anc.add(p)
                anc.update(_get_ancestors(p))
        ancestors_cache[node] = anc
        return anc

    for cid, rec in records_by_id.items():
        if cid in in_cycle:
            continue
        ancestors = _get_ancestors(cid)
        status = rec.get("status")
        ev_type = rec.get("evidence_type")
        sids = rec.get("source_ids") if isinstance(rec.get("source_ids"), list) else []
        valid_sids = [s for s in sids if isinstance(s, str) and s in source_map]

        # 派生元の provisional 伝播
        if any(records_by_id[a].get("status") == "provisional" for a in ancestors):
            if status != "provisional":
                errors.append(f"{cid}: provisional レコードを元にする派生レコードは status='provisional' にする必要があります")

        # 派生元の source_ids 継承
        rec_sid_set = set(s for s in sids if isinstance(s, str))
        for p in parents_map.get(cid, []):
            p_sids = records_by_id[p].get("source_ids")
            if isinstance(p_sids, list):
                missing_inherited = {s for s in p_sids if isinstance(s, str)} - rec_sid_set
                if missing_inherited:
                    errors.append(
                        f"{cid}: 派生元 '{p}' の source_ids を引き継いでいません（欠落: {sorted(missing_inherited)}）"
                    )

        # evidence_type の出典一致・unverified 伝播
        has_unverified_ancestor = any(records_by_id[a].get("evidence_type") == "unverified" for a in ancestors)
        if status == "estimated" and has_unverified_ancestor:
            if ev_type != "unverified":
                errors.append(
                    f"{cid}: 派生元に evidence_type='unverified' があるため、estimated の evidence_type も 'unverified' にする必要があります"
                )
        elif isinstance(status, str) and status in {"attested", "estimated"} and valid_sids:
            src_ev_types = {
                source_map[s].get("evidence_type")
                for s in valid_sids
                if isinstance(source_map[s].get("evidence_type"), str)
            }
            if not isinstance(ev_type, str) or ev_type not in src_ev_types:
                errors.append(
                    f"{cid}: evidence_type='{ev_type}' が source_ids の出典 evidence_type ({sorted(src_ev_types)}) と一致しません"
                )

        # data_year 下限（元の非 null data_year の最大値以上）
        anc_years = [
            records_by_id[a].get("data_year")
            for a in ancestors
            if _is_int(records_by_id[a].get("data_year"))
        ]
        dy = rec.get("data_year")
        if anc_years:
            max_anc_year = max(anc_years)
            if not _is_int(dy):
                errors.append(
                    f"{cid}: 派生元に非 null の data_year ({max_anc_year}) があるため data_year を null にできません"
                )
            elif dy < max_anc_year:
                errors.append(
                    f"{cid}: data_year ({dy}) は派生元の data_year 最大値 ({max_anc_year}) 以上である必要があります"
                )

        # retroactive の推移閉包判定
        applies_year = rec.get("applies_to_year")
        retro = rec.get("retroactive")
        if _is_int(applies_year) and isinstance(retro, bool):
            self_and_anc = {cid} | ancestors
            expected_retro = any(
                _is_int(records_by_id[a].get("data_year")) and records_by_id[a]["data_year"] > applies_year
                for a in self_and_anc
            )
            if retro is not expected_retro:
                errors.append(
                    f"{cid}: retroactive={retro} が規則による期待値 {expected_retro}（applies_to_year={applies_year}）と一致しません"
                )

    # 10. 台帳（ledger_text）との双方向一致
    if isinstance(ledger_text, str):
        ledger_claims = LEDGER_CLAIM_RE.findall(ledger_text)
        ledger_sources = LEDGER_SOURCE_RE.findall(ledger_text)

        seen_lc: set[str] = set()
        for lc in ledger_claims:
            if lc in seen_lc:
                errors.append(f"台帳に claim_id '{lc}' の重複行があります")
            seen_lc.add(lc)

        seen_ls: set[str] = set()
        for ls in ledger_sources:
            if ls in seen_ls:
                errors.append(f"台帳に出典 id '{ls}' の重複行があります")
            seen_ls.add(ls)

        json_claims = set(records_by_id.keys())
        json_sources = set(source_map.keys())

        for c in sorted(json_claims - seen_lc):
            errors.append(f"JSON の claim_id '{c}' が台帳の主張表に見つかりません")
        for c in sorted(seen_lc - json_claims):
            errors.append(f"台帳の claim_id '{c}' が JSON に見つかりません")
        for s in sorted(json_sources - seen_ls):
            errors.append(f"JSON の出典 id '{s}' が台帳の出典表に見つかりません")
        for s in sorted(seen_ls - json_sources):
            errors.append(f"台帳の出典 id '{s}' が JSON に見つかりません")

    return errors


def check(state, cond):
    t = cond["type"]
    if t == "alive":
        return state["persons"][cond["person"]]["alive"] is True
    if t == "dead":
        return state["persons"][cond["person"]]["alive"] is False
    if t == "controls":
        return state["regions"][cond["region"]]["controller"] == cond["faction"]
    if t == "faction_exists":
        return state["factions"][cond["faction"]]["exists"] is True
    if t == "flag":
        return state["flags"].get(cond["flag"], False) == cond["value"]
    if t == "stat":
        return state["persons"][cond["person"]].get("stats", {}).get(cond["stat"], 0) >= cond["gte"]
    if t == "relation":
        return any(
            set(r["between"]) == set(cond["between"]) and r["kind"] == cond["kind"]
            for r in state["relations"]
        )
    raise ValueError(f"unknown precondition type: {t}")


def apply(state, eff):
    t = eff["type"]
    if t == "death":
        state["persons"][eff["person"]]["alive"] = False
    elif t == "succession":
        state["factions"][eff["faction"]]["head"] = eff["new_head"]
        state["persons"][eff["new_head"]]["role"] = "head"
    elif t == "control":
        state["regions"][eff["region"]]["controller"] = eff["faction"]
    elif t == "flag":
        state["flags"][eff["flag"]] = eff["value"]
    elif t == "morale":
        pass  # 士気は本検証の対象外（状態に持たない）
    elif t == "relation_remove":
        state["relations"] = [
            r for r in state["relations"]
            if not (set(r["between"]) == set(eff["between"]) and r["kind"] == eff["kind"])
        ]
    elif t == "relation_add":
        state["relations"].append({"between": eff["between"], "kind": eff["kind"]})
    else:
        raise ValueError(f"unknown effect type: {t}")


def main():
    state = json.loads((HERE / "initial_state.json").read_text(encoding="utf-8"))
    region_ids = list(state["regions"].keys())
    events = json.loads((HERE / "events.json").read_text(encoding="utf-8"))["events"]
    events.sort(key=lambda e: e["order"])
    failed = 0
    for ev in events:
        state = copy.deepcopy(state)
        hard = [c for c in ev["preconditions"] if c.get("hard", True)]
        factors = [c for c in ev["preconditions"] if not c.get("hard", True)]
        bad = [c for c in hard if not check(state, c)]
        soft_off = [c for c in factors if not check(state, c)]
        if bad:
            failed += 1
            print(f"NG {ev['id']} ({ev['title']}): 硬い前提が不成立 {bad}")
        else:
            for eff in ev["effects"]:
                apply(state, eff)
            note = f" / factor不成立 {len(soft_off)}件（発火は妨げない）" if soft_off else ""
            print(f"OK {ev['id']} ({ev['title']}){note}")
    print(f"\n{len(events) - failed}/{len(events)} 件が史実順に発火可能")

    resources_path = HERE / "resources.json"
    ledger_path = HERE / "ledger.md"
    try:
        resources_doc = json.loads(resources_path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as exc:
        res_errors = [f"resources.json の読み込みに失敗しました: {exc}"]
    else:
        try:
            ledger_text = ledger_path.read_text(encoding="utf-8")
        except OSError as exc:
            res_errors = [f"ledger.md の読み込みに失敗しました: {exc}"]
        else:
            res_errors = validate_resources(resources_doc, region_ids, ledger_text)

    if res_errors:
        for err in res_errors:
            print(f"NG resources: {err}")
        print(f"資源検証: {len(res_errors)} 件のエラー")
    else:
        print("資源検証: OK（エラー 0 件）")

    sys.exit(1 if (failed or res_errors) else 0)


if __name__ == "__main__":
    main()
