/**
 * Issue #226: 戦略判断の採点（docs/DECISION_SCORING_226.md）。全国版・振幅0・シード0。
 * node scripts/run-ts.mjs scripts/measure-decisions.ts [--board none|ise,otomo,ginzan,kaga|all] [--set KEY=VALUE ...] [--json]
 * 盤面の追加は比較用で、data/ の世界データには書かない。採点の窓は史実の判断の時期で、エンジンには渡さない。
 */
import { worlds } from '../src/data/worlds.ts';
import type { InvasionEvaluation } from '../src/engine/incident/probes.ts';
import type { ConfigValues, Region, State } from '../src/engine/incident/index.ts';
import { monthIndex } from '../src/engine/incident/lineage.ts';
import { FRIENDLY_KINDS } from '../src/engine/incident/state.ts';
import { national } from './measure-front-continuity.ts';

const template = (over: Partial<Region>): Region => ({
  controller: null, occupier: null, occupying_campaign_id: null, occupation_months: 0, neighbors: [],
  terrain: 'plain', population: 10000, kokudaka: 3000, devastation: 0, garrison: 500,
  mobilizable_troops: 200, supply_stock: 200, ...over,
} as Region);
const link = (s: State, a: string, b: string) => {
  for (const [x, y] of [[a, b], [b, a]]) {
    if (!s.regions[x].neighbors.includes(y)) s.regions[x].neighbors.push(y);
  }
};

export const BOARD_PARTS: Record<string, (s: State) => void> = {
  // 北伊勢は小領主が分立するので無支配。石高は伊勢一国の折半。
  ise(s) {
    s.regions.ise_north = template({ appraised_kokudaka: 283552 });
    Object.assign(s.regions.ise_south, {
      population: 10000, kokudaka: 3000, garrison: 500, mobilizable_troops: 200, supply_stock: 200, appraised_kokudaka: 283552,
    });
    s.factions.kitabatake.treasury_supply = 200;
    for (const n of ['owari', 'mino', 'omi_south', 'ise_south']) link(s, 'ise_north', n);
  },
  otomo(s) {
    const f = s.factions.otomo as unknown as Record<string, unknown>;
    delete f.stub;
    Object.assign(f, { treasury_supply: 200, seat_region: 'bungo' });
    for (const id of ['bungo', 'buzen']) delete s.regions[id].provisional;
    s.regions.bungo.controller = 'otomo';
    s.regions.bungo.resource_bases = ['bekki-akitsura'];
    link(s, 'nagato', 'buzen');
    s.relations.push({ between: ['mori', 'otomo'], kind: 'hostile' });
  },
  // 山吹城・銀山だけを尼子方とし、石見の残りは無支配のまま。
  ginzan(s) {
    s.regions.iwami_ginzan = template({ controller: 'amago', terrain: 'mountain' });
    for (const n of ['iwami', 'izumo']) link(s, 'iwami_ginzan', n);
  },
  kaga(s) {
    delete s.regions.kaga.provisional;
    link(s, 'echizen', 'kaga');
  },
};

type Decision = {
  id: string; kind: 'attack' | 'hold'; by: string; targets: string[]; from: string; to: string;
  /** この相手が持つ月だけを採点する。 */ holders?: (string | null)[];
  /** 盤面にあれば、攻める行の合格に出兵が必須の対象。 */ must?: string;
};
export const DECISIONS: Decision[] = [
  { id: 'D01', kind: 'attack', by: 'oda', targets: ['mino'], from: '1561-05', to: '1567-09', holders: ['saito'] },
  { id: 'D04', kind: 'attack', by: 'oda', targets: ['ise_north', 'ise_south'], from: '1567-08', to: '1569-10' },
  { id: 'D05', kind: 'attack', by: 'mori', targets: ['iwami', 'iwami_ginzan'], must: 'iwami_ginzan', from: '1560-05', to: '1562-06' },
  { id: 'D08', kind: 'attack', by: 'mori', targets: ['izumo'], from: '1562-07', to: '1566-11', holders: ['amago'] },
  { id: 'D12', kind: 'attack', by: 'uesugi', targets: ['shinano_north'], from: '1560-05', to: '1564-12', holders: ['takeda'] },
  { id: 'D14', kind: 'attack', by: 'takeda', targets: ['kozuke_west'], from: '1561-11', to: '1566-09', holders: ['nagano-minowa'] },
  { id: 'D16', kind: 'attack', by: 'takeda', targets: ['suruga'], from: '1567-12', to: '1569-12', holders: ['imagawa'] },
  { id: 'D02', kind: 'hold', by: 'oda', targets: ['mikawa'], from: '1561-05', to: '1567-09' },
  { id: 'D03', kind: 'hold', by: 'oda', targets: ['ise_north', 'ise_south'], from: '1560-05', to: '1567-01' },
  { id: 'D10', kind: 'hold', by: 'asakura', targets: ['omi_north'], from: '1560-05', to: '1569-12', holders: ['azai'] },
  { id: 'D13', kind: 'hold', by: 'uesugi', targets: ['shinano_north'], from: '1565-01', to: '1568-12', holders: ['takeda'] },
  { id: 'D15', kind: 'hold', by: 'takeda', targets: ['suruga'], from: '1560-05', to: '1567-11', holders: ['imagawa'] },
];
/** 僅差とみなす点差（調整値）。合否には使わず、件数だけ報告する。 */
const NEAR = 5;
const month = (s: string) => { const [y, m] = s.split('-').map(Number); return monthIndex(y, m); };

