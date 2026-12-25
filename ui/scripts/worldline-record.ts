/**
 * 手入れ0（振幅0・介入なし）の全国版を実行し、docs/worldline/ の世界線レコードを書く。
 * 使い方: npm run worldline [-- --out <path>] [--check]
 */
import { createHash } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { localizeDeviation, worlds } from '../src/data/worlds.ts';
import { compareStr } from '../src/engine/incident/pycompat.ts';
import { historyDeviations } from '../src/engine/integration/digest.ts';
import { runWithNaming, type IntegrationResult } from '../src/engine/integration/runner.ts';
import { worldlineRecord } from '../src/engine/integration/worldline.ts';
import { userPath } from './cli-common.ts';

const WORLD_ID = 'national_1560';
// 条件を固定してこそ差分が意味を持つので、シードと振幅は引数にしない
const MAIN_SEED = 0;
const SEEDS = Array.from({ length: 20 }, (_, i) => i);

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const DEFAULT_OUT = join(ROOT, `docs/worldline/${WORLD_ID}.md`);
const INPUTS = [
  'data/national/world_1560.json', 'data/national/reference.json', 'data/national/trace_targets.json',
  'data/national/patterns.json', 'data/patterns/s0_patterns.json', 'ui/src/data/worlds.ts',
  'ui/src/data/worldDef.ts', 'ui/src/data/worldCatalog.ts',
  'ui/src/data/worlds/national.ts', 'ui/src/data/worlds/okehazama.ts', 'ui/src/data/worlds/owari.ts',
];
const ENGINE = 'ui/src/engine';

const digest = (paths: string[]): string => {
  const hash = createHash('sha256');
  for (const path of paths) hash.update(readFileSync(path));
  return hash.digest('hex').slice(0, 12);
};

const sources = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
  const path = join(dir, e.name);
  if (e.isDirectory()) return sources(path);
  return e.name.endsWith('.ts') && !e.name.endsWith('.test.ts') ? [path] : [];
});

export function renderNationalWorldline(
  def = worlds()[WORLD_ID],
  seeds: IntegrationResult[] = SEEDS.map((worldSeed) =>
    runWithNaming(def.world, { worldSeed, amplitude: 0, registry: def.registry, captureStateHashes: false })),
  experimentFingerprints: [string, string][] = [],
): string {
  const main = seeds[SEEDS.indexOf(MAIN_SEED)];
  const engineSources = sources(join(ROOT, ENGINE))
    .sort((a, b) => compareStr(relative(ROOT, a), relative(ROOT, b)));
  return worldlineRecord({
    worldId: def.id, worldLabel: def.label, world: def.world, reference: def.reference,
    registry: def.registry, targets: def.traceTargets, factLabels: def.factLabels,
    main, mainSeed: MAIN_SEED, seeds, seedIds: SEEDS,
    deviations: historyDeviations(main, def.reference, def.registry, def.traceTargets)
      .map((d) => localizeDeviation(d, def.factLabels)),
    fingerprints: [
      ...INPUTS.map((name): [string, string] => [name, digest([join(ROOT, name)])]),
      [`${ENGINE}/**/*.ts（*.test.ts を除く）`, digest(engineSources)],
      ...experimentFingerprints,
    ],
  });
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
