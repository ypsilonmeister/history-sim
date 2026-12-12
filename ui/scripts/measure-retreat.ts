/**
 * Issue #71 戦争コア Step 2（§11-35、機構C）の計測: 攻撃側の敗軍の指揮官について、
 * 補正前の戦死危険度・掌握限度・share を合戦ごとに出し、統率帯別に「補正で閾値を下回る」件数を数える。
 *
 *   node scripts/run-ts.mjs scripts/measure-retreat.ts [--world <json>] [--seeds 0:1] [--amplitude 0] [--config '{"ORDERLY_RETREAT_PERCENT":90}'] [--rows]
 *
 * 危険度は揺らぎを足す前の値。振幅>0 の走行では戦死の判定が揺らぎを含むので、件数は目安である。
 * 守備側の指揮官は、この計測では数えない（イベントが攻撃側だけを出す）。
 */
import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { IncidentConfig, IncidentEngine, type State } from '../src/engine/incident/index.ts';
import { toIndex } from '../src/engine/integration/runner.ts';
import { intList } from './cli-common.ts';

const bandOf = (leadership: number) => (leadership < 40 ? '〜39' : leadership < 70 ? '40–69' : '70–');

export function main(argv: string[]) {
  const { values } = parseArgs({
    args: argv,
    options: {
      world: { type: 'string' }, seeds: { type: 'string', default: '0:1' }, amplitude: { type: 'string', default: '0' },
      config: { type: 'string', default: '{}' }, rows: { type: 'boolean' },
    },
  });
  const world = JSON.parse(readFileSync(values.world ?? new URL('../../data/national/world_1560.json', import.meta.url), 'utf8')) as State;
  const config = new IncidentConfig(JSON.parse(values.config!));
  const threshold = config.COMMANDER_DEATH_RISK;
  const bands: Record<string, { losers: number; deathsBefore: number; deathsAfter: number; saved: number }> = {};
  const rows: unknown[] = [];
  for (const seed of intList(values.seeds!)) {
    const engine = new IncidentEngine(structuredClone(world), { worldSeed: seed, amplitude: Number(values.amplitude), config });
    const pending: Record<string, { month: number; campaign: string; initial: number; lost: number; leadership: number;
      limit: number; share: number; before: number; after: number; region: string }> = {};
    engine.ctx.resourceProbe = (event, state) => {
      if (event.kind !== 'battle_resources') return;
      const limit = event.attackerLeadership * config.COMMAND_TROOPS_PER_LEADERSHIP;
      pending[event.campaign] = {
        month: engine.ctx.month_index, campaign: event.campaign, initial: event.attackerInitial, lost: event.attackerLosses,
        leadership: event.attackerLeadership, limit, share: Math.min(100, Math.floor(limit * 100 / event.attackerInitial)),
        before: event.attackerRiskUncorrected, after: event.attackerRisk, region: event.rid,
      };
      void state;
    };
    for (let month = toIndex(world.period.start); month <= toIndex(world.period.end); month++) engine.stepMonth(month);
    for (const incident of engine.chronicle) {
      if (incident.kind !== 'battle' || incident.outcome.battle_outcome !== 'defender_victory') continue;
      const row = incident.campaign_id ? pending[incident.campaign_id] : undefined;
      if (!row) continue;
      const band = (bands[bandOf(row.leadership)] ??= { losers: 0, deathsBefore: 0, deathsAfter: 0, saved: 0 });
      band.losers++;
      if (row.before >= threshold) band.deathsBefore++;
      if (row.after >= threshold) band.deathsAfter++;
      if (row.before >= threshold && row.after < threshold) band.saved++;
      if (values.rows && (row.before >= threshold - 100)) rows.push({ seed, ...row, threshold });
    }
  }
  console.log(JSON.stringify({ config: JSON.parse(values.config!), amplitude: Number(values.amplitude), threshold, bands, rows }));
}
