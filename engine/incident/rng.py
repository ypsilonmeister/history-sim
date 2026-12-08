"""用途別の決定的乱数（§11-5）。(purpose, scope_id) ごとに独立の通し番号を持つ。"""
import hashlib

RULE_VERSION = "e4-0.1"
RNG_SALT = "e1-0.1"


class PurposeRNG:
    def __init__(self, world_seed, counters=None):
        self.world_seed = world_seed
        self.counters = dict(counters or {})

    def roll(self, purpose, scope_id):
        """0..999 の整数と、追跡用の記録を返す。"""
        key = f"{purpose}:{scope_id}"
        seq = self.counters.get(key, 0)
        self.counters[key] = seq + 1
        text = f"{RNG_SALT}:{self.world_seed}:{purpose}:{scope_id}:{seq}"
        value = int.from_bytes(hashlib.sha256(text.encode("utf-8")).digest()[:8], "big") % 1000
        return value, {"purpose": purpose, "scope_id": scope_id, "seq": seq, "value": value}
