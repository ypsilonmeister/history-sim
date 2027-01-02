/**
 * 判定ごとの margin（閾値までの符号付き距離）の収集（Issue #133、DESIGN_11 §11-73）。
 * 契約: margin >= 0 を「その判定が成立」とし、整数のまま扱う。`x > t` の判定は `x - t - 1`。
 * 種類が違えば単位も違うので、合算も大小比較もしない。合否には使わない。
 */
import type { IncidentConfig, IncidentEngine, Incident } from '../incident/index.ts';
import type { InvasionEvaluation } from '../incident/probes.ts';
import { compareStr, floorDiv } from '../incident/pycompat.ts';

export interface MarginRecord {
  kind: string;
  /** 同じ kind の中の、どの閾値・門か。 */
  item: string;
  month: number;
  /** 値を持たない判定（候補の前の門・全滅など）は null で、reason に理由を置く。 */
  value: number | null;
  reason?: string;
  /** 判定する側の勢力。 */
  faction: string | null;
  person?: string;
  origin?: string;
  target?: string;
  campaign?: string;
  /** 選ばれた対象。同じ判定の別の対象への入れ替わりを見る（キーには含めない）。 */
  choice?: string;
}

/** 通し番号の incident_id は途中の件数で変わるので使わない。 */
export const marginKey = (r: MarginRecord): string => JSON.stringify([
  r.kind, r.item, r.month, r.faction, r.person ?? null, r.origin ?? null, r.target ?? null, r.campaign ?? null,
]);

/** キー → 記録。同じキーが繰り返される場合は出現順の番号で区別する。 */
export function indexMargins(records: MarginRecord[]): Map<string, MarginRecord> {
  const seen = new Map<string, number>();
  return new Map(records.map((r) => {
    const key = marginKey(r);
    const n = seen.get(key) ?? 0;
    seen.set(key, n + 1);
    return [`${key}#${n}`, r] as const;
  }));
}

/** 閾値で除かない、順位に使う点（evaluateDecisions の並びと同じ）。 */
function rankScore(e: InvasionEvaluation, cfg: IncidentConfig): { pass: number; score: number; margin: number } {
  const threshold = cfg.TARGET_VALUE_IN_THRESHOLD === 1 ? e.score : e.score - e.terms.value - e.terms.cost;
  const pass = threshold >= e.threshold ? 0 : 1;
  return {
    pass,
    score: cfg.TARGET_VALUE_IN_THRESHOLD === 1 || pass === 0 ? e.score : threshold,
    margin: threshold - e.threshold,
  };
}

/** 選ばれた（順位1位の）候補と次点の差。同じ月・同じ勢力で、関係ゲートで落ちた候補は除く。 */
function invasionRanks(evaluations: InvasionEvaluation[], cfg: IncidentConfig): MarginRecord[] {
  const groups = new Map<string, InvasionEvaluation[]>();
  for (const e of evaluations) {
    if (e.reason === 'no_relation_no_motive' || e.reason === 'not_goal') continue;
    const key = JSON.stringify([e.month, e.attacker]);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(e);
  }
  return [...groups.values()].map((group) => {
    const ranked = group.map((e) => ({ e, ...rankScore(e, cfg) })).sort((a, b) =>
      a.pass - b.pass || b.score - a.score || compareStr(a.e.target, b.e.target) || compareStr(a.e.origin, b.e.origin));
    const [top, second] = ranked;
    return {
      kind: 'invade_rank', item: 'top_over_second', month: top.e.month, faction: top.e.attacker,
      value: second ? top.score - second.score : null, ...(second ? {} : { reason: 'single_candidate' }),
      choice: `${top.e.origin}>${top.e.target}`,
    };
  });
}

