/**
 * 手入れ0（振幅0・介入なし）の全国版を実行し、docs/worldline/ の世界線レコードを書く。
 * 使い方: npm run worldline [-- --out <path>] [--check]
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { localizeDeviation, worlds } from '../src/data/worlds.ts';
import { historyDeviations } from '../src/engine/integration/digest.ts';
import { runWithNaming } from '../src/engine/integration/runner.ts';
import { worldlineRecord } from '../src/engine/integration/worldline.ts';
import { controlReversalDiagnostics, formatControlReversals } from '../src/spine/controlReversals.ts';
import { checkReferenceFacts } from '../src/engine/integration/referenceFacts.ts';
import { assignTargets } from '../src/engine/integration/trace.ts';
import { observe } from '../src/spine/observe.ts';
import { score } from '../src/spine/score.ts';
import { userPath } from './cli-common.ts';

const WORLD_ID = 'national_1560';
// 条件を固定してこそ差分が意味を持つので、シードと振幅は引数にしない
const MAIN_SEED = 0;
const SEEDS = Array.from({ length: 20 }, (_, i) => i);

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const DEFAULT_OUT = join(ROOT, `docs/worldline/${WORLD_ID}.md`);

export function runAmplitudeZeroSeeds<T extends { rngCounters: Record<string, number> }>(
  seedIds: readonly number[],
  mainSeed: number,
  runSeed: (worldSeed: number) => T,
): T[] {
  const main = runSeed(mainSeed);
  // 振幅 0 は乱数を引かないためシードに依らない（Issue #162）。乱数が引かれていた場合は全シードを実行する
  if (Object.keys(main.rngCounters).length === 0) return seedIds.map(() => main);
  return seedIds.map((seed) => (seed === mainSeed ? main : runSeed(seed)));
}

function renderNationalWorldline(): string {
  const def = worlds()[WORLD_ID];
  const seeds = runAmplitudeZeroSeeds(SEEDS, MAIN_SEED, (worldSeed) =>
    runWithNaming(def.world, { worldSeed, amplitude: 0, registry: def.registry, captureStateHashes: false }));
  const main = seeds[SEEDS.indexOf(MAIN_SEED)];
  const record = worldlineRecord({
    worldId: def.id, worldLabel: def.label, world: def.world, reference: def.reference,
    registry: def.registry, targets: def.traceTargets, factLabels: def.factLabels,
    main, mainSeed: MAIN_SEED, seeds, seedIds: SEEDS,
    deviations: historyDeviations(main, def.reference, def.registry, def.traceTargets)
      .map((d) => localizeDeviation(d, def.factLabels)),
  });
  // 追加走行はしない。主シードを背骨でも観測し、実際のN3b警告と照合する。
  const facts = checkReferenceFacts(main.chronicle, def.reference, month => main.timeline.getStateAtMonth(month));
  const observation = observe(main, assignTargets(main, def.traceTargets), facts, def.traceTargets);
  const signals = score(observation).rows.flatMap(r => r.signals);
  const diagnostics = controlReversalDiagnostics(observation, Object.keys(def.world.regions), signals);
  return record + '\n' + [`## 全国の支配往復（シード${MAIN_SEED}、採点外）`, '', ...formatControlReversals(diagnostics)].join('\n');
}

export function main(argv: string[]): void {
  const { values } = parseArgs({ args: argv, options: { out: { type: 'string' }, check: { type: 'boolean' } } });
  const out = values.out === undefined ? DEFAULT_OUT : userPath(values.out);
  const record = renderNationalWorldline();
  if (!values.check) {
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, record);
  } else if (readFileSync(out, 'utf-8') !== record) {
    console.error(`${out} が再生成の結果と一致しません。npm run worldline で再生成してください`);
    process.exitCode = 1;
  }
}
