"""E1 インシデントエンジン（DESIGN.md v0.9 §11）。S0/S1 の engine.core とは独立。"""
from .engine import IncidentConfig, IncidentEngine
from .processes import InvasionIntent
from .rng import RULE_VERSION, PurposeRNG
from .state import InvariantViolationError, canonical_state_hash, validate_invariants

__all__ = [
    "RULE_VERSION",
    "IncidentConfig",
    "IncidentEngine",
    "InvariantViolationError",
    "InvasionIntent",
    "PurposeRNG",
    "canonical_state_hash",
    "validate_invariants",
]
