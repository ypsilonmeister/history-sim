/**
 * 判断の様式の診断（Issue #475）。エンジンと既定の設定は変えず、侵攻の点数に外から差を足す。
 *
 *   node scripts/run-ts.mjs scripts/measure-decision-style.ts <盤面>:<様式> ...
 *   盤面 default（既定）/ p14（#445 の番号14: 戦力比105%・基礎損耗率201‰・侵攻閾値120）
 *        / p14_hold（番号14で、囲まれた城の家臣の寝返りを切る）
 *   様式 now      何も足さない
 *        lag-K    敵の守備の情報が全家 K か月古い
 *        seat-K   本領に隣り合わない先だけ K か月古い
 *        see-P    敵の守備を全家が P% に見る
 *
 * 支配者・占領者が替わった土地は、替わったことを直ちに知るとし、古い情報を使わない。
 * 1走行1行の JSON を出す。shadow は盤面を変えずに、様式を入れた場合に選ぶ先が変わる勢力月を数える。
 */
import { estimateInvasion } from '../src/engine/incident/processes.ts';
import { attritionCost } from '../src/engine/incident/targetValue.ts';
import { invasionDecisionMaker } from '../src/engine/incident/state.ts';
import type { InvasionCandidate, InvasionEvaluation } from '../src/engine/incident/probes.ts';
import type { IncidentEngine } from '../src/engine/incident/index.ts';
import type { ConfigValues, State } from '../src/engine/incident/types.ts';
import { monthLabel } from '../src/engine/integration/text.ts';
import { national } from './measure-front-continuity.ts';

const BOARDS: Record<string, Partial<ConfigValues>> = {
  default: {},
  p14: { BATTLE_DECISIVE_RATIO_PERCENT: 105, BASE_LOSS_PERMILLE: 201, INVASION_THRESHOLD: 120 },
  p14_hold: { BATTLE_DECISIVE_RATIO_PERCENT: 105, BASE_LOSS_PERMILLE: 201, INVASION_THRESHOLD: 120, SIEGE_BASE_TURN_ENABLED: 0 },
};
const CASE = ['sagami', 'kazusa'];

type View = Pick<State, 'regions' | 'campaigns'>;

/** 侵攻先の守備だけを古い盤面か割合で置き換えたときの、兵力項と損耗の差。 */
function difference(state: State, cfg: ConfigValues, c: InvasionCandidate, commander: string,
  past: View | undefined, percent: number): number {
  const now = state.regions[c.target];
  const old = past?.regions[c.target];
  const same = old && old.controller === now.controller && old.occupier === now.occupier
    && old.occupying_campaign_id === now.occupying_campaign_id;
  const scale = (n: number) => Math.floor(n * percent / 100);
  const base = same ? old : now;
  const occ = now.occupying_campaign_id;
  const campaign = occ === null ? null : (same ? past!.campaigns[occ] : state.campaigns[occ]);
  const seen: State = {
    ...state,
    regions: { ...state.regions, [c.target]: { ...base, garrison: scale(base.garrison) } },
    campaigns: campaign === null ? state.campaigns
      : { ...state.campaigns, [occ!]: { ...campaign, troops_active: scale(campaign.troops_active) } },
  };
  const points = (s: State) => {
    const e = estimateInvasion(s, cfg, c.month, c.attacker, c.origin, c.target, c.troops, c.supply, commander);
    return e.strength + attritionCost(e.effVisible, e.attack, cfg.TARGET_ATTRITION_WEIGHT);
  };
  return points(seen) - points(state);
}

const rank = (e: InvasionEvaluation, extra: number) => e.score + extra;
function choose(rows: [InvasionEvaluation, number][]): string | null {
  const open = rows.filter(([e, d]) => e.reason !== 'no_relation_no_motive' && rank(e, d) >= e.threshold)
    .sort(([a, x], [b, y]) => rank(b, y) - rank(a, x)
      || (a.target < b.target ? -1 : a.target > b.target ? 1 : a.origin < b.origin ? -1 : a.origin > b.origin ? 1 : 0));
  return open.length ? `${open[0][0].origin}>${open[0][0].target}` : null;
}

