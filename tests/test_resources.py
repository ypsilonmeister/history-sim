"""資源データ検証（validate_resources）の単体テスト（Issue #17）。"""
import copy
import json
import unittest
from pathlib import Path

from data.pilot.validate import validate_resources

PILOT_DIR = Path(__file__).resolve().parent.parent / "data" / "pilot"


def make_valid_fixture():
    """3形状の地域、4種の status、3段派生、null data_year を含む正例を返す。"""
    doc = {
        "schema_version": 1,
        "calendar": "wareki_month",
        "usage": "initial_and_sensitivity_only",
        "reference_date": {"year": 1560, "month": 5},
        "sources": [
            {
                "id": "RS-1",
                "title": "架空検地目録集",
                "author_or_editor": "テスト編纂局",
                "publication": "テスト刊行 1900",
                "url": None,
                "locator": "巻1 10頁 表1",
                "source_class": "secondary",
                "evidence_type": "compiled",
                "checked_on": "2026-12-08",
                "access": "viewed",
            },
            {
                "id": "RS-2",
                "title": "架空長期人口推計",
                "author_or_editor": "テスト人口研究所",
                "publication": "テスト出版 1974",
                "url": None,
                "locator": "第2表 25頁",
                "source_class": "secondary",
                "evidence_type": "compiled",
                "checked_on": "2026-12-08",
                "access": "viewed",
            },
            {
                "id": "RS-3",
                "title": "架空孫引き史料",
                "author_or_editor": "不詳",
                "publication": "",
                "url": None,
                "locator": "別表3",
                "source_class": "primary",
                "evidence_type": "unverified",
                "checked_on": "2026-12-08",
                "access": "cited_only",
            },
        ],
        "regions": [
            {
                "region_id": "owari",
                "granularity": "province",
                "metrics": {
                    "population": [
                        {
                            "claim_id": "R-OW-POP-1",
                            "status": "estimated",
                            "range": {"low": 300000, "high": 450000},
                            "unit": "persons",
                            "data_year": 1600,
                            "applies_to_year": 1560,
                            "geography": "尾張国一円",
                            "sub_area": None,
                            "method_category": "published_estimate",
                            "method": "1600年推計を1560年へ幅付きで当てはめ",
                            "derived_from": [],
                            "source_ids": ["RS-2"],
                            "evidence_type": "compiled",
                            "confidence": "probable",
                            "retroactive": True,
                            "retroactive_note": "1600年推計の40年遡及適用。戦乱・開発差がある",
                            "limitations": "1600年推計を1560年へ当てたため幅を広く取る",
                        },
                        {
                            "claim_id": "R-OW-POP-2",
                            "status": "estimated",
                            "range": {"low": 50000, "high": 80000},
                            "unit": "persons",
                            "data_year": 1550,
                            "applies_to_year": 1560,
                            "geography": "尾張国一部",
                            "sub_area": "知多郡",
                            "method_category": "published_estimate",
                            "method": "1550年推計を1560年へ適用（前年→後年の例）",
                            "derived_from": [],
                            "source_ids": ["RS-2"],
                            "evidence_type": "compiled",
                            "confidence": "tradition",
                            "retroactive": False,
                            "retroactive_note": None,
                            "limitations": "1550年から1560年への10年間の人口増減を未補正",
                        },
                    ],
                    "kokudaka": [
                        {
                            "claim_id": "R-OW-KOKU-1",
                            "status": "attested",
                            "range": {"low": 571737, "high": 571737},
                            "unit": "koku",
                            "data_year": 1598,
                            "applies_to_year": 1598,
                            "geography": "尾張国一円",
                            "sub_area": None,
                            "method_category": "source_value",
                            "method": "史料記載の慶長3年国高をそのまま転記",
                            "derived_from": [],
                            "source_ids": ["RS-1"],
                            "evidence_type": "compiled",
                            "confidence": "probable",
                            "retroactive": False,
                            "retroactive_note": None,
                            "limitations": "慶長3年の表高であり実収ではない",
                        },
                        {
                            "claim_id": "R-OW-KOKU-2",
                            "status": "estimated",
                            "range": {"low": 400000, "high": 570000},
                            "unit": "koku",
                            "data_year": 1598,
                            "applies_to_year": 1560,
                            "geography": "尾張国一円",
                            "sub_area": None,
                            "method_category": "later_value_backapplication",
                            "method": "慶長3年国高を基準に1560年の幅を推定",
                            "derived_from": [
                                {
                                    "claim_id": "R-OW-KOKU-1",
                                    "factor_range": {"low": 0.7, "high": 1.0},
                                    "note": "比（無次元）。新田開発・検地基準差を考慮",
                                }
                            ],
                            "source_ids": ["RS-1"],
                            "evidence_type": "compiled",
                            "confidence": "probable",
                            "retroactive": True,
                            "retroactive_note": "1598年太閤検地高を1560年へ遡及適用。検地基準・開発差あり",
                            "limitations": "1560年の同時代検地は存在しない",
                        },
                    ],
                    "mobilization_base": [
                        {
                            "claim_id": "R-OW-MOBB-1",
                            "status": "provisional",
                            "range": {"low": 2.0, "high": 5.0},
                            "unit": "persons_per_100koku",
                            "data_year": None,
                            "applies_to_year": 1560,
                            "geography": "尾張国一円",
                            "sub_area": None,
                            "method_category": "model_assumption",
                            "method": "モデル仮定として100石あたり2〜5人の幅を置く",
                            "derived_from": [],
                            "source_ids": [],
                            "evidence_type": "model",
                            "confidence": None,
                            "retroactive": False,
                            "retroactive_note": None,
                            "limitations": "史料裏付けのない仮定幅",
                        }
                    ],
                    "mobilizable_troops": [
                        {
                            "claim_id": "R-OW-MOBT-1",
                            "status": "provisional",
                            "range": {"low": 8000, "high": 28000},
                            "unit": "persons",
                            "data_year": 1598,
                            "applies_to_year": 1560,
                            "geography": "尾張国一円",
                            "sub_area": None,
                            "method_category": "kokudaka_levy",
                            "method": "R-OW-KOKU-2 と R-OW-MOBB-1 の積から算出",
                            "derived_from": [
                                {"claim_id": "R-OW-KOKU-2", "factor_range": None, "note": ""},
                                {"claim_id": "R-OW-MOBB-1", "factor_range": None, "note": ""},
                            ],
                            "source_ids": ["RS-1"],
                            "evidence_type": "model",
                            "confidence": None,
                            "retroactive": True,
                            "retroactive_note": "元データ R-OW-KOKU-1（1598年）の遡及適用を引き継ぐ",
                            "limitations": "石高の遡及適用と軍役仮定の二重の不確実性がある",
                        }
                    ],
                    "field_troops": [
                        {
                            "claim_id": "R-OW-FLD-1",
                            "status": "unknown",
                            "range": None,
                            "unit": "persons",
                            "data_year": None,
                            "applies_to_year": 1560,
                            "geography": "尾張国一円",
                            "sub_area": None,
                            "method_category": None,
                            "method": "実働兵力は作戦別の値であり地域初期値ではない",
                            "derived_from": [],
                            "source_ids": [],
                            "evidence_type": "unverified",
                            "confidence": None,
                            "retroactive": False,
                            "retroactive_note": None,
                            "limitations": "作戦ごとに変動するため地域資源として固定しない",
                            "searched": [],
                        }
                    ],
                },
            },
            {
                "region_id": "mino",
                "granularity": "province",
                "metrics": {
                    "population": [
                        {
                            "claim_id": "R-MN-POP-1",
                            "status": "unknown",
                            "range": None,
                            "unit": "persons",
                            "data_year": None,
                            "applies_to_year": 1560,
                            "geography": "美濃国一円",
                            "sub_area": None,
                            "method_category": None,
                            "method": "該当資料未確認のため不明",
                            "derived_from": [],
                            "source_ids": [],
                            "evidence_type": "unverified",
                            "confidence": None,
                            "retroactive": False,
                            "retroactive_note": None,
                            "limitations": "未閲覧",
                            "searched": ["テスト文献A"],
                        }
                    ],
                    "kokudaka": [
                        {
                            "claim_id": "R-MN-KOKU-1",
                            "status": "attested",
                            "range": {"low": 540000, "high": 540000},
                            "unit": "koku",
                            "data_year": 1598,
                            "applies_to_year": 1598,
                            "geography": "美濃国一円",
                            "sub_area": None,
                            "method_category": "source_value",
                            "method": "孫引き資料の値を記録",
                            "derived_from": [],
                            "source_ids": ["RS-3"],
                            "evidence_type": "unverified",
                            "confidence": "probable",
                            "retroactive": False,
                            "retroactive_note": None,
                            "limitations": "孫引き経由",
                        },
                        {
                            "claim_id": "R-MN-KOKU-2",
                            "status": "estimated",
                            "range": {"low": 380000, "high": 540000},
                            "unit": "koku",
                            "data_year": 1598,
                            "applies_to_year": 1560,
                            "geography": "美濃国一円",
                            "sub_area": None,
                            "method_category": "later_value_backapplication",
                            "method": "R-MN-KOKU-1 を1560年へ遡及推定",
                            "derived_from": [
                                {"claim_id": "R-MN-KOKU-1", "factor_range": None, "note": ""}
                            ],
                            "source_ids": ["RS-3", "RS-1"],
                            "evidence_type": "unverified",
                            "confidence": "tradition",
                            "retroactive": True,
                            "retroactive_note": "1598年値の遡及適用",
                            "limitations": "孫引き元からの遡及適用",
                        },
                    ],
                    "mobilization_base": [
                        {
                            "claim_id": "R-MN-MOBB-1",
                            "status": "unknown",
                            "range": None,
                            "unit": "persons_per_100koku",
                            "data_year": None,
                            "applies_to_year": 1560,
                            "geography": "美濃国一円",
                            "sub_area": None,
                            "method_category": None,
                            "method": "斎藤氏の軍役基準未確認",
                            "derived_from": [],
                            "source_ids": [],
                            "evidence_type": "unverified",
                            "confidence": None,
                            "retroactive": False,
                            "retroactive_note": None,
                            "limitations": "未閲覧",
                            "searched": ["テスト軍役文献"],
                        }
                    ],
                    "mobilizable_troops": [
                        {
                            "claim_id": "R-MN-MOBT-1",
                            "status": "unknown",
                            "range": None,
                            "unit": "persons",
                            "data_year": None,
                            "applies_to_year": 1560,
                            "geography": "美濃国一円",
                            "sub_area": None,
                            "method_category": None,
                            "method": "軍役係数未確認のため算出不可",
                            "derived_from": [],
                            "source_ids": [],
                            "evidence_type": "unverified",
                            "confidence": None,
                            "retroactive": False,
                            "retroactive_note": None,
                            "limitations": "未閲覧",
                            "searched": ["テスト軍役文献"],
                        }
                    ],
                    "field_troops": [
                        {
                            "claim_id": "R-MN-FLD-1",
                            "status": "unknown",
                            "range": None,
                            "unit": "persons",
                            "data_year": None,
                            "applies_to_year": 1560,
                            "geography": "美濃国一円",
                            "sub_area": None,
                            "method_category": None,
                            "method": "作戦別兵力のため地域初期値は不明",
                            "derived_from": [],
                            "source_ids": [],
                            "evidence_type": "unverified",
                            "confidence": None,
                            "retroactive": False,
                            "retroactive_note": None,
                            "limitations": "作戦単位",
                            "searched": [],
                        }
                    ],
                },
            },
            {
                "region_id": "marune",
                "granularity": "castle_or_fort",
                "included_in": "owari",
                "metrics": {
                    "population": [
                        {
                            "claim_id": "R-MR-POP-1",
                            "status": "unknown",
                            "range": None,
                            "unit": "persons",
                            "data_year": None,
                            "applies_to_year": 1560,
                            "geography": "丸根砦（尾張国内）",
                            "method_category": None,
                            "method": "地点単位の推定根拠なし。owari に包含",
                            "derived_from": [],
                            "source_ids": [],
                            "evidence_type": "unverified",
                            "confidence": None,
                            "retroactive": False,
                            "retroactive_note": None,
                            "limitations": "城砦粒度",
                            "searched": [],
                        }
                    ],
                    "kokudaka": [
                        {
                            "claim_id": "R-MR-KOKU-1",
                            "status": "unknown",
                            "range": None,
                            "unit": "koku",
                            "data_year": None,
                            "applies_to_year": 1560,
                            "geography": "丸根砦（尾張国内）",
                            "method_category": None,
                            "method": "地点単位の推定根拠なし。owari に包含",
                            "derived_from": [],
                            "source_ids": [],
                            "evidence_type": "unverified",
                            "confidence": None,
                            "retroactive": False,
                            "retroactive_note": None,
                            "limitations": "城砦粒度",
                            "searched": [],
                        }
                    ],
                },
            },
            {
                "region_id": "suruga",
                "granularity": "out_of_scope",
                "reason": "Issue #17 の対象外（縦切り資源対象は尾張・美濃・三河のみ）",
            },
        ],
    }
    region_ids = ["owari", "mino", "marune", "suruga"]
    ledger_text = "\n".join([
        "## 資源（テスト台帳）",
        "",
        "| ID | 書名 |",
        "|---|---|",
        "| RS-1 | 架空検地目録集 |",
        "| RS-2 | 架空長期人口推計 |",
        "| RS-3 | 架空孫引き史料 |",
        "",
        "| claim_id | 内容 |",
        "|---|---|",
        "| R-OW-POP-1 | 尾張人口 |",
        "| R-OW-POP-2 | 知多郡人口 |",
        "| R-OW-KOKU-1 | 尾張慶長3年石高 |",
        "| R-OW-KOKU-2 | 尾張1560年石高推定 |",
        "| R-OW-MOBB-1 | 尾張軍役係数仮定 |",
        "| R-OW-MOBT-1 | 尾張動員可能兵力 |",
        "| R-OW-FLD-1 | 尾張実働兵力不明 |",
        "| R-MN-POP-1 | 美濃人口不明 |",
        "| R-MN-KOKU-1 | 美濃慶長3年石高 |",
        "| R-MN-KOKU-2 | 美濃1560年石高推定 |",
        "| R-MN-MOBB-1 | 美濃軍役係数不明 |",
        "| R-MN-MOBT-1 | 美濃動員可能兵力不明 |",
        "| R-MN-FLD-1 | 美濃実働兵力不明 |",
        "| R-MR-POP-1 | 丸根砦人口不明 |",
        "| R-MR-KOKU-1 | 丸根砦石高不明 |",
    ])
    return doc, region_ids, ledger_text


