/** 過程が共有する実行文脈と、状態の書込み。 */
import type { RecentBattle, RngTrace, Incident, State, ConfigValues, StateDiff, RetainerPressurePair, InvasionIntent } from './types.ts';
import type { RngRollHook } from './rng.ts';
import type {
  AllianceProbeEvent, CapacityProbeEvent, DecisionProbeEvent, EconomyProbeEvent, InvasionCandidate, InvasionEvaluation, MarginProbeEvent,
  ProbeEvent, ResourceProbeEvent, StrategyProbeEvent,
} from './probes.ts';
import { forgetReleasedHqs } from './independenceSeat.ts';
import { refAppraisedKokudaka } from './targetValue.ts';
import { req, deepEqual, sortedKeys } from './pycompat.ts';

/** 年月つきの診断用乱数フック（Issue #380）。既定未設定時は通常乱数をそのまま使う。 */
export type ContextRngRollHook = (
  purpose: string,
  scopeId: string,
  monthIndex: number,
  original: [number, RngTrace],
) => [number, RngTrace];

export interface Rng {
  counters: Record<string, number>;
  rollHook?: RngRollHook;
  roll(purpose: string, scopeId: string): [number, RngTrace];
}

export interface EmitArgs {
  campaignId?: string | null;
  regionId?: string | null;
  roles?: Incident['roles'];
  causalLinks?: (string | null | undefined)[];
  preStateRef?: Record<string, unknown>;
  outcome?: Record<string, unknown>;
}

export type Section = 'factions' | 'persons' | 'regions' | 'campaigns' | 'births' | 'infiltrations';

/** 過程が共有する実行文脈。状態の書込みは set() を通して差分を記録する。 */
export class Context {
  state: State;
  config: ConfigValues;
  rng: Rng;
  amplitude: number;
  chronicle: Incident[];
  // 履歴を省いた保存からの再開でも、反復交戦と友好度の窓を切らない。
  priorBattles: RecentBattle[] = [];

  *battlesSince(since: number): Generator<RecentBattle> {
    for (const battle of this.priorBattles) if (battle.month_index > since) yield battle;
    for (const e of this.chronicle) {
      if (e.kind !== 'battle' || e.month_index <= since) continue;
      const { attacker, defender } = e.roles;
      if (typeof attacker === 'string' && typeof defender === 'string') {
        yield { month_index: e.month_index, attacker, defender };
      }
    }
  }

  next_incident_seq: number;
  appraisedRef: number | null;
  month_index = null as unknown as number;
  invasionProbe?: (event: ProbeEvent, state: State) => void;
  invasionScore?: (candidate: InvasionCandidate) => number;
  /** 診断用の乱数フック（Issue #380）。既定未設定時は乱数経路に影響しない。 */
  rngRollHook?: ContextRngRollHook;
  /** 計測用の任意フック。状態・年代記・乱数には触れない（Issue #98）。 */
  resourceProbe?: (event: ResourceProbeEvent, state: State) => void;
  economyProbe?: (event: EconomyProbeEvent) => void;
  capacityProbe?: (event: CapacityProbeEvent) => void;
  stubFrontRejectionProbe?: (month: number, attacker: string, origin: string, target: string) => void;
  invasionDecisionProbe?: (candidate: InvasionEvaluation) => void;
  /**
   * 豪雪閉鎖の発火を判定時点で数える計測用フック（Issue #223）。candidate: 層A通過後に豪雪だけで外れた侵攻候補、
   * scheduled / launch: 予定・起動の却下、supply_cut: 出発地は健在なのに豪雪だけで補給線が切れた占領中の作戦。
   */
  snowClosureProbe?: (kind: 'candidate' | 'scheduled' | 'launch' | 'supply_cut', month: number, faction: string, origin: string, target: string) => void;
  decisionProbe?: (event: DecisionProbeEvent) => void;
  /** 同盟の承諾判定の内訳（§11-86）。状態・年代記・乱数には触れない。 */
  allianceProbe?: (event: AllianceProbeEvent) => void;
  marginProbe?: (event: MarginProbeEvent) => void;
  /** 勢力・月ごとの戦略判断の計測（Issue #238）。状態・年代記・乱数・判断ログには触れない。 */
  strategyProbe?: (event: StrategyProbeEvent) => void;
  campaignEnded?: (id: string, month: number) => void;
  /** Research wrapper only: reconstructed from fulfilled agreements each step, never saved as authority. */
  fulfilledMediatedAlliances?: readonly [string,string][];
  /** Optional scoped military driver; reconstructed from durable orders, never a head substitution. */
  collectiveMilitary?: { plan(ctx:Context):InvasionIntent[]; approve(ctx:Context,intent:InvasionIntent):boolean;
    consume(ctx:Context,intent:InvasionIntent,record:Incident):void; continue(ctx:Context,campaignId:string):boolean };
  pending_deaths: [string, string, Incident][] = [];