/** 記録済みの点と閾値の差（年代記の outcome から取れる判定）。 */
export function chronicleMargins(chronicle: Incident[], cfg: IncidentConfig): MarginRecord[] {
  const out: MarginRecord[] = [];
  for (const e of chronicle) {
    const role = (name: string) => (typeof e.roles[name] === 'string' ? e.roles[name] as string : undefined);
    const add = (kind: string, item: string, score: unknown, threshold: number,
      about: Partial<MarginRecord> & { faction: string | null }, reason?: string) => {
      const value = typeof score === 'number' ? score - threshold : null;
      out.push({ kind, item, month: e.month_index, value, ...(reason ? { reason } : {}), ...about });
    };
    const o = e.outcome;
    switch (e.kind) {
      case 'alliance_formed':
      case 'alliance_rejected': {
        const pair = e.roles.factions as string[];
        add('alliance_accept', 'accept', o.accept_score, cfg.ALLIANCE_ACCEPT_THRESHOLD,
          { faction: pair.join('+') },
          typeof o.reason === 'string' && o.reason !== 'target_refused' ? o.reason : undefined);
        break;
      }
      case 'intrigue_succeeded':
      case 'intrigue_failed':
      case 'intrigue_exposed': {
        const about = { faction: role('actor')!, target: role('target') };
        add('intrigue_result', 'success', o.margin, cfg.INTRIGUE_SUCCESS_MARGIN, about);
        add('intrigue_result', 'not_exposed', o.margin, cfg.INTRIGUE_EXPOSE_MARGIN, about);
        break;
      }
      case 'infiltration_exposed':
      case 'infiltration_stalled':
      case 'infiltration_progressed':
        add('infiltration_expose', 'expose', o.expose_score, cfg.INFILTRATION_EXPOSE_THRESHOLD,
          { faction: role('actor')!, person: role('agent'), target: e.region_id ?? undefined });
        break;
      case 'defection_succeeded':
      case 'defection_failed':
        if (o.mode === 'house_split') break; // 点で決まる離反ではない
        add('defection', 'success', o.margin, cfg.DEFECTION_SUCCESS_MARGIN,
          { faction: role('faction')!, person: role('person') }, typeof o.reason === 'string' ? o.reason : undefined);
        break;
      case 'rebellion_succeeded':
      case 'rebellion_failed':
      case 'rebellion_reconciled': {
        const about = { faction: role('faction')!, person: role('person') };
        add('rebellion', 'success', o.margin, cfg.REBELLION_SUCCESS_MARGIN, about);
        // 赦免済みの再犯は margin が失敗線以上でも失敗になる
        const pardoned = e.kind === 'rebellion_failed' && (o.margin as number) >= cfg.REBELLION_FAILURE_MARGIN;
        add('rebellion', 'not_failed', o.margin, cfg.REBELLION_FAILURE_MARGIN, about,
          pardoned ? 'pardoned_override' : undefined);
        break;
      }
      case 'lord_killed':
      case 'nominal_restrained':
        add('lord_kill', 'kill', o.margin, cfg.LORD_KILL_MARGIN, { faction: role('faction')!, person: role('person') });
        break;
    }
  }
  return out;
}

export interface MarginCollector {
  /** runWithNaming の configureEngine に渡す。プローブを差すだけで、世界の結果は変えない。 */
  attach: (engine: IncidentEngine) => void;
  /** 実行後に呼ぶ。月順に並べた全記録。 */
  records: () => MarginRecord[];
}

export function marginCollector(): MarginCollector {
  const probed: MarginRecord[] = [];
  const evaluations: InvasionEvaluation[] = [];
  let attached: IncidentEngine | null = null;

  return {
    attach(engine) {
      attached = engine;
      const ctx = engine.ctx;
      const cfg = engine.config;
      ctx.marginProbe = (event) => { probed.push({ ...event }); };
      ctx.invasionDecisionProbe = (e) => {
        evaluations.push(e);
        probed.push({
          kind: 'invade', item: 'threshold', month: e.month, faction: e.attacker, origin: e.origin, target: e.target,
          value: rankScore(e, cfg).margin,
          ...(['no_relation_no_motive', 'not_goal', 'outbid', 'not_worth'].includes(e.reason ?? '') ? { reason: e.reason } : {}),
        });
      };
      ctx.decisionProbe = (e) => {
        probed.push({
          kind: e.kind, item: 'start', month: e.month, faction: e.actor,
          value: e.score === undefined ? null : e.score - e.threshold,
          ...(e.gate ? { reason: e.gate } : e.compared ? { reason: e.compared } : {}), ...(e.target ? { choice: e.target } : {}),
        });
      };
      ctx.invasionProbe = (event) => {
        if (event.kind !== 'battle_power') return;
        const { record, atkEff, defEff } = event;
        const roles = record.roles as Record<string, string | null>;
        const at = { month: record.month_index, target: record.region_id!, campaign: record.campaign_id! };
        const ratio = cfg.BATTLE_DECISIVE_RATIO_PERCENT;
        probed.push(
          { kind: 'battle_attacker', item: 'decisive', faction: roles.attacker,
            value: atkEff - floorDiv(defEff * ratio, 100) - 1, ...at },
          { kind: 'battle_defender', item: 'decisive', faction: roles.defender,
            value: defEff - floorDiv(atkEff * ratio, 100) - 1, ...at },
        );
      };
    },
    records() {
      if (!attached) return [];
      return [...probed, ...invasionRanks(evaluations, attached.config),
        ...chronicleMargins(attached.chronicle, attached.config)]
        // 同じ月の中の順序は収集順のまま（安定ソート）
        .sort((a, b) => a.month - b.month);
    },
  };
}