def find_record(doc, claim_id):
    for reg in doc["regions"]:
        for records in reg.get("metrics", {}).values():
            for rec in records:
                if rec.get("claim_id") == claim_id:
                    return rec
    raise KeyError(claim_id)


class TestValidateResourcesPositive(unittest.TestCase):
    def test_valid_synthetic_document_has_no_errors(self):
        doc, region_ids, ledger = make_valid_fixture()
        errors = validate_resources(doc, region_ids, ledger)
        self.assertEqual(errors, [])

    def test_ledger_text_is_required_argument(self):
        doc, region_ids, _ = make_valid_fixture()
        with self.assertRaises(TypeError):
            validate_resources(doc, region_ids)  # type: ignore[call-arg]


class TestValidateResourcesNegative(unittest.TestCase):
    def test_missing_source_ids_and_confidence(self):
        doc, region_ids, ledger = make_valid_fixture()
        rec = find_record(doc, "R-OW-KOKU-1")
        del rec["source_ids"]
        del rec["confidence"]
        errors = validate_resources(doc, region_ids, ledger)
        self.assertTrue(any("source_ids" in e for e in errors), errors)
        self.assertTrue(any("confidence" in e for e in errors), errors)

    def test_empty_source_ids_on_estimated(self):
        doc, region_ids, ledger = make_valid_fixture()
        rec = find_record(doc, "R-OW-POP-1")
        rec["source_ids"] = []
        errors = validate_resources(doc, region_ids, ledger)
        self.assertTrue(errors)

    def test_unknown_source_id(self):
        doc, region_ids, ledger = make_valid_fixture()
        rec = find_record(doc, "R-OW-POP-1")
        rec["source_ids"] = ["RS-999"]
        errors = validate_resources(doc, region_ids, ledger)
        self.assertTrue(any("RS-999" in e for e in errors), errors)

    def test_missing_and_extra_region(self):
        doc, region_ids, ledger = make_valid_fixture()
        doc["regions"] = [r for r in doc["regions"] if r["region_id"] != "suruga"]
        errors = validate_resources(doc, region_ids, ledger)
        self.assertTrue(any("suruga" in e for e in errors), errors)

        doc2, region_ids2, ledger2 = make_valid_fixture()
        doc2["regions"].append({
            "region_id": "totomi",
            "granularity": "out_of_scope",
            "reason": "余分な地域",
        })
        errors2 = validate_resources(doc2, region_ids2, ledger2)
        self.assertTrue(any("totomi" in e for e in errors2), errors2)

    def test_point_estimate_rejected_for_estimated_and_provisional(self):
        doc, region_ids, ledger = make_valid_fixture()
        find_record(doc, "R-OW-POP-1")["range"] = {"low": 350000, "high": 350000}
        errors = validate_resources(doc, region_ids, ledger)
        self.assertTrue(any("R-OW-POP-1" in e for e in errors), errors)

        doc2, region_ids2, ledger2 = make_valid_fixture()
        find_record(doc2, "R-OW-MOBB-1")["range"] = {"low": 3.0, "high": 3.0}
        errors2 = validate_resources(doc2, region_ids2, ledger2)
        self.assertTrue(any("R-OW-MOBB-1" in e for e in errors2), errors2)

    def test_retroactive_direct_and_two_hop_missing_note_or_flag(self):
        # 直接の遡及注記欠落
        doc, region_ids, ledger = make_valid_fixture()
        find_record(doc, "R-OW-KOKU-2")["retroactive_note"] = ""
        errors = validate_resources(doc, region_ids, ledger)
        self.assertTrue(any("R-OW-KOKU-2" in e and "retroactive_note" in e for e in errors), errors)

        # 直接の遡及フラグ誤り
        doc2, region_ids2, ledger2 = make_valid_fixture()
        rec2 = find_record(doc2, "R-OW-KOKU-2")
        rec2["retroactive"] = False
        rec2["retroactive_note"] = None
        errors2 = validate_resources(doc2, region_ids2, ledger2)
        self.assertTrue(any("R-OW-KOKU-2" in e and "retroactive" in e for e in errors2), errors2)

        # 2段派生（孫）の遡及フラグ・注記欠落
        doc3, region_ids3, ledger3 = make_valid_fixture()
        rec3 = find_record(doc3, "R-OW-MOBT-1")
        rec3["retroactive"] = False
        rec3["retroactive_note"] = None
        errors3 = validate_resources(doc3, region_ids3, ledger3)
        self.assertTrue(any("R-OW-MOBT-1" in e and "retroactive" in e for e in errors3), errors3)

        doc4, region_ids4, ledger4 = make_valid_fixture()
        find_record(doc4, "R-OW-MOBT-1")["retroactive_note"] = "   "
        errors4 = validate_resources(doc4, region_ids4, ledger4)
        self.assertTrue(any("R-OW-MOBT-1" in e and "retroactive_note" in e for e in errors4), errors4)

    def test_data_year_older_than_parent_or_null_when_parent_dated(self):
        doc, region_ids, ledger = make_valid_fixture()
        find_record(doc, "R-OW-MOBT-1")["data_year"] = 1560
        errors = validate_resources(doc, region_ids, ledger)
        self.assertTrue(any("R-OW-MOBT-1" in e and "data_year" in e for e in errors), errors)

        doc2, region_ids2, ledger2 = make_valid_fixture()
        find_record(doc2, "R-OW-MOBT-1")["data_year"] = None
        errors2 = validate_resources(doc2, region_ids2, ledger2)
        self.assertTrue(any("R-OW-MOBT-1" in e and "data_year" in e for e in errors2), errors2)

    def test_attribute_matrix_violations(self):
        # estimated に model
        doc, region_ids, ledger = make_valid_fixture()
        find_record(doc, "R-OW-POP-1")["evidence_type"] = "model"
        self.assertTrue(validate_resources(doc, region_ids, ledger))

        # estimated に confirmed
        doc, region_ids, ledger = make_valid_fixture()
        find_record(doc, "R-OW-POP-1")["confidence"] = "confirmed"
        self.assertTrue(validate_resources(doc, region_ids, ledger))

        # attested unverified に confirmed
        doc, region_ids, ledger = make_valid_fixture()
        find_record(doc, "R-MN-KOKU-1")["confidence"] = "confirmed"
        self.assertTrue(validate_resources(doc, region_ids, ledger))

        # provisional に確度あり
        doc, region_ids, ledger = make_valid_fixture()
        find_record(doc, "R-OW-MOBB-1")["confidence"] = "probable"
        self.assertTrue(validate_resources(doc, region_ids, ledger))

        # unknown に range あり
        doc, region_ids, ledger = make_valid_fixture()
        find_record(doc, "R-MN-POP-1")["range"] = {"low": 1, "high": 2}
        self.assertTrue(validate_resources(doc, region_ids, ledger))

        # unknown に source_ids あり
        doc, region_ids, ledger = make_valid_fixture()
        find_record(doc, "R-MN-POP-1")["source_ids"] = ["RS-1"]
        self.assertTrue(validate_resources(doc, region_ids, ledger))

        # provisional を元にした estimated
        doc, region_ids, ledger = make_valid_fixture()
        rec = find_record(doc, "R-OW-MOBT-1")
        rec["status"] = "estimated"
        rec["evidence_type"] = "compiled"
        rec["confidence"] = "probable"
        errors = validate_resources(doc, region_ids, ledger)
        self.assertTrue(any("R-OW-MOBT-1" in e and "provisional" in e for e in errors), errors)

        # unverified を元にした estimated が compiled を名乗る
        doc, region_ids, ledger = make_valid_fixture()
        find_record(doc, "R-MN-KOKU-2")["evidence_type"] = "compiled"
        errors = validate_resources(doc, region_ids, ledger)
        self.assertTrue(any("R-MN-KOKU-2" in e and "unverified" in e for e in errors), errors)

        # 派生先で元の source_ids を引き継いでいない
        doc, region_ids, ledger = make_valid_fixture()
        find_record(doc, "R-OW-MOBT-1")["source_ids"] = []
        errors = validate_resources(doc, region_ids, ledger)
        self.assertTrue(any("R-OW-MOBT-1" in e and "source_ids" in e for e in errors), errors)

        # derived_from が unknown を指す
        doc, region_ids, ledger = make_valid_fixture()
        find_record(doc, "R-OW-POP-1")["derived_from"] = [
            {"claim_id": "R-MN-POP-1", "factor_range": None, "note": ""}
        ]
        errors = validate_resources(doc, region_ids, ledger)
        self.assertTrue(any("unknown" in e for e in errors), errors)

    def test_shape_violations(self):
        # 城・砦に数値レコード
        doc, region_ids, ledger = make_valid_fixture()
        rec = find_record(doc, "R-MR-POP-1")
        rec["status"] = "provisional"
        rec["range"] = {"low": 100, "high": 200}
        rec["method_category"] = "model_assumption"
        rec["evidence_type"] = "model"
        del rec["searched"]
        errors = validate_resources(doc, region_ids, ledger)
        self.assertTrue(any("marune" in e or "R-MR-POP-1" in e for e in errors), errors)

        # 城・砦に sub_area キーあり
        doc, region_ids, ledger = make_valid_fixture()
        find_record(doc, "R-MR-POP-1")["sub_area"] = None
        errors = validate_resources(doc, region_ids, ledger)
        self.assertTrue(any("sub_area" in e for e in errors), errors)

        # out_of_scope に metrics あり
        doc, region_ids, ledger = make_valid_fixture()
        for r in doc["regions"]:
            if r["region_id"] == "suruga":
                r["metrics"] = {}
        errors = validate_resources(doc, region_ids, ledger)
        self.assertTrue(any("suruga" in e and "metrics" in e for e in errors), errors)

        # province の unknown（field_troops 以外）で searched 欠落・空配列
        doc, region_ids, ledger = make_valid_fixture()
        del find_record(doc, "R-MN-POP-1")["searched"]
        errors = validate_resources(doc, region_ids, ledger)
        self.assertTrue(any("searched" in e for e in errors), errors)

        doc2, region_ids2, ledger2 = make_valid_fixture()
        find_record(doc2, "R-MN-POP-1")["searched"] = []
        errors2 = validate_resources(doc2, region_ids2, ledger2)
        self.assertTrue(any("searched" in e for e in errors2), errors2)

        # 非 unknown に searched キーあり
        doc3, region_ids3, ledger3 = make_valid_fixture()
        find_record(doc3, "R-OW-POP-1")["searched"] = []
        errors3 = validate_resources(doc3, region_ids3, ledger3)
        self.assertTrue(any("searched" in e for e in errors3), errors3)

    def test_derivation_cycle_and_missing_target(self):
        # 2ノード循環
        doc, region_ids, ledger = make_valid_fixture()
        find_record(doc, "R-OW-POP-1")["derived_from"] = [
            {"claim_id": "R-OW-POP-2", "factor_range": None, "note": ""}
        ]
        find_record(doc, "R-OW-POP-2")["derived_from"] = [
            {"claim_id": "R-OW-POP-1", "factor_range": None, "note": ""}
        ]
        errors = validate_resources(doc, region_ids, ledger)
        self.assertTrue(any("循環" in e or "cycle" in e.lower() for e in errors), errors)

        # 存在しない参照
        doc2, region_ids2, ledger2 = make_valid_fixture()
        find_record(doc2, "R-OW-POP-1")["derived_from"] = [
            {"claim_id": "R-XX-POP-99", "factor_range": None, "note": ""}
        ]
        errors2 = validate_resources(doc2, region_ids2, ledger2)
        self.assertTrue(any("R-XX-POP-99" in e for e in errors2), errors2)

    def test_source_validation_errors(self):
        # 書誌（title・author_or_editor）欠落
        doc, region_ids, ledger = make_valid_fixture()
        doc["sources"][0]["title"] = ""
        doc["sources"][0]["author_or_editor"] = ""
        errors = validate_resources(doc, region_ids, ledger)
        self.assertTrue(any("title" in e for e in errors), errors)
        self.assertTrue(any("author_or_editor" in e for e in errors), errors)

        # access 欠落
        doc, region_ids, ledger = make_valid_fixture()
        del doc["sources"][0]["access"]
        errors = validate_resources(doc, region_ids, ledger)
        self.assertTrue(any("access" in e for e in errors), errors)

        # cited_only なのに compiled
        doc, region_ids, ledger = make_valid_fixture()
        doc["sources"][0]["access"] = "cited_only"
        errors = validate_resources(doc, region_ids, ledger)
        self.assertTrue(any("cited_only" in e for e in errors), errors)

        # secondary なのに primary
        doc, region_ids, ledger = make_valid_fixture()
        doc["sources"][0]["evidence_type"] = "primary"
        errors = validate_resources(doc, region_ids, ledger)
        self.assertTrue(any("secondary" in e for e in errors), errors)

        # source id 重複
        doc, region_ids, ledger = make_valid_fixture()
        doc["sources"].append(copy.deepcopy(doc["sources"][0]))
        errors = validate_resources(doc, region_ids, ledger)
        self.assertTrue(any("RS-1" in e and ("重複" in e or "duplicate" in e.lower()) for e in errors), errors)

    def test_ledger_mismatch_and_inline_mention_ignored(self):
        # JSON の ID が台帳に無い（本文中の言及だけでは不可）
        doc, region_ids, ledger = make_valid_fixture()
        ledger_missing = ledger.replace("| R-OW-POP-1 | 尾張人口 |", "本文中で R-OW-POP-1 に言及")
        errors = validate_resources(doc, region_ids, ledger_missing)
        self.assertTrue(any("R-OW-POP-1" in e for e in errors), errors)

        # 台帳の ID が JSON に無い
        ledger_extra = ledger + "\n| R-OW-POP-99 | 余剰行 |\n| RS-99 | 余剰出典 |\n"
        errors2 = validate_resources(doc, region_ids, ledger_extra)
        self.assertTrue(any("R-OW-POP-99" in e for e in errors2), errors2)
        self.assertTrue(any("RS-99" in e for e in errors2), errors2)

        # 台帳の ID 重複
        ledger_dup = ledger + "\n| R-OW-POP-1 | 重複行 |\n"
        errors3 = validate_resources(doc, region_ids, ledger_dup)
        self.assertTrue(any("R-OW-POP-1" in e for e in errors3), errors3)

    def test_malformed_inputs_and_bool_guards_do_not_raise(self):
        # 非 dict のトップレベルでも例外で落ちない
        errors = validate_resources("not-a-dict", ["owari"], "")
        self.assertTrue(errors)

        # bool は数値・整数と認めない
        doc, region_ids, ledger = make_valid_fixture()
        find_record(doc, "R-OW-KOKU-1")["range"] = {"low": False, "high": True}
        find_record(doc, "R-OW-KOKU-1")["data_year"] = True
        errors2 = validate_resources(doc, region_ids, ledger)
        self.assertTrue(len(errors2) >= 2, errors2)

        # NaN / Inf は拒否
        doc3, region_ids3, ledger3 = make_valid_fixture()
        find_record(doc3, "R-OW-POP-1")["range"] = {"low": 100, "high": float("inf")}
        errors3 = validate_resources(doc3, region_ids3, ledger3)
        self.assertTrue(errors3)

        # float に収まらない巨大整数でも OverflowError を出さない
        doc_big, region_ids_big, ledger_big = make_valid_fixture()
        find_record(doc_big, "R-OW-POP-1")["range"] = {"low": 10**400, "high": 10**401}
        find_record(doc_big, "R-OW-KOKU-2")["derived_from"][0]["factor_range"] = {
            "low": 1,
            "high": 10**400,
        }
        self.assertEqual(validate_resources(doc_big, region_ids_big, ledger_big), [])

        doc_big_neg, region_ids_bn, ledger_bn = make_valid_fixture()
        find_record(doc_big_neg, "R-OW-POP-1")["range"] = {"low": -(10**400), "high": 10**400}
        errors_bn = validate_resources(doc_big_neg, region_ids_bn, ledger_bn)
        self.assertTrue(errors_bn)

        # 列挙値フィールドに unhashable 型（list / dict）が入っても例外で落ちずエラーを返す
        for bad_val in (["bad"], {"bad": 1}):
            # レコード側の列挙値 4 フィールド
            for field in ("status", "evidence_type", "confidence", "method_category"):
                d, rids, ldg = make_valid_fixture()
                find_record(d, "R-OW-KOKU-1")[field] = copy.deepcopy(bad_val)
                errs = validate_resources(d, rids, ldg)
                self.assertTrue(any(field in e for e in errs), (field, bad_val, errs))

            # estimated / provisional の method_category に unhashable 型
            for cid in ("R-OW-KOKU-2", "R-OW-MOBB-1"):
                d, rids, ldg = make_valid_fixture()
                find_record(d, cid)["method_category"] = copy.deepcopy(bad_val)
                errs = validate_resources(d, rids, ldg)
                self.assertTrue(any("method_category" in e for e in errs), (cid, bad_val, errs))

            # 地域の granularity
            d, rids, ldg = make_valid_fixture()
            d["regions"][0]["granularity"] = copy.deepcopy(bad_val)
            errs = validate_resources(d, rids, ldg)
            self.assertTrue(any("granularity" in e for e in errs), (bad_val, errs))

            # 出典側の列挙値 3 フィールド
            for field in ("source_class", "evidence_type", "access"):
                d, rids, ldg = make_valid_fixture()
                d["sources"][0][field] = copy.deepcopy(bad_val)
                errs = validate_resources(d, rids, ldg)
                self.assertTrue(any(field in e for e in errs), (field, bad_val, errs))

    def test_additional_field_and_constraint_edges(self):
        # claim_id の指標略号と置かれた配列が不一致
        doc, region_ids, ledger = make_valid_fixture()
        find_record(doc, "R-OW-KOKU-1")["claim_id"] = "R-OW-POP-9"
        ledger_mod = ledger.replace("| R-OW-KOKU-1 |", "| R-OW-POP-9 |")
        errors = validate_resources(doc, region_ids, ledger_mod)
        self.assertTrue(any("指標略号" in e for e in errors), errors)

        # unit 不一致
        doc, region_ids, ledger = make_valid_fixture()
        find_record(doc, "R-OW-POP-1")["unit"] = "koku"
        errors = validate_resources(doc, region_ids, ledger)
        self.assertTrue(any("unit" in e for e in errors), errors)

        # method_category の指標不適合
        doc, region_ids, ledger = make_valid_fixture()
        find_record(doc, "R-OW-POP-1")["method_category"] = "levy_case"
        errors = validate_resources(doc, region_ids, ledger)
        self.assertTrue(any("method_category" in e for e in errors), errors)

        # attested の evidence_type が source_ids の出典と不一致
        doc, region_ids, ledger = make_valid_fixture()
        find_record(doc, "R-OW-KOKU-1")["evidence_type"] = "primary"
        errors = validate_resources(doc, region_ids, ledger)
        self.assertTrue(any("evidence_type" in e for e in errors), errors)

        # 年代差（前年→後年を含む）があるのに limitations 空
        doc, region_ids, ledger = make_valid_fixture()
        find_record(doc, "R-OW-POP-2")["limitations"] = ""
        errors = validate_resources(doc, region_ids, ledger)
        self.assertTrue(any("limitations" in e for e in errors), errors)

        # factor_range があるのに note が空
        doc, region_ids, ledger = make_valid_fixture()
        find_record(doc, "R-OW-KOKU-2")["derived_from"][0]["note"] = ""
        errors = validate_resources(doc, region_ids, ledger)
        self.assertTrue(any("note" in e for e in errors), errors)

        # retroactive=false なのに retroactive_note が非 null
        doc, region_ids, ledger = make_valid_fixture()
        find_record(doc, "R-OW-KOKU-1")["retroactive_note"] = "不要な注記"
        errors = validate_resources(doc, region_ids, ledger)
        self.assertTrue(any("retroactive_note" in e for e in errors), errors)

        # province に基準年かつ sub_area=null のレコードが欠落
        doc, region_ids, ledger = make_valid_fixture()
        find_record(doc, "R-OW-POP-1")["sub_area"] = "尾張北部"
        errors = validate_resources(doc, region_ids, ledger)
        self.assertTrue(any("sub_area=null" in e for e in errors), errors)


class TestPilotResourcesFile(unittest.TestCase):
    def test_pilot_resources_valid_and_missing_fields_detected(self):
        res_path = PILOT_DIR / "resources.json"
        init_path = PILOT_DIR / "initial_state.json"
        ledger_path = PILOT_DIR / "ledger.md"

        doc = json.loads(res_path.read_text(encoding="utf-8"))
        region_ids = list(json.loads(init_path.read_text(encoding="utf-8"))["regions"].keys())
        ledger_text = ledger_path.read_text(encoding="utf-8")

        self.assertEqual(validate_resources(doc, region_ids, ledger_text), [])

        # V6: source_ids と confidence を消すとエラーを検出する
        broken = copy.deepcopy(doc)
        first_province = next(r for r in broken["regions"] if r["granularity"] == "province")
        first_rec = first_province["metrics"]["kokudaka"][0]
        del first_rec["source_ids"]
        del first_rec["confidence"]
        errors = validate_resources(broken, region_ids, ledger_text)
        self.assertTrue(any("source_ids" in e for e in errors), errors)
        self.assertTrue(any("confidence" in e for e in errors), errors)


if __name__ == "__main__":
    unittest.main()
