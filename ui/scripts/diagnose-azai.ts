/** Issue #105: 振幅0・介入なしの北近江の反実仮想。 */
import { execFile, spawnSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { worlds } from '../src/data/worlds.ts';
import { canonicalStateHash, monthIndex, RULE_VERSION, type IncidentEngine, type State } from '../src/engine/incident/index.ts';
import type { InvasionCandidate } from '../src/engine/incident/processes.ts';
import { invasionHistory, nonScheduled } from '../src/engine/integration/invasions.ts';
import { checkReferenceFacts } from '../src/engine/integration/referenceFacts.ts';
import { runWithNaming } from '../src/engine/integration/runner.ts';
import { monthLabel } from '../src/engine/integration/text.ts';
import { assignTargets } from '../src/engine/integration/trace.ts';
import { userPath } from './cli-common.ts';
import { renderNationalWorldline } from './worldline-record.ts';

const seeds = Array.from({ length: 20 }, (_, i) => i);
const first = monthIndex(1560, 5);
const last = monthIndex(1567, 12);
const months = Array.from({ length: last - first + 1 }, (_, i) => first + i);
const neighbors = new Set(['azai', 'asakura', 'rokkaku']);
const localRegions = new Set(['omi_north', 'omi_south', 'echizen']);
const key = (attacker: unknown, defender: unknown, target: unknown) => JSON.stringify([attacker, defender, target]);
const hash = (input: string | Buffer) => createHash('sha256').update(input).digest('hex');
const local = (attacker: unknown, defender: unknown, target: unknown) =>
  (neighbors.has(String(attacker)) && neighbors.has(String(defender))) || target === 'omi_north';

interface Level {
  id: string;
  apply?: (world: State) => unknown;
  cooldown?: { months: number; points: number };
}

const relationLevels: Level[] = ['R-alliance', 'R-war', 'R-both'].map((id) => ({
  id,
  apply(world) {
    const relations = [];
    if (id !== 'R-war') relations.push({ between: ['azai', 'asakura'], kind: 'alliance' });
    if (id !== 'R-alliance') relations.push({ between: ['azai', 'rokkaku'], kind: 'war' });
    world.relations.push(...relations);
    return { basis: 'model', relations };
  },
}));
const warLevels: Level[] = [12, 24].flatMap((months) => [10, 20].map((points) => ({
  id: `W-${months}-${points}`, cooldown: { months, points },
})));
const scopes = [
  ['azai', ['omi_north'], ['azai']],
  ['opponents', ['omi_south', 'echizen'], ['rokkaku', 'asakura']],
  ['template', ['omi_north', 'omi_south', 'echizen', 'wakasa'], ['azai', 'rokkaku', 'asakura', 'wakasa-takeda']],
] as const;
const resourceLevels: Level[] = scopes.flatMap(([scope, regions, factions]) =>
  (['garrison', 'mobilizable_troops', 'supply_stock', 'treasury_supply'] as const).flatMap((field) =>
    [80, 120].map((percent) => ({
      id: `S-${scope}-${field}-${percent}`,
      apply(world: State) {
        const table = field === 'treasury_supply' ? 'factions' : 'regions';
        const values = (field === 'treasury_supply' ? factions : regions).map((id) => {
          const entity = (field === 'treasury_supply' ? world.factions[id] : world.regions[id]) as unknown as Record<string, number>;
          const before = entity[field];
          const after = Math.floor(before * percent / 100);
          entity[field] = after;
          return { path: `${table}.${id}.${field}`, before, after };
        });
        return { basis: 'model', percent, values };
      },
    }))));

interface CampaignRecord {
  id: string;
  attacker: string;
  defender: string | null;
  target: string;
  launchMonth: number;
  endMonth: number | null;
  scheduled: boolean;
  repeatAfter: number | null;
}

function experiment(cooldown?: Level['cooldown'], observe = true) {
  const campaigns = new Map<string, CampaignRecord>();
  const latestEnd = new Map<string, number>();
  const candidates: (InvasionCandidate & { adjustment: number; repeatAfter: number | null })[] = [];
  const battlePower: { incident: string; attacker: number; defender: number }[] = [];
  let penalties = 0;
  let penalizedChoices = 0;
  let monthCandidates: typeof candidates = [];
  return {
    campaigns, candidates, battlePower,
    get penalties() { return penalties; },
    get penalizedChoices() { return penalizedChoices; },
    configureEngine(engine: IncidentEngine) {
      const { ctx } = engine;
      ctx.invasionProbe = (event, state) => {
        if (event.kind === 'battle_power' && observe) {
          battlePower.push({ incident: event.record.incident_id, attacker: event.atkPower, defender: event.defEff });
        }
        if (event.kind !== 'launch') return;
        const { record } = event;
        const target = record.region_id!;
        const region = state.regions[target];
        const attacker = String(record.roles.attacker);
        const defender = region.occupier ?? region.controller;
        const previous = latestEnd.get(key(attacker, defender, target));
        const campaign = {
          id: record.campaign_id!, attacker, defender, target, launchMonth: record.month_index, endMonth: null,
          scheduled: !nonScheduled(record), repeatAfter: previous === undefined ? null : record.month_index - previous,
        };
        campaigns.set(campaign.id, campaign);
        if (observe && !campaign.scheduled && monthCandidates.some((c) => c.month === campaign.launchMonth
          && c.attacker === attacker && c.target === target && c.origin === record.pre_state_ref.origin
          && c.adjustment < 0)) penalizedChoices++;
      };
      ctx.campaignEnded = (id, month) => {
        const campaign = campaigns.get(id);
        if (!campaign || campaign.endMonth !== null) return;
        campaign.endMonth = month;
        if (!campaign.scheduled) latestEnd.set(key(campaign.attacker, campaign.defender, campaign.target), month);
      };
      ctx.invasionScore = (candidate) => {
        const previous = latestEnd.get(key(candidate.attacker, candidate.defender, candidate.target));
        const repeatAfter = previous === undefined ? null : candidate.month - previous;
        const adjustment = cooldown && repeatAfter !== null && repeatAfter >= 0 && repeatAfter <= cooldown.months
          ? -cooldown.points : 0;
        if (observe) {
          const row = { ...candidate, repeatAfter, adjustment };
          if (monthCandidates[0]?.month !== candidate.month) monthCandidates = [];
          monthCandidates.push(row);
          if (adjustment) penalties++;
          if (local(candidate.attacker, candidate.defender, candidate.target)) candidates.push(row);
        }
        return adjustment;
      };
    },
  };
}

const def = worlds().national_1560;

function measure(levels: Level[], out: string) {
  const id = levels.map((level) => level.id).join('+') || 'B';
  const dir = join(out, id);
  mkdirSync(dir, { recursive: true });
  const world = structuredClone(def.world);
  const changes = levels.map(({ id, apply, cooldown }) => ({ id, input: apply?.(world), cooldown }));
  const cooldown = levels.find((level) => level.cooldown)?.cooldown;
  const write = (file: string, data: unknown) => writeFileSync(join(dir, file), JSON.stringify(data) + '\n');
  const inputs = {
    world: hash(JSON.stringify(world)), reference: hash(JSON.stringify(def.reference)),
    registry: hash(JSON.stringify(def.registry)), trace: hash(JSON.stringify(def.traceTargets)),
  };
  const meta = { baseline: 'cbdea5f0f54c87a3038c9e75a89bb71f7136a3ab', ruleVersion: RULE_VERSION,
    registryVersion: def.registry.registry_version, changes, inputs, amplitude: 0, seeds, period: { ...world.period, end: [1567, 12] } };
  write('inputs.json', meta);
  const outRuns = [];
  const runs = [];
  for (const worldSeed of seeds) {
    const probe = experiment(cooldown);
    const verify = worldSeed === 0;
    const options = { worldSeed, registry: def.registry, catchInvariantErrors: true, captureStateHashes: verify };
    const run = runWithNaming(world, {
      ...options, end: last, configureEngine: probe.configureEngine, captureEveryMonth: true,
    });
    assert.equal(run.abortedOnInvariantViolation, false, `${id}/${worldSeed} aborted`);
    assert.deepEqual(Object.keys(run.seriesStates).map(Number), months);
    if (verify) {
      const control = runWithNaming(world, {
        ...options, end: last, configureEngine: cooldown ? experiment(cooldown, false).configureEngine : undefined,
      });
      assert.deepEqual(run.stateHashes, control.stateHashes);
      assert.deepEqual(run.state, control.state);
      assert.deepEqual(run.chronicle, control.chronicle);
      assert.deepEqual(run.decisionLog, control.decisionLog);
      assert.deepEqual(run.rngCounters, control.rngCounters);
    }
    assert.deepEqual(run.rngCounters, {}, `${id}/${worldSeed}: amplitude zero consumed randomness`);
    const relations = months.map((month) => run.timeline.getStateAtMonth(month).relations.filter(
      (relation) => relation.between.some((faction) => neighbors.has(faction))));
    const monthly = months.map((month) => {
      const state = run.timeline.getStateAtMonth(month);
      if (cooldown && verify) assert.equal(canonicalStateHash(state), run.stateHashes[month - first]);
      const { occupier, occupying_campaign_id } = state.regions.omi_north;
      const { controller } = run.seriesStates[month].regions.omi_north;
      assert.equal(controller, state.regions.omi_north.controller);
      return { seed: worldSeed, month: monthLabel(month), controller, occupier, occupying_campaign_id };
    });
    const firstLoss = monthly.findIndex((row) => row.controller !== 'azai');
    const campaigns = [...probe.campaigns.values()];
    for (const campaign of campaigns) {
      if (campaign.endMonth !== null) assert.ok(campaign.endMonth >= campaign.launchMonth);
    }
    const history = invasionHistory(run.chronicle, 12);
    const battles = run.chronicle.filter((i) => i.kind === 'battle');
    const fought = new Set(battles.filter((i) => Number(i.pre_state_ref.defender_troops) > 0).map((i) => i.campaign_id));
    const encountered = new Set(battles.map((i) => i.campaign_id));
    const frequency: Record<string, Record<string, number>> = {};
    const count = (group: string, metric: string) => {
      const bucket = frequency[group] ??= {};
      bucket[metric] = (bucket[metric] ?? 0) + 1;
    };
    for (const c of campaigns) {
      for (const group of ['national', key(c.attacker, c.defender, c.target)]) {
        const type = c.scheduled ? 'scheduled' : 'unscheduled';
        count(group, type);
        if (!c.scheduled && c.repeatAfter !== null && c.repeatAfter <= 12) count(group, 'endRepeat12');
        if (!c.scheduled && c.repeatAfter !== null && c.repeatAfter <= 24) count(group, 'endRepeat24');
        if (fought.has(c.id)) count(group, `${type}_fought`);
        else count(group, encountered.has(c.id) ? `${type}_unguardedOnly` : `${type}_noEncounter`);
      }
    }
    for (const battle of battles) {
      const metric = Number(battle.pre_state_ref.defender_troops) > 0 ? 'battles' : 'unguarded';
      count('national', metric);
      count(key(battle.roles.attacker, battle.roles.defender, battle.region_id), metric);
    }
    for (const repeat of history.repeats) {
      const [attacker, target, defender] = JSON.parse(repeat.key);
      count('national', 'battleRepeat12');
      count(key(attacker, defender, target), 'battleRepeat12');
    }
    const byId = new Map(run.chronicle.map((i) => [i.incident_id, i]));
    const relevant = new Set(campaigns.filter((c) => local(c.attacker, c.defender, c.target)).map((c) => c.id));
    const events = new Set(run.chronicle.filter((i) => relevant.has(i.campaign_id!)
      || localRegions.has(i.region_id!) || Object.values(i.roles).flat().some((v) => neighbors.has(String(v)))));
    for (const i of events) for (const cause of i.causal_links) {
      const parent = byId.get(cause);
      if (parent) events.add(parent);
    }
    const decisions = run.decisionLog.map(({ month_index, factions }) =>
      ({ month: month_index, factions: factions.filter((f) => neighbors.has(f.faction) || f.target === 'omi_north') }));
    const actions = months.map((month, index) => [
      decisions[index].factions.map(({ faction, reason, target, origin }) => [faction, reason, target, origin]),
      probe.candidates.filter((c) => c.month === month).map(({ attacker, defender, target, origin }) => [attacker, defender, target, origin]),
      campaigns.filter((c) => c.launchMonth === month && local(c.attacker, c.defender, c.target))
        .map(({ attacker, defender, target, scheduled }) => [attacker, defender, target, scheduled]),
    ]);
    const traces = Object.fromEntries(Object.entries(assignTargets(run, def.traceTargets)).map(([k, v]) => [k, v.passed]));
    const referenceMonths = new Set<number>();
    const facts = checkReferenceFacts(run.chronicle, def.reference, (month) => {
      referenceMonths.add(month);
      return run.timeline.getStateAtMonth(month);
    });
    // 以降の世界線生成では参照事実が要求した復元月だけを使う。
    for (const month of run.timeline.keyframes.keys()) {
      if (!referenceMonths.has(month)) run.timeline.keyframes.delete(month);
    }
    write(`seed-${worldSeed}.json`, { monthly, campaigns, candidates: probe.candidates, decisions,
      events: run.chronicle.filter((i) => events.has(i)), battlePower: probe.battlePower,
      frequency, penalties: probe.penalties, penalizedLaunches: probe.penalizedChoices, traces, facts, relations });
    outRuns.push({ seed: worldSeed, monthly, firstLoss, final: monthly.at(-1)!.controller,
      held: monthly.filter((row) => row.controller === 'azai').length,
      regained: monthly.filter((row, i) => i > 0 && row.controller === 'azai' && monthly[i - 1].controller !== 'azai').map((row) => row.month),
      actions, frequency, penalties: probe.penalties, penalizedLaunches: probe.penalizedChoices, traces, facts });
    runs.push(run);
  }
  const monthly = outRuns.flatMap((run) => run.monthly);
  assert.equal(monthly.length, 1840);
  assert.equal(new Set(monthly.map(({ seed, month }) => `${seed}/${month}`)).size, 1840);
  write('monthly.json', monthly);
  writeFileSync(join(dir, 'worldline.md'), renderNationalWorldline({ ...def, world }, runs,
    levels.length ? Object.entries({ ...inputs, experiment: hash(JSON.stringify(meta)) }) : []));
  return { id, runs: outRuns };
}

type Measurement = ReturnType<typeof measure>;
const loss = (index: number) => index < 0 ? months.length : index;
const median = (xs: number[]) => {
  const ys = [...xs].sort((a, b) => a - b);
  return (ys[Math.floor((ys.length - 1) / 2)] + ys[Math.floor(ys.length / 2)]) / 2;
};

function compare(result: Measurement, baseline: Measurement) {
  const perSeed = result.runs.map((run, i) => {
    const base = baseline.runs[i];
    const firstDifference = run.actions.findIndex((value, j) => JSON.stringify(value) !== JSON.stringify(base.actions[j]));
    return { seed: run.seed, held: run.held, heldDelta: run.held - base.held, final: run.final,
      firstLoss: run.firstLoss < 0 ? null : monthLabel(months[run.firstLoss]),
      lossDelta: loss(run.firstLoss) - loss(base.firstLoss), regained: run.regained,
      firstDifference: firstDifference < 0 ? null : monthLabel(months[firstDifference]),
      beforeLoss: firstDifference >= 0 && firstDifference < loss(base.firstLoss) };
  });
  const training = perSeed.slice(0, 10);
  const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);
  const national = Object.fromEntries([...new Set(result.runs.flatMap((r) => Object.keys(r.frequency.national ?? {})))]
    .map((metric) => [metric, sum(result.runs.map((run) => run.frequency.national?.[metric] ?? 0))]));
  const lossDistribution = Object.fromEntries([...new Set(perSeed.map((r) => r.firstLoss))].map((month) =>
    [month ?? 'none', perSeed.filter((r) => r.firstLoss === month).length]));
  return { id: result.id, lossDistribution, medianHeld: median(perSeed.map((r) => r.held)), finalAzai: perSeed.filter((r) => r.final === 'azai').length,
    later: perSeed.filter((r) => r.lossDelta > 0).length, earlier: perSeed.filter((r) => r.lossDelta < 0).length,
    trainingChanged: training.filter((r) => r.beforeLoss).length, trainingDelta: sum(training.map((r) => r.heldDelta)),
    penalties: sum(result.runs.map((r) => r.penalties)), penalizedLaunches: sum(result.runs.map((r) => r.penalizedLaunches)),
    national, perSeed };
}

