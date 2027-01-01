/** #280 全国版・振幅0の攻囲を作戦ごとに比較する。引数は省略可の設定 JSON 1個。 */
import { IncidentConfig, RULE_VERSION, type ConfigValues } from '../src/engine/incident/index.ts';
import type { EconomyProbeEvent } from '../src/engine/incident/probes.ts';
import { monthLabel } from '../src/engine/integration/text.ts';
import { configOverrides } from './cli-common.ts';
import { scoreNationalPoint } from './sweep-params.ts';

type Run = ReturnType<typeof scoreNationalPoint>['run'];
type Upkeep = Extract<EconomyProbeEvent, { kind: 'upkeep' }>;

/** 開始月末の兵数が続く場合の見積もり。包囲を始めた月にはまだ食べない。 */
export function stockMonths(stock: number, garrison: number, cfg: ConfigValues) {
  if (!cfg.SIEGE_SUPPLY_ENABLED) return null;
  const demand = Math.max(1, Math.floor(garrison * cfg.SUPPLY_PER_100_TROOPS / 100));
  return Math.max(1, Math.ceil(stock / demand));
}

/** resolveSiege の二条件を開城時の兵数と開城月末の在庫で照合。先に解囲された例には使わない。 */
export function surrenderCause(stock: number, months: number, garrison: number, army: number, cfg: ConfigValues) {
  if (![months, garrison, army].every(Number.isSafeInteger)) throw new Error('開城時の月数または兵数が不明です');
  const needed = Math.max(cfg.SIEGE_MONTHS, Math.floor(garrison * cfg.SIEGE_GARRISON_RATIO / Math.max(1, army)));
  const empty = cfg.SIEGE_SUPPLY_ENABLED === 1 && stock === 0;
  if (months >= needed) return empty ? 'both' : 'duration';
  if (empty) return 'stock';
  throw new Error('開城時の記録と開城条件が一致しません');
}

/** 籠城中の地域も別の作戦への補給元になり得る。月初の補給は攻囲開始の翌月から終了月まで。 */
export function sentToFront(upkeep: Upkeep[], region: string, start: number, end: number) {
  return upkeep.filter(e => e.origin === region && start < e.month && e.month <= end)
    .reduce((total, e) => total + e.fromOrigin, 0);
}

function sieges(run: Run, cfg: ConfigValues, upkeep: Upkeep[]) {
  const starts = run.chronicle.filter(e => e.kind === 'battle' && e.outcome.objective_outcome === 'besieged');
  return starts.map(start => {
    const { campaign_id: id, region_id: region, month_index: first } = start;
    if (!id || !region) throw new Error('攻囲開始の作戦または地域が不明です');
    let end = first;
    let state = run.timeline.getStateAtMonth(end);
    const initial = state.regions[region];
    while (end < run.last && state.campaigns[id]?.phase === 'besieging') {
      state = run.timeline.getStateAtMonth(++end);
    }
    const events = run.chronicle.filter(e => e.month_index === end && e.region_id === region);
    const surrender = events.find(e => e.campaign_id === id && e.kind === 'siege_surrendered');
    const lifted = events.some(e => e.campaign_id === id && e.kind === 'siege_lifted');
    const retreat = events.find(e => e.campaign_id === id && e.kind === 'retreat');
    const change = events.find(e => e.kind === 'control_changed');
    const stock = state.regions[region].supply_stock;
    const censored = state.campaigns[id]?.phase === 'besieging';
    const cause = surrender ? surrenderCause(stock, Number(surrender.outcome.months),
      Number(surrender.pre_state_ref.garrison), Number(surrender.pre_state_ref.attacker_troops), cfg) : null;
    return {
      id, region, attacker: start.roles.attacker, start: monthLabel(first),
      garrison: initial.garrison, stock: initial.supply_stock,
      stockMonths: stockMonths(initial.supply_stock, initial.garrison, cfg),
      lastObserved: monthLabel(end), elapsed: end - first, finalStock: stock,
      sentToFront: sentToFront(upkeep, region, first, end),
      exit: censored ? 'censored' : surrender ? 'surrender' : change ? 'control_changed'
        : lifted ? 'lifted' : retreat ? 'retreat' : 'other',
      cause,
    };
  });
}

export function main(args: string[]) {
  if (args.length > 1) throw new Error('usage: measure-siege-stock.ts [設定JSON]');
  const upkeep: Upkeep[] = [];
  const { run, rows, config, facts, assignments } = scoreNationalPoint({ ...configOverrides(args[0] ?? '{}') }, engine => {
    engine.ctx.economyProbe = event => { if (event.kind === 'upkeep') upkeep.push(event); };
  });
  const spine = rows.map(({ id, status, month }) => ({ id, status, month: month === null ? null : monthLabel(month) }));
  console.log(JSON.stringify({
    rule: RULE_VERSION, config, spine,
    trace: Object.keys(assignments).filter(id => assignments[id].passed),
    facts: Object.keys(facts).filter(id => facts[id]),
    sieges: sieges(run, new IncidentConfig(config), upkeep),
  }, null, 2));
}