export function main(argv: string[]) {
  for (const arg of argv) {
    const [board, style] = arg.split(':');
    const [kind, value = '0'] = style.split('-');
    const n = Number(value);
    if (!BOARDS[board] || !['now', 'lag', 'seat', 'see'].includes(kind) || !Number.isInteger(n)) {
      throw new Error(`unknown mode ${arg}`);
    }
    const history = new Map<number, View>();
    const evaluated: InvasionEvaluation[] = [];
    const recorded = new Map<string, Record<string, number>>();
    const shadows: Record<string, [string, number]> = { 'lag-1': ['lag', 1], 'lag-3': ['lag', 3], 'see-90': ['see', 90], 'see-110': ['see', 110] };
    const makers: Record<string, string | null> = {};
    const r = national(BOARDS[board], (engine: IncidentEngine) => {
      const { ctx } = engine;
      const cfg = ctx.config;
      const extra = (c: InvasionCandidate, how: string, amount: number): number => {
        const state = ctx.state;
        const maker = invasionDecisionMaker(state, c.attacker)!;
        if (how === 'see') return difference(state, cfg, c, maker, undefined, amount);
        const f = state.factions[c.attacker];
        const seat = f.seat_region ?? f.home_region;
        if (how === 'seat' && (!seat || seat === c.target || state.regions[seat].neighbors!.includes(c.target))) return 0;
        return difference(state, cfg, c, maker, history.get(c.month - amount), 100);
      };
      ctx.invasionScore = (c) => {
        if (!history.has(c.month)) {
          history.set(c.month, structuredClone({ regions: ctx.state.regions, campaigns: ctx.state.campaigns }));
          history.delete(c.month - 13);
        }
        makers[`${c.month}:${c.attacker}`] = invasionDecisionMaker(ctx.state, c.attacker);
        if (kind !== 'now') return extra(c, kind, n);
        recorded.set(`${c.month}:${c.attacker}:${c.origin}>${c.target}`,
          Object.fromEntries(Object.entries(shadows).map(([k, [how, amount]]) => [k, extra(c, how, amount)])));
        return 0;
      };
      if (kind === 'now') ctx.invasionDecisionProbe = (e) => { evaluated.push(structuredClone(e)); };
    });
    const chronicle = r.run.chronicle;
    const label = (m: number) => monthLabel(m);

    // 盤面を変えずに、様式を入れた場合の選択を数える
    const groups = new Map<string, InvasionEvaluation[]>();
    for (const e of evaluated) {
      const key = `${e.month}:${e.attacker}`;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key)!.push(e);
    }
    const shadow: Record<string, unknown> = {};
    if (kind === 'now') {
      let agree = 0;
      let chosen = 0;
      for (const rows of groups.values()) {
        const real = rows.find((e) => e.reason === 'selected');
        const pick = choose(rows.map((e) => [e, 0]));
        if (real) chosen++;
        if (pick === (real ? `${real.origin}>${real.target}` : null)) agree++;
      }
      const leaders = new Map<string, number>();
      for (const e of evaluated) leaders.set(`${e.attacker}:${makers[`${e.month}:${e.attacker}`]}`, e.terms.leader);
      const points = [...leaders.values()].sort((x, y) => x - y);
      shadow.leader = { people: points.length, min: points[0], median: points[points.length >> 1], max: points.at(-1),
        hojo: leaders.get('hojo:hojo-ujiyasu'), satomi: leaders.get('satomi:satomi-yoshihiro') };
      // 出兵を決めたときに見込んだ守備と、同じ月の合戦で実際にいた守り手（動員と援軍を含む）
      const seen: { ratio: number; attacker: string; target: string }[] = [];
      for (const e of evaluated) {
        if (e.reason !== 'selected') continue;
        const b = chronicle.find((i) => i.kind === 'battle' && i.month_index === e.month
          && i.roles.attacker === e.attacker && i.region_id === e.target);
        const real = b?.pre_state_ref.defender_troops as number | undefined;
        if (real) seen.push({ ratio: Math.round(100 * e.estimate.visible / real), attacker: e.attacker, target: e.target });
      }
      const ratios = seen.map((s) => s.ratio).sort((x, y) => x - y);
      shadow.seen = { battles: ratios.length, p10: ratios[Math.floor(ratios.length * 0.1)], median: ratios[ratios.length >> 1],
        p90: ratios[Math.floor(ratios.length * 0.9)], under: ratios.filter((x) => x < 100).length,
        over: ratios.filter((x) => x > 100).length,
        hojoKazusa: seen.filter((s) => s.attacker === 'hojo' && s.target === 'kazusa').map((s) => s.ratio) };
      shadow.months = groups.size; shadow.chosen = chosen; shadow.reproduced = agree;
      for (const name of Object.keys(shadows)) {
        const count = { dropped: 0, added: 0, moved: 0, caseChanged: [] as string[] };
        for (const [key, rows] of groups) {
          const before = choose(rows.map((e) => [e, 0]));
          const after = choose(rows.map((e) => [e, recorded.get(`${e.month}:${e.attacker}:${e.origin}>${e.target}`)![name]]));
          if (before === after) continue;
          if (after === null) count.dropped++; else if (before === null) count.added++; else count.moved++;
          const [m, fid] = key.split(':');
          if ([before, after].some((p) => p === 'sagami>kazusa' || p === 'kazusa>sagami')) {
            count.caseChanged.push(`${label(Number(m))} ${fid} ${before}=>${after}`);
          }
        }
        const sizes = [...recorded.values()].map((d) => Math.abs(d[name])).sort((x, y) => x - y);
        const at = (p: number) => sizes[Math.floor((sizes.length - 1) * p)];
        shadow[name] = { ...count, candidates: sizes.length, same: sizes.filter((d) => d === 0).length,
          median: at(0.5), p90: at(0.9), max: at(1) };
      }
    }

    // 命令から合戦までの月数、決めた人と率いた人、作戦の終わり方
    const launches = chronicle.filter((i) => i.kind === 'invasion_launched');
    const battles = new Map<string, (typeof chronicle)[number]>();
    for (const i of chronicle) if (i.kind === 'battle' && !battles.has(i.campaign_id!)) battles.set(i.campaign_id!, i);
    const endings: Record<string, number> = {};
    for (const i of chronicle) {
      if (!['siege_lifted', 'siege_surrendered', 'supply_exhausted'].includes(i.kind)) continue;
      const key = `${i.kind}${i.outcome.reason ? `:${i.outcome.reason}` : ''}`;
      endings[key] = (endings[key] ?? 0) + 1;
    }
    const gap: Record<string, number> = {};
    let delegated = 0;
    for (const i of launches) {
      const b = battles.get(i.campaign_id!);
      const key = b ? String(b.month_index - i.month_index) : 'none';
      gap[key] = (gap[key] ?? 0) + 1;
      const maker = makers[`${i.month_index}:${i.roles.attacker}`];
      if (maker && maker !== i.roles.attacker_commander) delegated++;
    }
    const caseLog = chronicle.filter((i) => CASE.includes(i.region_id!)
      && ['siege_lifted', 'siege_surrendered', 'supply_exhausted', 'control_changed', 'invasion_launched', 'battle'].includes(i.kind)
      && ['hojo', 'satomi'].includes(i.roles.attacker as string))
      .map((i) => `${label(i.month_index)} ${i.kind} ${i.roles.attacker}>${i.region_id} ${i.outcome.battle_outcome ?? i.outcome.reason ?? ''}`.trim());
    const owners = Object.fromEntries(['omi_south', 'izumo', ...CASE].map((id) => {
      const out: string[] = [];
      let previous = r.run.timeline.getStateAtMonth(r.run.first).regions[id].controller;
      for (let m = r.run.first; m <= r.run.last; m++) {
        const c = r.run.timeline.getStateAtMonth(m).regions[id].controller;
        if (c !== previous) out.push(`${label(m)} ${previous = c}`);
      }
      return [id, out];
    }));
    console.log(JSON.stringify({
      board, style, required: r.report.summary.required,
      pass: Object.entries(r.report.statuses).filter(([, s]) => s.startsWith('合格')).map(([id]) => id.slice(-2)),
      targets: r.report.targets, launches: launches.length, battles: r.report.battles,
      gap, delegated, endings, shadow, owners, caseLog,
    }));
  }
}