const levelById = new Map([...relationLevels, ...warLevels, ...resourceLevels].map((level) => [level.id, level]));
const execute = promisify(execFile);

export async function main([destination, workerCase]: string[]) {
  if (!destination) throw Error('usage: node scripts/run-ts.mjs scripts/diagnose-azai.ts <output directory>');
  const out = userPath(destination);
  if (workerCase) {
    const levels = workerCase === 'B' ? [] : workerCase.split('+').map((id) => {
      const level = levelById.get(id);
      if (!level) throw Error(`unknown level: ${id}`);
      return level;
    });
    const result = measure(levels, out);
    writeFileSync(join(out, workerCase, 'measurement.json'), JSON.stringify(result));
    return;
  }

  const cases = [...levelById.values()];
  const runCase = async (id: string): Promise<Measurement> => {
    await execute(process.execPath, [process.argv[1], process.argv[2], out, id]);
    return JSON.parse(readFileSync(join(out, id, 'measurement.json'), 'utf8')) as Measurement;
  };
  const baseline = await runCase('B');
  assert.equal(baseline.runs[0].firstLoss, months.indexOf(monthIndex(1563, 6)));
  assert.ok(baseline.runs.every((r) => r.final === 'asakura'));
  const summarize = (variant: Measurement) => {
    const dir = join(out, variant.id);
    const result = spawnSync('git', ['diff', '--no-index', '--no-color',
      join(out, 'B', 'worldline.md'), join(dir, 'worldline.md')], { encoding: 'utf8' });
    if (result.status !== 0 && result.status !== 1) throw Error(result.error?.message ?? result.stderr);
    writeFileSync(join(dir, 'worldline.diff'), result.stdout);
    const summary = compare(variant, baseline);
    console.log(variant.id, summary.medianHeld, summary.finalAzai, summary.trainingChanged);
    return summary;
  };
  const measureCases = async (ids: string[]) => {
    const results = new Map<string, ReturnType<typeof compare>>();
    const queue = [...ids];
    await Promise.all(Array.from({ length: Math.min(3, queue.length) }, async () => {
      for (let id = queue.shift(); id !== undefined; id = queue.shift()) {
        results.set(id, summarize(await runCase(id)));
      }
    }));
    return ids.map((id) => results.get(id)!);
  };
  const singles = await measureCases(cases.map(({ id }) => id));
  const groups = [relationLevels, warLevels, resourceLevels];
  const selected = groups.flatMap((levels) => {
    const group = singles.filter(({ id }) => levels.some((level) => level.id === id));
    return group.filter((summary) => summary.trainingChanged >= 5).sort((a, b) =>
      b.trainingDelta - a.trainingDelta || b.trainingChanged - a.trainingChanged).slice(0, 1);
  });
  const interactions = selected.flatMap((a, i) => selected.slice(i + 1).map((b) => [a, b]));
  if (selected.length === 3) interactions.push(selected);
  const variants = await measureCases(interactions.map((levels) => levels.map(({ id }) => id).join('+')));
  const combined = variants.map((summary, index) => ({
    id: summary.id,
    heldResidual: summary.perSeed.map(({ heldDelta }, i) =>
      heldDelta - interactions[index].reduce((sum, { perSeed }) => sum + perSeed[i].heldDelta, 0)),
    lossResidual: summary.perSeed.map(({ lossDelta }, i) =>
      lossDelta - interactions[index].reduce((sum, { perSeed }) => sum + perSeed[i].lossDelta, 0)),
  }));
  const summaries = [compare(baseline, baseline), ...singles, ...variants];
  writeFileSync(join(out, 'summary.json'), JSON.stringify({ summaries, combined }, null, 2) + '\n');
}
