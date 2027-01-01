/** 自動停止時のダイジェスト。「史実からのずれ」（参照データ基準）と「手入れによる変化」（無介入との差）を分ける。 */
import type { Incident, State } from '../incident/index.ts';
import { compareTuple } from '../incident/pycompat.ts';
import type { HistoryPattern, PatternRegistry } from '../naming/index.ts';
import { acceptedMatches, diffChronicles, diffSummaries, isMajorKind, matchKeys, summarizeState, type ChronicleDiff, type SummaryDiff } from './compare.ts';
import { checkReferenceFacts, holds, windowMonths, type Reference } from './referenceFacts.ts';
import { coreTimeWindow, type IntegrationResult, type PatternDiagnostic } from './runner.ts';
import { factionFullLabel, factionLabel, formatDiff, incidentTitle, monthLabel, personLabel, regionLabel } from './text.ts';
import { assignTargets, defaultTraceTargets, type TraceTargets } from './trace.ts';

export interface Deviation {
  /** 昇順で重要。[層, 層内の重さ, 月, 同順位を割る識別子] */
  rank: (number | string)[];
  title: string;
  detail: string;
}

/**
 * 層3（命名も目標の割り当てもされなかった大事件）の題の頭。記録と測定（Issue #264）の呼び名で、史実に無かったという判定ではない。
 * 画面では外して「無名の大事件」の見出しにまとめる。
 */
export const UNNAMED_PREFIX = '史実にない大事件: ';

const FACT_LABELS: Record<string, string> = {
  imagawa_invaded_owari_in_window: '今川の尾張侵攻の合戦が起きなかった',
  oda_won_owari_battle: '尾張の合戦で織田が勝たなかった',
  yoshimoto_died_in_owari_battle: '今川義元が尾張の合戦で戦死しなかった',
  ujizane_received_imagawa_authority: '義元の戦死に続く今川氏真への実権移行が起きなかった',
  kitabatake_tomofusa_abdication_with_authority_in_1562: '1562年に具房への家督譲渡と具教の実権維持がそろわなかった',
  ujizane_succeeded_imagawa: '義元の戦死に続く今川氏真の継承が起きなかった',
};

const NAME_ONLY = new Set(['time_window', 'location']);
const PARTY = new Set(['party_role', 'party_set']);
const UNKNOWN_LABELS: Record<string, string> = {
  incident_kind: '出来事の種類', party_role: '当事者', party_set: '当事者', location: '場所',
  time_window: '時期', outcome: '結果', pre_state: '直前の状況',
};

/**
 * 照合に届かなかった目標の説明。最も近い候補でも主な当事者が違えば、無関係な出来事との違いは並べない。
 */
function unmetDetail(pattern: HistoryPattern, failed: PatternDiagnostic['failed_predicates'], state: State): string {
  const unrelated = failed.some((f) => f.verdict === 'violated' && PARTY.has(f.category)
    && pattern.predicates.some((p) => p.predicate_id === f.predicate_id && p.partial_core));
  if (unrelated || !failed.length) return '該当する出来事がありません';
  // 時期の条件が広い窓と狭い窓の2つとも外れたら、先頭の1つだけ書く
  const time = failed.find((f) => f.category === 'time_window');
  return failed.filter((f) => f.category !== 'time_window' || f === time)
    .map((f) => (f.verdict === 'violated'
      ? formatDiff(f.expected, f.observed, state) : `${UNKNOWN_LABELS[f.category] ?? '一部の条件'}は判定できません`))
    .join(' ／ ');
}

const LEADER_ROLES: unknown[] = ['head', 'de_facto_leader'];

/**
 * 命名されなかった大事件の重み（小さいほど先）。勢力の存続や支配が変わった出来事を、合戦や人物の死より先に置く（Issue #306）。
 * 支配変化は、勢力から取って期末まで残ったものだけを重く見る（取り返された往復は軽い）。
 */
function unnamedWeights(chronicle: readonly Incident[], state: State): (i: Incident) => number {
  const first = new Map<string, unknown>();
  const last = new Map<string, string>();
  for (const i of chronicle) {
    if (i.kind !== 'control_changed' || !i.region_id) continue;
    const diff = i.state_diffs.find((d) => d.path === `regions.${i.region_id}.controller`);
    if (!diff) continue;
    if (!first.has(i.region_id)) first.set(i.region_id, diff.before);
    last.set(i.region_id, i.incident_id);
  }
  const lasting = (i: Incident) => {
    const region = i.region_id!;
    const before = first.get(region);
    return last.get(region) === i.incident_id && !!before && state.regions[region]?.controller !== before;
  };
  return (i) => {
    switch (i.kind) {
      case 'faction_extinct': case 'faction_dispersed': return 0;
      case 'rebellion_succeeded': case 'vassal_independence': return 1;
      case 'control_changed': return lasting(i) ? 1 : 3;
      case 'person_died':
        return i.state_diffs.some((d) => d.path.endsWith('.role') && LEADER_ROLES.includes(d.before)) ? 2 : 5;
      default: return 4; // 合戦と、実らなかった謀反
    }
  };
}

function factWindowStart(reference: Reference, id: string): number {
  let fact = reference.reference_facts.find((f) => f.id === id);
  while (fact && !fact.params.window) fact = reference.reference_facts.find((f) => f.id === fact!.ref);
  return fact?.params.window[0] ?? 0;
}

