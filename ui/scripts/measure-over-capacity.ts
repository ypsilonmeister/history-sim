/**
 * 兵が養える数を超えた月（§11-17）を家ごとに数え、超えた分がどの領地にあるかを分ける（Issue #32・#384、全国版・振幅0・シード0）。
 *
 *   node scripts/run-ts.mjs scripts/measure-over-capacity.ts [KEY=JSON ...]
 *
 * 帰農の前の兵数で見る。領地ごとに「いる兵（出征中を含む）− 養える数」を出し、正の分を次に分ける。
 *   取った土地: 走行中に支配した土地で、人口から決まる上限を超える / 元の土地: 同じく、走行の初めからの土地
 *   兵糧: 人口の上限には収まるが、兵糧が足りない / 占領中・被占領: 養える数に数えない土地にいる兵
 */
import { IncidentConfig, type ConfigValues } from '../src/engine/incident/index.ts';
import { campaignSplit } from '../src/engine/incident/state.ts';
import { activeCampaigns } from '../src/engine/incident/state.ts';
import { monthLabel } from '../src/engine/integration/text.ts';
import { national } from './measure-front-continuity.ts';

type Cause = '取った土地' | '元の土地' | '兵糧' | '占領中・被占領';
interface Over { month: number; total: number; maintainable: number; exhaustion: number; causes: Map<Cause, number>; top: [string, number] }

export function measure(overrides: Partial<ConfigValues>) {
  new IncidentConfig(overrides);
  const over = new Map<string, Over[]>();
  const shut = new Map<string, number>();
  const live = new Map<string, number>();
  const r = national(overrides, (engine) => {
    const first = new Map(Object.entries(engine.ctx.state.regions).map(([rid, x]) => [rid, x.controller]));
    engine.ctx.capacityProbe = (p) => {
      const { state, config } = engine.ctx;
      live.set(p.faction, (live.get(p.faction) ?? 0) + 1);
      const exhaustion = state.factions[p.faction].exhaustion;
      if (exhaustion >= config.MAX_EXHAUSTION_FOR_INVASION) shut.set(p.faction, (shut.get(p.faction) ?? 0) + 1);
      if (p.total <= p.maintainable) return;
      const away = new Map<string, number>();
      for (const [, c] of activeCampaigns(state)) if (c.attacker === p.faction) {
        for (const [o, n] of campaignSplit(c, c.troops_active)) away.set(o, (away.get(o) ?? 0) + n);
      }
      const causes = new Map<Cause, number>();
      let top: [string, number] = ['', 0];
      let counted = 0;
      for (const { rid, popCeiling, upkeep } of p.regions) {
        const x = state.regions[rid];
        const here = x.mobilizable_troops + x.garrison + (away.get(rid) ?? 0);
        counted += here;
        const excess = here - Math.min(popCeiling, upkeep);
        if (excess <= 0) continue;
        if (excess > top[1]) top = [rid, excess];
        const byPeople = Math.max(0, here - popCeiling);
        const taken: Cause = first.get(rid) === p.faction ? '元の土地' : '取った土地';
        if (byPeople) causes.set(taken, (causes.get(taken) ?? 0) + byPeople);
        if (excess > byPeople) causes.set('兵糧', (causes.get('兵糧') ?? 0) + excess - byPeople);
      }
      if (p.total > counted) causes.set('占領中・被占領', p.total - counted);
      over.set(p.faction, [...(over.get(p.faction) ?? []),
        { month: p.month, total: p.total, maintainable: p.maintainable, exhaustion, causes, top }]);
    };
  });
  return { ...r, over, shut, live };
}

/** 続いた月をまとめる。 */
function spans(rows: Over[]): string {
  const out: [number, number][] = [];
  for (const { month } of rows) {
    const last = out.at(-1);
    if (last && month - last[1] <= 1) last[1] = month; else out.push([month, month]);
  }
  return out.map(([a, b]) => a === b ? monthLabel(a) : `${monthLabel(a)}〜${monthLabel(b)}`).join(' ');
}

export function main(argv: string[]) {
  const overrides = Object.fromEntries(argv.map((a) => {
    const at = a.indexOf('=');
    return [a.slice(0, at), JSON.parse(a.slice(at + 1))];
  })) as Partial<ConfigValues>;
  const { report, over, shut, live } = measure(overrides);
  const ok = Object.entries(report.statuses).filter(([, s]) => s.startsWith('合格')).map(([id]) => id.slice(-2));
  console.log(`背骨 ${ok.length}（必須 ${report.summary.required}） ${ok.join(',')}`);
  for (const [house, rows] of [...over].sort((a, b) => b[1].length - a[1].length)) {
    const causes = new Map<Cause, number>();
    const top = new Map<string, number>();
    for (const o of rows) {
      const main = [...o.causes].sort((a, b) => b[1] - a[1])[0]?.[0];
      if (main) causes.set(main, (causes.get(main) ?? 0) + 1);
      top.set(o.top[0], (top.get(o.top[0]) ?? 0) + 1);
    }
    const ratio = rows.map((o) => (o.total - o.maintainable) / Math.max(1, o.maintainable) * 100).sort((a, b) => a - b);
    const list = (m: Map<string, number>, n = 4) => [...m].sort((a, b) => b[1] - a[1]).slice(0, n).map(([k, v]) => `${k}${v}`).join(' ');
    console.log(`${house} 超過${rows.length}/${live.get(house)}月 疲弊70以上${shut.get(house) ?? 0}月 超過の割合（中央値）${ratio[ratio.length >> 1].toFixed(1)}%`
      + ` | いちばん多い原因: ${list(causes)} | 最も余る土地: ${list(top)}`);
    console.log(`    ${spans(rows)}`);
  }
}
