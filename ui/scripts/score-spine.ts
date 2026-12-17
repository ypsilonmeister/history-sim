import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { RULE_VERSION } from '../src/engine/incident/rng.ts';
import { runNational } from '../src/spine/observe.ts';
import { report } from '../src/spine/report.ts';
import { score } from '../src/spine/score.ts';
import { inputHashes, userPath } from './cli-common.ts';

function write(path: string, content: string) {
  const dest = userPath(path);
  mkdirSync(dirname(dest), { recursive: true });
  writeFileSync(dest, content);
}

export function main(args: string[]) {
  const { values } = parseArgs({ args, options: { out: { type: 'string' }, json: { type: 'string' } } });
  const files = ['spine.json', 'world_1560.json'];
  const hashes = inputHashes(Object.fromEntries(files.map(name =>
    [name, fileURLToPath(new URL(`../../data/national/${name}`, import.meta.url))])));
  const results = { version: RULE_VERSION, hashes, on: score(runNational(true)), off: score(runNational(false)) };
  const markdown = report(results);
  if (values.out === undefined) process.stdout.write(markdown);
  else write(values.out, markdown);
  if (values.json !== undefined) write(values.json, JSON.stringify(results, null, 2) + '\n');
}
