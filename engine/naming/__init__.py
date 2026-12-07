"""命名層（E2a）。未命名インシデント列を歴史パターンと照合する読み取り専用の観測層。

生成器（engine/incident）には依存せず、生成器からも import されない。
"""
from .loader import PatternValidationError, build_registry, load_registry
from .matcher import Namer
from .metrics import evaluate_classification
from .schema import NamingReport, PatternRegistry

__all__ = [
    "Namer", "NamingReport", "PatternRegistry", "PatternValidationError",
    "build_registry", "evaluate_classification", "load_registry",
]
