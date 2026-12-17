/**
 * Issue #71 計測専用: 北条フィクスチャを再現する（docs/INVASION_71.md「固定入力」）。
 * 基準の全国版に、`e6b048d` から `63b0890` への factions・persons・relations・lineage の差分を重ねる。
 * 出力はリポジトリの外（例: /tmp/hojo-<base>.json）に置く。北条データそのものはコミットしない。
 *
 *   node scripts/run-ts.mjs scripts/build-hojo-fixture.ts <base-commit> <out.json>
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';

const PATH = 'data/national/world_1560.json';
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;
const show = (commit: string): { text: string; json: Json } => {
  const text = execFileSync('git', ['show', `${commit}:${PATH}`], { encoding: 'utf8', maxBuffer: 1 << 28 });
  return { text, json: JSON.parse(text) };
};
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

export function buildFixture(baseCommit: string): { text: string; sha256: string } {
  const base = show(baseCommit).json;
  const from = show('e6b048d').json;
  const to = show('63b0890').json;
  const world = structuredClone(base);

  for (const section of ['factions', 'persons'] as const) {
    for (const key of Object.keys(to[section])) {
      if (same(from[section][key], to[section][key])) continue;
      if (section === 'factions' && key === 'uesugi') continue; // 日程の競合は下で解く
      world[section][key] = structuredClone(to[section][key]);
    }
  }
  // 上杉の日程: #113 で撤収予定を削除した基準の日程に、越山の前へ交戦の予定だけを足す
  // 上杉の仮勢力を外した基準（DESIGN_11 §11-59 以後）には日程がないので足さない
  const schedule = world.factions.uesugi.stub?.schedule as { id: string }[] | undefined;
  if (schedule) {
    const war = to.factions.uesugi.stub.schedule.find((e: { id: string }) => e.id === 'uesugi-1560-etsuzan-war');
    const at = schedule.findIndex((e) => e.id === 'uesugi-1560-etsuzan');
    schedule.splice(at, 0, structuredClone(war));
  }

  world.relations = structuredClone(to.relations);
  for (const key of ['houses', 'parentage'] as const) {
    for (const id of Object.keys(to.lineage[key])) {
      if (!Object.hasOwn(from.lineage[key], id)) world.lineage[key][id] = structuredClone(to.lineage[key][id]);
    }
  }
  for (const key of ['memberships', 'unions'] as const) {
    for (const row of to.lineage[key]) {
      if (!from.lineage[key].some((r: unknown) => same(r, row))) world.lineage[key].push(structuredClone(row));
    }
  }
  const text = `${JSON.stringify(world, null, 2)}\n`;
  return { text, sha256: createHash('sha256').update(text).digest('hex') };
}

export function main(argv: string[]): void {
  const [baseCommit, out] = argv;
  if (!baseCommit || !out) throw new Error('usage: build-hojo-fixture.ts <base-commit> <out.json>');
  const { text, sha256 } = buildFixture(baseCommit);
  writeFileSync(out, text);
  console.log(JSON.stringify({ base: baseCommit, out, sha256 }));
}
