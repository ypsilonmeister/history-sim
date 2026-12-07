"""E2 統合層: 発生器（engine.incident）と命名器（engine.naming）の接続・4軸ゲート・フィッティング。

発生器と命名器は互いを知らない。両者を知るのはこのパッケージだけで、tests/ には依存しない。
"""
from .fitting import fit_parameters
from .gates import evaluate_four_axes, load_naming_eval_cases
from .reference_facts import load_reference
from .runner import IntegrationResult, PatternDiagnostic, explain_pattern_matches, run_with_naming
from .transforms import anonymized_world, time_shifted_world

__all__ = [
    "IntegrationResult", "PatternDiagnostic", "anonymized_world", "evaluate_four_axes",
    "explain_pattern_matches", "fit_parameters", "load_naming_eval_cases", "load_reference",
    "run_with_naming", "time_shifted_world",
]
