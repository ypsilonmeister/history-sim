"""E1/E3/E4 インシデントエンジン（DESIGN.md v0.9 §11）。S0/S1 の engine.core とは独立。"""
from .engine import IncidentConfig, IncidentEngine
from .lineage import apply_genealogy
from .processes import InvasionIntent
from .repertoire import AllianceProposalIntent, DefectionIntent, InfiltrationIntent, IntrigueIntent
from .rng import RNG_SALT, RULE_VERSION, PurposeRNG
from .state import InvariantViolationError, canonical_state_hash, validate_invariants

__all__ = [
    "AllianceProposalIntent",
    "DefectionIntent",
    "InfiltrationIntent",
    "IntrigueIntent",
    "RNG_SALT",
    "RULE_VERSION",
    "IncidentConfig",
    "IncidentEngine",
    "InvariantViolationError",
    "InvasionIntent",
    "PurposeRNG",
    "apply_genealogy",
    "canonical_state_hash",
    "validate_invariants",
]
