/**
 * 人物・ルール変更の因果監査 CLI（Issue #380）。
 * 侵攻判断乱数（purpose='decision'）について、現行 / 基準実抽選再生 / 月固定 の 3 方式で
 * 地域月支配差・共通キー不一致・背骨合否を比較する。
 *
 * 例:
 *   node scripts/run-ts.mjs scripts/audit-decision-rng.ts --remove-person ozaki-no-tsubone --seeds 7 --amplitude 20 --layer-c 0
 *   node scripts/run-ts.mjs scripts/audit-decision-rng.ts --config '{"SIEGE_GARRISON_RATIO":2}' --seeds 0..4 --amplitude 20 --layer-c 1
 */
import { parseArgs } from 'node:util';
import { worlds } from '../src/data/worlds.ts';
import { IncidentConfig, type ConfigValues, type State } from '../src/engine/incident/index.ts';
import {
  compareDecisionAudit,
  createDecisionRngAuditHook,
  type DecisionRngAuditMode,
} from '../src/engine/integration/decisionRngAudit.ts';
import { checkReferenceFacts } from '../src/engine/integration/referenceFacts.ts';
import { runWithNaming } from '../src/engine/integration/runner.ts';
import { assignTargets } from '../src/engine/integration/trace.ts';
import { observe } from '../src/spine/observe.ts';
import { score } from '../src/spine/score.ts';
import { configOverrides } from './cli-common.ts';

function parseSeeds(spec: string): number[] {
  const out: number[] = [];
  for (const part of spec.split(',').map((s) => s.trim()).filter(Boolean)) {
    const range = part.match(/^(\d+)\.\.(\d+)$/);
    if (range) {
      const a = Number(range[1]);
      const b = Number(range[2]);
      for (let s = a; s <= b; s++) out.push(s);
    } else {
      const n = Number(part);
      if (!Number.isSafeInteger(n) || n < 0) throw new Error(`Invalid seed: ${part}`);
      out.push(n);
    }
  }
  return out;
}

function spineCounts(run: ReturnType<typeof runWithNaming>, w: ReturnType<typeof worlds>['national_1560']) {
  const facts = checkReferenceFacts(run.chronicle, w.reference, (m) => run.timeline.getStateAtMonth(m));
  const obs = observe(run, assignTargets(run, w.traceTargets), facts, w.traceTargets);
  const sc = score(obs);
  const passed = sc.rows.filter((r) => r.status === '合格（発生）').length;
  const reqPassed = sc.rows.filter((r) => r.required && r.status === '合格（発生）').length;
  const reqTotal = sc.rows.filter((r) => r.required).length;
  return `${passed}/${sc.rows.length}(${reqPassed}/${reqTotal})`;
}

function runOne(
  world: State,
  w: ReturnType<typeof worlds>['national_1560'],
  mode: DecisionRngAuditMode,
  seed: number,
  amplitude: number,
  layerC: boolean,
  overrides: Partial<ConfigValues>,
  baselineValues?: ReadonlyMap<string, number>,
) {
  const audit = createDecisionRngAuditHook(mode, seed, baselineValues);
  const run = runWithNaming(world, {
    registry: w.registry,
    worldSeed: seed,
    amplitude,
    captureEveryMonth: true,
    config: new IncidentConfig({
      ...overrides,
      PROVISIONAL_VACANCY_CLOSED: layerC ? 1 : 0,
      ROUTE_PASSAGE_ENABLED: 0,
    }),
    configureEngine: (engine) => {
      engine.ctx.rngRollHook = audit.hook;
    },
  });
  return { run, audit };
}

export function main(args: string[]) {
  const { values } = parseArgs({
    args,
    options: {
      config: { type: 'string', default: '{}' },
      'remove-person': { type: 'string', multiple: true },
      seeds: { type: 'string', default: '0..4' },
      amplitude: { type: 'string', default: '20' },
      'layer-c': { type: 'string', default: '1' },
      modes: { type: 'string', default: 'current,baseline-replay,month-fixed' },
    },
  });

  const overrides = configOverrides(values.config);
  const removePersons = values['remove-person'] ?? [];
  const seeds = parseSeeds(values.seeds);
  const amplitude = Number(values.amplitude);
  const layerCList = values['layer-c'] === 'both' ? [true, false] : [values['layer-c'] !== '0'];
  const modes = values.modes.split(',').map((s) => s.trim()).filter(Boolean) as DecisionRngAuditMode[];

  const w = worlds().national_1560;
  const regionIds = Object.keys(w.world.regions);
  const targetWorld = structuredClone(w.world);
  for (const pid of removePersons) {
    if (!Object.hasOwn(targetWorld.persons, pid)) throw new Error(`Unknown person id: ${pid}`);
    delete targetWorld.persons[pid];
  }

  console.log('| Seed | LayerC | Mode | RegMoDiff | EndDiff | CommonKey(Mis) | Fallback | Spine Base -> Target |');
  console.log('|---:|:---:|---|---:|---:|---|---:|---|');

  for (const layerC of layerCList) {
    for (const seed of seeds) {
      const baseCur = (modes.includes('current') || modes.includes('baseline-replay'))
        ? runOne(w.world, w, 'current', seed, amplitude, layerC, {})
        : null;
      const baseFix = modes.includes('month-fixed')
        ? runOne(w.world, w, 'month-fixed', seed, amplitude, layerC, {})
        : null;

      for (const mode of modes) {
        const base = mode === 'month-fixed' ? baseFix! : baseCur!;
        const target = runOne(
          targetWorld, w, mode, seed, amplitude, layerC, overrides,
          mode === 'baseline-replay' ? base.audit.values : undefined,
        );
        const cmp = compareDecisionAudit(base.run, target.run, base.audit, target.audit, regionIds);
        const spBase = spineCounts(base.run, w);
        const spTarget = spineCounts(target.run, w);
        console.log(
          `| ${seed} | ${layerC ? 'ON' : 'OFF'} | ${mode} | ${cmp.regionMonthDiffs} | ${cmp.endMonthDiffs} | ${cmp.commonDecisionKeys}(${cmp.commonKeyMismatches}) | ${cmp.fallbackKeys} | ${spBase} -> ${spTarget} |`,
        );
      }
    }
  }
}