export function historyDeviations(
  run: IntegrationResult, reference: Reference, registry: PatternRegistry,
  targets: TraceTargets = defaultTraceTargets(),
): Deviation[] {
  const out: Deviation[] = [];
  const state: State = run.state;
  /** 時期が外れた部分一致として並べる出来事。 */
  const offTime = new Set<string>();

  // 1. 主要パターンの未成立／部分一致と、参照事実の未達
  const assigned = assignTargets(run, targets);
  for (const pattern of registry.patterns) {
    const diagnostic = run.diagnostics[pattern.pattern_id];
    if (!diagnostic) continue;
    // exact でない目標は、達成する段で in_digest を立てるまで見ない
    const target = targets.targets.find((t) => t.pattern_id === pattern.pattern_id);
    if (target && target.tier !== 'exact' && (!target.in_digest || assigned[target.event_id].passed)) continue;
    const accepted = (run.namingReport?.matches ?? [])
      .filter((m) => m.pattern_id === pattern.pattern_id && m.resolution_state === 'accepted');
    if (accepted.some((m) => m.status === 'exact')) continue;
    const failed = diagnostic.failed_predicates;
    const [window, windowEnd] = coreTimeWindow(pattern) ?? [0, 0];
    // 期限がこの世界の最終月より後の出来事は、まだ起きなかったと言えない
    if (!accepted.length && windowEnd > run.last) continue;
    const status = accepted.length ? '部分一致' : '未成立';
    if (failed.some((f) => f.category === 'time_window')) for (const m of accepted) offTime.add(m.primary_incident_id);
    out.push({
      rank: [1, accepted.length && failed.every((f) => NAME_ONLY.has(f.category)) ? 1 : 0, window, pattern.pattern_id],
      title: `${pattern.display_name}は${status}`,
      detail: unmetDetail(pattern, failed, state),
    });
  }

  // 合戦の事実が時期で外れただけで、同じ当事者と場所の合戦が部分一致に並ぶときは「起きていません」と重ねない
  const shifted = run.chronicle.filter((i) => offTime.has(i.incident_id) && i.kind === 'battle');
  const facts = checkReferenceFacts(run.chronicle, reference, (month) => run.timeline.getStateAtMonth(month));
  for (const [id, ok] of Object.entries(facts)) {
    if (ok) continue;
    const { check_type: kind, params } = reference.reference_facts.find((f) => f.id === id)!;
    if (kind === 'battle' && shifted.some((i) => i.region_id === params.region
      && i.roles.attacker === params.attacker && i.roles.defender === params.defender)) continue;
    out.push({
      rank: [1, ['succession_after_death', 'authority_transfer_after_death', 'abdication_with_authority'].includes(kind) ? 1 : 0, factWindowStart(reference, id), id],
      title: FACT_LABELS[id] ?? `参照事実が未達: ${id}`,
      detail: '史実のこの出来事は、この世界では起きていません',
    });
  }

  // 2. 検証済みの状態系列（支配・当主）の逸脱月数。出来事系は 1 と重複するので数えない
  for (const item of reference.historical_series) {
    if (!item.verified || (item.check_type !== 'region_controller' && item.check_type !== 'faction_head')) continue;
    const missed = windowMonths(run.seriesStates, item.window)
      .filter((m) => !holds(run.seriesStates[m], item.check_type, item.params));
    if (!missed.length) continue;
    const { params } = item;
    out.push({
      rank: [2, -missed.length, missed[0], item.id],
      title: item.check_type === 'region_controller'
        ? `${regionLabel(params.region)}が${factionLabel(params.controller, state)}の支配でない期間 ${missed.length}か月`
        : `${factionFullLabel(params.faction, state)}の当主が${personLabel(state, params.head)}でない期間 ${missed.length}か月`,
      detail: `最初の逸脱: ${monthLabel(missed[0])}`,
    });
  }

  // 3. 命名されなかった大事件
  const weight = unnamedWeights(run.chronicle, state);
  const keys = matchKeys(run.chronicle);
  const traced = new Set(Object.values(assigned).flatMap((a) => a.incident_ids));
  for (const i of run.chronicle) {
    if (!isMajorKind(i.kind) || traced.has(i.incident_id) || acceptedMatches(run.namingReport, i.incident_id).length) {
      continue;
    }
    out.push({
      rank: [3, weight(i), i.month_index, keys.get(i.incident_id)!],
      title: `${UNNAMED_PREFIX}${incidentTitle(i, state)}`,
      detail: monthLabel(i.month_index),
    });
  }
  return out.sort((a, b) => compareTuple(a.rank, b.rank));
}

export interface InterventionEffect {
  naming: string[];
  incidents: ChronicleDiff;
  final: SummaryDiff;
}

/** 無介入の基準世界線（同じ seed・振幅）との差。大事件に絞る。 */
export function interventionEffect(
  baseline: IntegrationResult, current: IntegrationResult, registry: PatternRegistry,
): InterventionEffect {
  const describe = (run: IntegrationResult, patternId: string) => {
    const accepted = (run.namingReport?.matches ?? [])
      .filter((m) => m.pattern_id === patternId && m.resolution_state === 'accepted');
    if (!accepted.length) return '未成立';
    return accepted.map((m) => (m.status === 'exact' ? '完全一致'
      : `部分一致（${m.diffs.map((d) => formatDiff(d.expected, d.observed, run.state)).join(' ／ ')}）`)).join('・');
  };
  const all = diffChronicles(baseline, current);
  const major = (i: Incident) => isMajorKind(i.kind);
  return {
    naming: registry.patterns.flatMap((p) => {
      const before = describe(baseline, p.pattern_id);
      const after = describe(current, p.pattern_id);
      return before === after ? [] : [`${p.display_name}: ${before} → ${after}`];
    }),
    incidents: {
      added: all.added.filter(major),
      removed: all.removed.filter(major),
      changed: all.changed.filter((c) => major(c.after)),
    },
    final: diffSummaries(summarizeState(baseline.state), summarizeState(current.state)),
  };
}
