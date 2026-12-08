"""月次ループの進行、年代記、保存と再開。

入力は現在の世界状態と介入だけで、史実パターン・未来の時系列・発生日は受け取らない（§11-6）。
"""
import copy
from dataclasses import asdict, dataclass, field

from ..core import month_index
from . import lineage, processes, repertoire
from .rng import RULE_VERSION, PurposeRNG
from .state import validate_invariants


@dataclass
class IncidentConfig:
    """すべて人工世界での因果契約の検証に使う仮値（史実の推定値ではない）。"""

    REGION_SUPPLY_SHARE_PERCENT: int = 70
    MOBILIZATION_RATE_PERMILLE: int = 100
    TROOPS_PER_SUPPLY: int = 10
    TROOPS_PER_SUPPLY_UPKEEP: int = 20
    SUPPLY_PER_100_TROOPS: int = 5
    MAX_MONTHLY_RECRUIT: int = 150
    MAX_MONTHLY_GARRISON_REINFORCE: int = 100
    EXHAUSTION_DECAY: int = 5
    OVER_CAPACITY_EXHAUSTION: int = 5
    STARVATION_ATTRITION_PERCENT: int = 25
    MAX_EXHAUSTION_FOR_INVASION: int = 70
    MIN_INVASION_TROOPS: int = 200
    COMMIT_RATIO_PERCENT: int = 75
    MIN_LAUNCH_SUPPLY: int = 20
    LAUNCH_SUPPLY_MONTHS: int = 3
    OVER_CAPACITY_SCORE_PENALTY: int = 20
    INVASION_THRESHOLD: int = 120
    NO_SUPPLY_POWER_PERCENT: int = 75
    BASE_LOSS_PERMILLE: int = 200
    MIN_LOSS_PERMILLE: int = 50
    MAX_LOSS_PERMILLE: int = 650
    DEFEAT_EXHAUSTION_GAIN: int = 20
    BATTLE_DEVASTATION: int = 10
    # 侵攻判断の当主能力の重み（百分率）、合戦の優勢比（110 = 1.1倍）
    LEADER_WEIGHT_AMBITION: int = 40
    LEADER_WEIGHT_LEADERSHIP: int = 30
    LEADER_WEIGHT_INTELLECT: int = 30
    BATTLE_DECISIVE_RATIO_PERCENT: int = 110
    # 指揮官の戦死判定（危険度の閾値・自領での軽減・退路なし補正・振幅揺らぎの分母）
    COMMANDER_DEATH_RISK: int = 650
    HOME_REFUGE_PERCENT: int = 75
    NO_ROUTE_RISK_PERCENT: int = 140
    CASUALTY_JITTER_DIVISOR: int = 500
    # これ未満の守備隊には指名の指揮官を付けない（ごく少数の全滅で当主が死なないように）
    MIN_NAMED_DEFENDER_TROOPS: int = 50
    MAX_RESIDUAL_GARRISON_FOR_OCCUPATION: int = 100
    MIN_OCCUPATION_GARRISON: int = 150
    MIN_OCCUPATION_SUPPLY: int = 10
    CONSOLIDATION_MONTHS: int = 2
    ADULT_AGE: int = 15
    GESTATION_MONTHS: int = 9
    # E4: 調略・離反・同盟・浸透
    REGENCY_DEFAULT_STAT: int = 30
    MAX_EXHAUSTION_FOR_COVERT: int = 70
    INTRIGUE_MIN_TREASURY: int = 30
    INTRIGUE_SUPPLY_COST: int = 20
    INTRIGUE_MAX_TARGET_LOYALTY: int = 65
    INTRIGUE_THRESHOLD: int = 60
    INTRIGUE_SUCCESS_MARGIN: int = 10
    INTRIGUE_EXPOSE_MARGIN: int = -15
    INTRIGUE_LOYALTY_DROP: int = 25
    INTRIGUE_EXPOSED_LOYALTY_GAIN: int = 10
    INTRIGUE_EXPOSED_EXHAUSTION_GAIN: int = 5
    INTRIGUE_GARRISON_DROP: int = 50
    INTRIGUE_INFILTRATION_BOOST: int = 20
    DEFECTION_LOYALTY_THRESHOLD: int = 35
    INDEPENDENCE_MIN_AMBITION: int = 70
    DEFECTION_SUCCESS_MARGIN: int = 20
    DEFECTION_NEW_LOYALTY: int = 70
    DEFECTION_FAILED_EXHAUSTION_GAIN: int = 5
    INDEPENDENCE_TREASURY_SHARE_PERCENT: int = 25
    INDEPENDENCE_GARRISON_KEEP_PERCENT: int = 50
    ALLIANCE_PROPOSE_THRESHOLD: int = 90
    ALLIANCE_ACCEPT_THRESHOLD: int = 80
    INFILTRATION_MIN_TREASURY: int = 60
    INFILTRATION_LAUNCH_SUPPLY: int = 25
    INFILTRATION_MONTHLY_SUPPLY: int = 15
    INFILTRATION_MIN_AGENT_INTELLECT: int = 65
    INFILTRATION_THRESHOLD: int = 120
    INFILTRATION_BASE_PROGRESS: int = 25
    INFILTRATION_EXPOSE_THRESHOLD: int = 25
    INFILTRATION_DEFECT_GARRISON_PERCENT: int = 30
    DEFAULT_GARRISON_COMMANDER: dict = field(
        default_factory=lambda: {"leadership": 30, "valor": 30, "intellect": 30})
    TERRAIN_DEFENSE: dict = field(
        default_factory=lambda: {"plain": 0, "hill": 15, "mountain": 30, "fort": 40})


