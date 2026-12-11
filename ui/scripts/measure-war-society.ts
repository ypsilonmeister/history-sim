/** Issue #98 の V3 計測。各行は1走。生ログを追記し、月の途中で停止した走も記録する。 */
import { strict as assert } from 'node:assert';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { worlds } from '../src/data/worlds.ts';
import { IncidentConfig } from '../src/engine/incident/index.ts';
import type { CapacityProbeEvent, EconomyProbeEvent } from '../src/engine/incident/processes.ts';
import { RULE_VERSION } from '../src/engine/incident/rng.ts';
import { checkpointScores, matchReferenceFacts } from '../src/engine/integration/referenceFacts.ts';
import { assignTargets } from '../src/engine/integration/trace.ts';
import { runWithNaming, type RunOptions } from '../src/engine/integration/runner.ts';
import { START } from '../src/test-fixtures/twoSides.ts';
import { recoveryWorld, REPEATED_DAMAGE_RESET, resetRecoveryFront } from '../src/test-fixtures/warSociety.ts';
import { inputHashes, intList, readJson, userPath } from './cli-common.ts';
import { RecoveryHistory } from './war-society-recovery.ts';

type RegionalSnapshot = Record<string, [number, number, string | null, string | null]>;

export function main(argv: string[]): void {
  const { values } = parseArgs({ args: argv, options: {
    config: { type: 'string' }, out: { type: 'string' },
    scenario: { type: 'string' }, seeds: { type: 'string', default: '0:20' },
    amplitudes: { type: 'string', default: '0,10,20,40' },
    'verify-probes': { type: 'boolean' },
  } });
  assert(values.config && values.out);
  const scenario = values.scenario;
  assert(scenario === 'national' || scenario === 'V1.12' || scenario === 'V1.13');
  const repeated = scenario === 'V1.13';
  const national = worlds().national_1560;
  const world = scenario === 'national' ? national.world
    : recoveryWorld(repeated ? [START, START + 5] : [START], repeated ? 42 : 21);
  const reset = repeated ? { month: START + 5, regions: REPEATED_DAMAGE_RESET } : null;
  const configPath = userPath(values.config);
  const config = new IncidentConfig(readJson(configPath));
  const out = userPath(values.out);
  const commit = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  const inputs_sha256 = {
    ...inputHashes({ config: configPath }),
    scenario: createHash('sha256').update(JSON.stringify({ world, reset })).digest('hex'),
  };
  writeFileSync(out, '');
  for (const amplitude of intList(values.amplitudes!)) {
    for (const worldSeed of intList(values.seeds!)) {
      const economy: (EconomyProbeEvent & { net?: number; shortfall?: number; carriedUsed?: number })[] = [];
      const capacity: CapacityProbeEvent[] = [];
      const months: { month: number; opening: RegionalSnapshot; closing: RegionalSnapshot }[] = [];
      const campaignEnds: Record<string, number> = {};
      const recovery = Object.fromEntries(Object.entries(world.regions)
        .map(([rid, r]) => [rid, new RecoveryHistory(r.devastation)]));
      const options: RunOptions = {
        config, worldSeed, amplitude, registry: scenario === 'national' ? national.registry : null,
        enableNaming: scenario === 'national', catchInvariantErrors: true,
        captureStateHashes: values['verify-probes'] ?? false,
      };
      const configure = (observe: boolean): NonNullable<RunOptions['configureEngine']> => engine => {
        if (observe) {
          engine.ctx.campaignEnded = (id, month) => { campaignEnds[id] = month; };
          engine.ctx.economyProbe = event => {
            if (event.kind === 'production') assert.equal(event.amount, event.regionShare + event.treasuryShare);
            if (event.kind === 'recovery') recovery[event.rid].change(event.month, event.before, event.after);
            if (event.kind === 'upkeep') {
              const net = event.foraged - event.lost;
              const shortfall = Math.max(0, event.need - net - engine.state.campaigns[event.cid].supply_carried);
              assert.equal(event.exhausted, shortfall > 0);
              economy.push({ ...event, net, shortfall,
                carriedUsed: event.need - net - event.fromOrigin - event.fromTreasury - shortfall });
            } else economy.push(event);
          };
          engine.ctx.capacityProbe = event => capacity.push(event);
        }
        const step = engine.stepMonth.bind(engine);
        engine.stepMonth = month => {
          if (month === reset?.month) resetRecoveryFront(engine.state);
          const before = engine.chronicle.length;
          const stocks = (): RegionalSnapshot => Object.fromEntries(Object.entries(engine.state.regions)
            .map(([rid, r]) => [rid, [r.supply_stock, r.devastation, r.controller, r.occupier]]));
          const opening = observe ? stocks() : null;
          step(month);
          if (opening === null) return;
          for (const event of engine.chronicle.slice(before)) {
            for (const diff of event.state_diffs) {
              const rid = /^regions\.(.+)\.devastation$/.exec(diff.path)?.[1];
              if (rid && Number(diff.after) > Number(diff.before)) {
                recovery[rid].change(month, Number(diff.before), Number(diff.after));
              }
            }
          }
          for (const [rid, r] of Object.entries(engine.state.regions)) recovery[rid].monthEnd(month, r.devastation);
          months.push({ month, opening, closing: stocks() });
        };
      };
      const run = runWithNaming(world, { ...options, configureEngine: configure(true) });
      if (values['verify-probes']) {
        const plain = runWithNaming(world, { ...options, configureEngine: configure(false) });
        for (const key of ['state', 'stateHashes', 'chronicle', 'rngCounters', 'decisionLog'] as const) {
          assert.deepEqual(run[key], plain[key]);
        }
      }
      const through = months.at(-1)?.month ?? run.first - 1;
      const devastation = Object.fromEntries(Object.entries(recovery).map(([rid, history]) => [rid, history.report(through)]));
      const campaigns = Object.fromEntries(Object.entries(run.state.campaigns).map(([id, campaign]) => {
        const events = run.chronicle.filter(event => event.campaign_id === id);
        return [id, { ...campaign, observedMonths: (campaignEnds[id] ?? through) - campaign.launch_month + 1,
          occupied: events.some(event => event.state_diffs.some(diff => diff.path.endsWith('.phase') && diff.after === 'occupying')),
          events }];
      }));
      const scoring = scenario === 'national' && !run.abortedOnInvariantViolation ? {
        trace: Object.fromEntries(Object.entries(assignTargets(run, national.traceTargets)).map(([id, assignment]) => {
          const ids = new Set(assignment.incident_ids);
          return [id, { ...assignment, months: run.chronicle.filter(event => ids.has(event.incident_id))
            .map(event => event.month_index) }];
        })),
        facts: Object.fromEntries(Object.entries(matchReferenceFacts(run.chronicle, national.reference,
          month => run.timeline.getStateAtMonth(month))).map(([id, hits]) => [id, {
          passed: hits.length > 0, months: hits.map(event => event.month_index),
        }])),
        checkpoints: checkpointScores(run.chronicle, run.seriesStates, national.reference),
      } : null;
      appendFileSync(out, JSON.stringify({
        scenario, amplitude, seed: worldSeed, commit, rule_version: RULE_VERSION,
        config, inputs_sha256, reset, aborted: run.abortedOnInvariantViolation, violations: run.invariantViolations,
        scoring, through, months, economy, capacity, devastation, campaigns, decisionLog: run.decisionLog,
      }) + '\n');
    }
  }
}
