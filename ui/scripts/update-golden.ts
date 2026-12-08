/**
 * golden.json と fixtures.json の導出行を更新する。意味論を意図して変えたときだけ実行する。
 * npm run golden            書き出す
 * npm run golden -- --check ずれていれば失敗する
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { RNG_SALT, RULE_VERSION } from '../src/engine/incident/index.ts';
import { refreshFixtures } from '../src/engine/golden/incidentRuns.ts';
import { groupDigests, GROUPS, type GroupName } from '../src/engine/golden/producers.ts';

const path = (name: string) => fileURLToPath(new URL(`../src/engine/${name}`, import.meta.url));

export function main(argv: string[]): void {
  const { values } = parseArgs({ args: argv, options: { check: { type: 'boolean', default: false } } });
  const golden = {
    rule_version: RULE_VERSION,
    rng_salt: RNG_SALT,
    groups: Object.fromEntries((Object.keys(GROUPS) as GroupName[]).map((g) => [g, groupDigests(g)])),
  };
  const fixtures = path('incident/fixtures.json');
  const files = [
    [path('golden/golden.json'), `${JSON.stringify(golden, null, 1)}\n`],
    [fixtures, refreshFixtures(readFileSync(fixtures, 'utf-8'))],
  ];
  const stale = files.filter(([file, text]) => !existsSync(file) || readFileSync(file, 'utf-8') !== text);
  if (!values.check) {
    for (const [file, text] of stale) writeFileSync(file, text);
    console.log(stale.length ? `updated: ${stale.map(([f]) => f).join(', ')}` : 'already up to date');
  } else if (stale.length) {
    throw new Error(`golden is out of date: ${stale.map(([f]) => f).join(', ')}`);
  } else console.log('golden is up to date');
}