  constructor(state: State, config: ConfigValues, rng: Rng, amplitude: number, chronicle: Incident[],
    nextIncidentSeq = 1, appraisedRef?: number | null) {
    this.state = state;
    this.config = config;
    this.rng = rng;
    this.amplitude = amplitude;
    this.chronicle = chronicle;
    this.next_incident_seq = nextIncidentSeq;
    this.appraisedRef = appraisedRef !== undefined ? appraisedRef : refAppraisedKokudaka(state.regions);
  }

  emit(kind: string, args: EmitArgs = {}): Incident {
    const record: Incident = {
      incident_id: `inc-${this.month_index}-${String(this.next_incident_seq).padStart(4, '0')}`,
      kind,
      month_index: this.month_index,
      campaign_id: args.campaignId ?? null,
      region_id: args.regionId ?? null,
      roles: args.roles ?? {},
      causal_links: (args.causalLinks ?? []).filter((link): link is string => !!link),
      pre_state_ref: args.preStateRef ?? {},
      outcome: args.outcome ?? {},
      state_diffs: [],
      rng_traces: [],
    };
    this.next_incident_seq += 1;
    this.chronicle.push(record);
    return record;
  }

  /** 占領・浸透が完了した新領。吸収や独立で移った領地は含めない。 */
  takeControl(diffs: StateDiff[], rid: string, faction: string): void {
    const prev = this.state.regions[rid].controller;
    const sameSplitLine = prev !== null && (
      this.state.factions[prev]?.split_origin?.faction === faction
      || this.state.factions[faction]?.split_origin?.faction === prev
    );
    this.set(diffs, 'regions', rid, 'controller', faction);
    if (this.config.INFILTRATION_CONTROL_COOLDOWN_MONTHS > 0) {
      this.set(diffs, 'regions', rid, 'last_control_change_month', this.month_index);
    }
    if (this.config.PASSAGE_REQUEST_DESTINATION === 1 && !sameSplitLine && this.state.passage_requests?.length) {
      for (const pr of this.state.passage_requests) {
        if (pr.destination === rid && this.month_index >= pr.start_month && pr.fulfilled_month === undefined) {
          pr.fulfilled_month = this.month_index;
        }
      }
    }
    if (this.config.PREPARED_RELIEF_ENABLED === 1 && this.config.DEFENSE_RELIEF_ENABLED === 1) {
      this.set(diffs, 'regions', rid, 'relief_preparation', { phase: 'acquired', since_month: this.month_index });
    }
  }