export function measureDecisions(parts: string[], overrides: Partial<ConfigValues> = {}) {
  const world = structuredClone(worlds().national_1560.world) as State;
  for (const p of parts) BOARD_PARTS[p](world);
  const byChoice = new Map<string, InvasionEvaluation[]>();
  const { report, run, observation: o, facts } = national(overrides, engine => {
    engine.ctx.invasionDecisionProbe = e => {
      const key = `${e.attacker}/${e.month}`;
      byChoice.set(key, [...(byChoice.get(key) ?? []), e]);
    };
  }, 0, 0, world);
  /** 選んだ目標と、別の目標の最高点との差。比べる候補が無ければ null。 */
  const margin = (by: string, m: number, rivals?: string[]): number | null => {
    const all = byChoice.get(`${by}/${m}`) ?? [];
    const chosen = all.find(e => e.reason === 'selected');
    if (!chosen) return null;
    const others = all.filter(e => e.target !== chosen.target && (!rivals || rivals.includes(e.target)));
    return others.length ? chosen.score - Math.max(...others.map(e => e.score)) : null;
  };
  const launches = run.chronicle.filter(i => i.kind === 'invasion_launched');
  const decisions = DECISIONS.map(d => {
    const eligible = new Set<number>(), allied = new Set<number>();
    for (let m = Math.max(month(d.from), run.first + 1); m <= Math.min(month(d.to), run.last); m++) {
      const open = d.targets.some(t => {
        const r = world.regions[t];
        if (!r || !r.neighbors.length) return false;
        const holder = o.controller(t, m - 1);
        const relation = holder ? o.relation(d.by, holder, m - 1) : null;
        const reachable = holder !== d.by && (!d.holders || d.holders.includes(holder))
          && r.neighbors.some(n => o.controller(n, m - 1) === d.by);
        // 友好な相手は規則で攻められない。出兵先の判断とみなさず、別に数える
        if (reachable && relation !== null && FRIENDLY_KINDS.includes(relation)) { allied.add(m); return false; }
        return reachable;
      });
      if (open) eligible.add(m);
    }
    const own = launches.filter(i => i.roles.attacker === d.by && eligible.has(i.month_index));
    const byTarget: Record<string, number> = {};
    for (const i of own) byTarget[i.region_id!] = (byTarget[i.region_id!] ?? 0) + 1;
    const hit = d.targets.reduce((n, t) => n + (byTarget[t] ?? 0), 0);
    // 攻める行は対象を選んだ月、見送る行は別の目標を選んだ月の、次点（見送る行は対象）との差
    const gaps = own.filter(i => d.targets.includes(i.region_id!) === (d.kind === 'attack'))
      .map(i => margin(d.by, i.month_index, d.kind === 'hold' ? d.targets : undefined)).filter(g => g !== null);
    const other = Math.max(0, ...Object.entries(byTarget).filter(([t]) => !d.targets.includes(t)).map(([, n]) => n));
    const status = !eligible.size ? '測れない'
      : (d.kind === 'attack' ? hit > 0 && hit >= other && (!d.must || !world.regions[d.must] || (byTarget[d.must] ?? 0) > 0) : hit === 0) ? '合格' : '不合格';
    return { id: d.id, kind: d.kind, status, months: eligible.size, alliedMonths: allied.size, launches: own.length, hit, byTarget, compared: gaps.length,
      ties: gaps.filter(g => g === 0).length, near: gaps.filter(g => Math.abs(g) <= NEAR).length };
  });
  const tally = (kind: Decision['kind']) => {
    const rows = decisions.filter(d => d.kind === kind);
    return { pass: rows.filter(d => d.status === '合格').length, measurable: rows.filter(d => d.status !== '測れない').length, all: rows.length };
  };
  const battles = run.chronicle.filter(i => i.kind === 'battle');
  return {
    parts, summary: report.summary, statuses: report.statuses, targets: `${report.targets}/${report.totalTargets}`,
    facts,
    attack: tally('attack'), hold: tally('hold'), launches: launches.length, battles: battles.length,
    repulsed: battles.filter(i => i.outcome.objective_outcome === 'repulsed').length, decisions,
  };
}

export function main(args: string[]): void {
  const at = args.indexOf('--board');
  const board = at < 0 ? 'none' : args[at + 1];
  const parts = board === 'none' ? [] : board === 'all' ? Object.keys(BOARD_PARTS) : board.split(',');
  for (const p of parts) if (!BOARD_PARTS[p]) throw new Error(`不明な盤面: ${p}`);
  const overrides = Object.fromEntries(args.flatMap((a, i) => a === '--set' ? [args[i + 1].split('=')] : [])
    .map(([k, v]) => [k, Number(v)])) as Partial<ConfigValues>;
  const r = measureDecisions(parts, overrides);
  if (args.includes('--json')) { console.log(JSON.stringify(r)); return; }
  console.log(JSON.stringify({ ...r, statuses: undefined, decisions: undefined }));
  for (const d of r.decisions) {
    console.log(`${d.id} ${d.kind} ${d.status} ${d.months}か月（別に友好${d.alliedMonths}） 対象${d.hit}/${d.launches}回 次点を観測${d.compared}（同点${d.ties}・僅差${d.near}） ${JSON.stringify(d.byTarget)}`);
  }
}