def _to_index(when):
    return when if isinstance(when, int) else month_index(*when)


class IncidentEngine:
    def __init__(self, state, world_seed=0, amplitude=0, interventions=None, config=None,
                 _minor_ref_month=None):
        if not isinstance(amplitude, int) or amplitude < 0:
            raise ValueError("amplitude must be a non-negative integer")
        self.config = config or IncidentConfig()
        self.state = copy.deepcopy(state)
        self.state.setdefault("infiltrations", {})
        ref_month = (_to_index(self.state["period"]["start"])
                     if _minor_ref_month is None else _minor_ref_month)
        lineage.sync_minors(self.state, ref_month, self.config.ADULT_AGE)
        validate_invariants(self.state)
        self.world_seed = world_seed
        self.amplitude = amplitude
        self.interventions = copy.deepcopy(interventions or [])
        self.current_month = None  # 最後に処理した月
        self.decision_log = []
        self.ctx = processes.Context(
            self.state, self.config, PurposeRNG(world_seed), amplitude, chronicle=[])

    @property
    def chronicle(self):
        return self.ctx.chronicle

    @property
    def rng_counters(self):
        return self.ctx.rng.counters

    def step_month(self, idx):
        if self.current_month is not None and idx != self.current_month + 1:
            raise ValueError(f"months must be processed once, in order (got {idx} after {self.current_month})")
        ctx = self.ctx
        ctx.month_index = idx

        processes.advance_economy_and_supply(ctx)
        repertoire.advance_infiltration_upkeep(ctx)
        validate_invariants(self.state)

        scratch = PurposeRNG(self.world_seed, ctx.rng.counters)
        intents, trace = processes.evaluate_decisions(
            copy.deepcopy(self.state), self.config, scratch, self.amplitude)
        ctx.rng.counters = scratch.counters
        self.decision_log.append({"month_index": idx, "factions": trace})

        # 介入で死んだ当主・指揮官は直後の後始末で整合するため、この間は検査しない
        processes.apply_interventions(ctx, self.interventions)
        processes.resolve_deaths_and_succession(ctx)
        validate_invariants(self.state)

        processes.resolve_births_and_regencies(ctx)
        validate_invariants(self.state)

        processes.resolve_conflicts_and_launch(ctx, intents)
        validate_invariants(self.state)

        processes.resolve_campaigns_and_battles(ctx)
        validate_invariants(self.state)
        self.current_month = idx

    def run(self, start=None, end=None):
        """start/end は月番号か [year, month]。省略時は続きの月から期間末まで。"""
        period = self.state["period"]
        if start is None:
            start = period["start"] if self.current_month is None else self.current_month + 1
        end = period["end"] if end is None else end
        for idx in range(_to_index(start), _to_index(end) + 1):
            self.step_month(idx)
        return self.state

    def to_snapshot(self):
        return copy.deepcopy({
            "rule_version": RULE_VERSION,
            "world_seed": self.world_seed,
            "amplitude": self.amplitude,
            "config": asdict(self.config),
            "current_month": self.current_month,
            "state": self.state,
            "rng_counters": self.rng_counters,
            "chronicle": self.chronicle,
            "decision_log": self.decision_log,
            "interventions": self.interventions,
            "next_incident_seq": self.ctx.next_incident_seq,
        })

    @classmethod
    def from_snapshot(cls, snapshot):
        snap = copy.deepcopy(snapshot)
        if snap["rule_version"] != RULE_VERSION:
            raise ValueError(f"snapshot rule_version {snap['rule_version']} != {RULE_VERSION}")
        engine = cls(snap["state"], snap["world_seed"], snap["amplitude"],
                     snap["interventions"], IncidentConfig(**snap["config"]),
                     _minor_ref_month=snap["current_month"])
        engine.current_month = snap["current_month"]
        engine.decision_log = snap["decision_log"]
        engine.ctx.chronicle = snap["chronicle"]
        engine.ctx.next_incident_seq = snap["next_incident_seq"]
        engine.ctx.rng.counters = snap["rng_counters"]
        return engine