  /** diffs が null の場合は記録しない。 */
  set(diffs: StateDiff[] | null, section: Section, key: string, field: string, value: unknown): void {
    const entities = req(this.state, section) as Record<string, object>;
    const target = req(entities, key) as Record<string, unknown>;
    const before = Object.hasOwn(target, field) ? target[field] : null;
    if (deepEqual(before, value)) return;
    target[field] = value;
    if (this.state.released_corps_hqs) {
      if (section === 'persons' && (field === 'faction' || (field === 'alive' && !value))) forgetReleasedHqs(this.state, 'person', key);
      if (section === 'regions' && (field === 'controller' || field === 'occupier')) forgetReleasedHqs(this.state, 'region', key);
    }
    if (section === 'regions' && field === 'controller' && target.relief_preparation != null) {
      this.set(diffs, 'regions', key, 'relief_preparation', null);
    }
    if (section === 'regions' && field === 'controller'
      && Array.isArray(target.resource_bases) && target.resource_bases.length > 0) {
      this.set(diffs, 'regions', key, 'resource_bases', []);
    }
    if (section === 'regions' && field === 'controller' && target.late_base != null) {
      this.set(diffs, 'regions', key, 'late_base', null);
    }
    if (section === 'regions' && field === 'controller' && !Object.hasOwn(target, 'resource_bases')
      && Object.values(this.state.regions).some((r) => Object.hasOwn(r, 'resource_holder'))) {
      this.set(diffs, 'regions', key, 'resource_holder', value === null ? null : { kind: 'head' });
    }
    const relinquished = section === 'persons' && (field === 'faction' || (field === 'alive' && !value))
      ? key : section === 'factions' && field === 'head' ? value : null;
    if (relinquished) {
      for (const [id, r] of Object.entries(this.state.regions)) {
        if (r.resource_holder?.kind === 'person' && r.resource_holder.person === relinquished) {
          this.set(diffs, 'regions', id, 'resource_holder', { kind: 'head' });
        }
        if (r.resource_bases?.includes(relinquished as string)) {
          if (field === 'alive' && this.config.HOUSE_SPLIT) this.set(diffs, 'regions', id, 'late_base', relinquished);
          this.set(diffs, 'regions', id, 'resource_bases', r.resource_bases.filter((p) => p !== relinquished));
        }
      }
    }
    if (section === 'regions' && (field === 'controller' || field === 'occupier')
      && this.state.defense_observations) {
      this.state.defense_observations = this.state.defense_observations.filter((o) => o.target !== key);
    }
    if (section === 'regions' && (field === 'controller' || field === 'occupier')
      && this.state.means_failures) {
      this.state.means_failures = this.state.means_failures.filter((f) => f.target_kind !== 'region' || f.target !== key);
    }
    if (section === 'regions' && (field === 'controller' || field === 'occupier')
      && this.state.repulse_counts) {
      const mid = `->${key}:`;
      for (const k of Object.keys(this.state.repulse_counts)) {
        if (k.includes(mid)) delete this.state.repulse_counts[k];
      }
    }
    // 月内の再交代でも、いったん失効した経験は復活させない（#226）。
    if (this.state.seat_resistances) {
      const records = this.state.seat_resistances;
      if (section === 'regions' && (field === 'controller' || field === 'occupier')) {
        this.state.seat_resistances = records.filter(r => r.region !== key);
      } else if (section === 'factions' && field === 'head') {
        this.state.seat_resistances = records.filter(r => r.other !== key);
      } else if (section === 'factions' && field === 'exists' && !value) {
        this.state.seat_resistances = records.filter(r => r.actor !== key && r.other !== key);
      }
    }
    if (diffs !== null) diffs.push({ path: `${section}.${key}.${field}`, before, after: value });
    if (section === 'persons' && (field === 'faction' || (field === 'alive' && value === false))) {
      this.set(diffs, 'persons', key, 'retainer_pressure_profile', null);
      clearRetainerSupport(this, diffs, (pair) => pair.head === key || pair.successor === key);
    }
    if (section === 'factions' && field === 'head') {
      this.set(diffs, 'factions', key, 'retainer_pressure_progress', null);
      this.set(diffs, 'factions', key, 'retainer_burden_progress', null);
      clearRetainerSupport(this, diffs, (pair, faction) => faction === key && pair.head !== value);
    }
  }
}

function clearRetainerSupport(ctx: Context, diffs: StateDiff[] | null,
  invalid: (pair: RetainerPressurePair, faction: string) => boolean): void {
  for (const pid of sortedKeys(ctx.state.persons)) {
    const profile = ctx.state.persons[pid].retainer_pressure_profile;
    if (profile?.support && invalid(profile.support, profile.faction)) {
      ctx.set(diffs, 'persons', pid, 'retainer_pressure_profile', { ...profile, support: null });
    }
  }
}
