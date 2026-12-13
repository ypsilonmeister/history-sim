/**
 * 世界データを 1562/12 までに切って走らせ、各 run の chronicle と期末 state のハッシュを出す（Issue #59 V3）。
 * 使い方: node scripts/run-ts.mjs scripts/compare-worlds.ts <world.json> > out.txt
 * 変更前後の出力を diff し、一致すれば生年を外した影響が無い。
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { type State } from '../src/engine/incident/index';
import { runWithNaming } from '../src/integration/realRuns';
import { compareOmi } from './compare-omi';
import { compare101 } from './compare-period101';
import { main as compareStubs127 } from './compare-stubs127';

const hash = (v: unknown) => createHash('sha256').update(JSON.stringify(v)).digest('hex').slice(0, 16);

export function main(argv: string[]): void {
  const [path, ...args] = argv;
  if (path === '--omi86') return compareOmi(args);
  if (path === '--period101') return compare101(args);
  if (path === '--stubs127') return compareStubs127(args);
  if (!path) throw new Error('usage: compare-worlds.ts <world.json>');
  const world = JSON.parse(readFileSync(path, 'utf8'));
  world.period.end = [1562, 12];
  for (const amplitude of [0, 20]) {
    for (let worldSeed = 0; worldSeed < 20; worldSeed++) {
      const r = runWithNaming(structuredClone(world) as State, { worldSeed, amplitude, enableNaming: false });
      // 比べたいのは挙動なので、生年とそこから導く minor（成人の印）は除く
      const state = structuredClone(r.state) as any;
      delete state.persons['saito-yoshitatsu'].birth_month;
      delete state.persons['saito-yoshitatsu'].minor;
      console.log(amplitude, worldSeed, hash(r.chronicle), hash(state));
    }
  }
}
