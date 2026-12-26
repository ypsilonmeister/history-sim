/**
 * 病死の集中（Issue #312）の調整案を測り比べる。
 * 使い方: npm run measure:mortality -- [--seeds 0:20] [--amplitude 20]
 * 史実の没年は data/national/sources/*.json の life_history を読む（死因は区別しない）。
 */
import { readFileSync, readdirSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { worlds } from '../src/data/worlds.ts';
import { intList } from './cli-common.ts';
import { snapshot, type Snapshot } from './diff-snapshot.ts';

// 先頭は比較の基準（§11-113 の採用前の挙動）。既定は35歳
const VARIANTS: [string, Record<string, number>][] = [
  ['圧縮なし', { MORTALITY_INIT_KNEE_MONTHS: 0 }],
  ['圧縮・30歳から', { MORTALITY_INIT_KNEE_MONTHS: 360 }],
  ['圧縮・35歳から（既定）', { MORTALITY_INIT_KNEE_MONTHS: 420 }],
  ['圧縮・40歳から', { MORTALITY_INIT_KNEE_MONTHS: 480 }],
  ['圧縮・45歳から', { MORTALITY_INIT_KNEE_MONTHS: 540 }],
  ['初期化なし', { MORTALITY_AGE_INIT: 0 }],
];

const SOURCES = new URL('../../data/national/sources/', import.meta.url);
const historical = new Map<string, number>();
const world = worlds().national_1560.world;
const byName = new Map(Object.entries(world.persons).map(([id, p]) => [p.name, id]));
for (const file of readdirSync(SOURCES).filter((f) => f.endsWith('.json')).sort()) {
  const data = JSON.parse(readFileSync(new URL(file, SOURCES), 'utf-8')) as {
    records?: { id?: string; person_id?: string; name?: string; life_history?: { death_year?: number | null } }[];
  };
  for (const r of data.records ?? []) {
    const year = r.life_history?.death_year;
    const id = [r.person_id, r.id].find((k) => k && k in world.persons) ?? (r.name ? byName.get(r.name) : undefined);
    if (id && typeof year === 'number' && !historical.has(id)) historical.set(id, year);
  }
}

const born = (id: string) => world.persons[id].birth_month ?? null;
const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? (s[(s.length - 1) >> 1] + s[s.length >> 1]) / 2 : NaN;
};
const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;

function illness(run: Snapshot) {
  return run.events.filter((e) => e.kind === 'person_died' && e.outcome.reason === 'illness')
    .map((e) => ({ id: e.roles.person as string, month: e.month_index }));
}

export function main(args: string[]): void {
  const { values } = parseArgs({ args, options: { seeds: { type: 'string', default: '0:20' }, amplitude: { type: 'string', default: '20' }, only: { type: 'string' } } });
  const seeds = intList(values.seeds!);
  const amplitude = Number(values.amplitude);
  let base: Snapshot | null = null;
  console.log('## 振幅0\n');
  console.log('| 案 | 背骨 | 必須 | 病死 | うち初月 | 同じ満年齢に最多 | 史実より5年超早い | 没年の誤差(中央値) | 圧縮なしと合否が違う項目 |');
  console.log('|---|---|---|---|---|---|---|---|---|');
  const spread: string[] = [];
  // --only は案の番号（0 起点）。合否の差を出すため、基準（先頭）は常に走らせる
  const only = values.only === undefined ? null : new Set(intList(values.only));
  for (const [index, [name, config]] of VARIANTS.entries()) {
    if (only && index !== 0 && !only.has(index)) continue;
    const run = snapshot({ world: 'national_1560', config, amplitude: 0, seeds: [0] });
    base ??= run;
    const rows = run.seeds[0].spine!;
    const deaths = illness(run);
    const ages = new Map<string, number>();
    for (const d of deaths) {
      const b = born(d.id);
      if (b === null) continue;
      const key = ((d.month - b) / 12).toFixed(1);
      ages.set(key, (ages.get(key) ?? 0) + 1);
    }
    const top = [...ages].sort((a, b) => b[1] - a[1])[0];
    const errors = deaths.filter((d) => historical.has(d.id)).map((d) => Math.floor(d.month / 12) - historical.get(d.id)!);
    const changed = rows.filter((r, i) => r.passed !== base!.seeds[0].spine![i].passed)
      .map((r) => `${r.id}${r.passed ? '↑' : '↓'} ${r.label}`);
    console.log(`| ${name} | ${rows.filter((r) => r.passed).length}/${rows.length} | ${rows.filter((r) => r.passed && r.required).length}/${rows.filter((r) => r.required).length} `
      + `| ${deaths.length} | ${deaths.filter((d) => d.month === run.first).length} | ${top ? `${top[0]}歳×${top[1]}` : '-'} `
      + `| ${errors.filter((e) => e < -5).length}/${errors.length} | ${median(errors.map(Math.abs))}年 | ${changed.join('、') || '-'} |`);

    const runs = seeds.map((seed) => snapshot({ world: 'national_1560', config, amplitude, seeds: [seed] }));
    const passed = runs.map((r) => r.seeds[0].spine!.filter((x) => x.passed).length);
    const required = runs.map((r) => r.seeds[0].spine!.filter((x) => x.passed && x.required).length);
    const first = runs.map((r) => illness(r).filter((d) => d.month === r.first).length);
    spread.push(`| ${name} | ${mean(passed).toFixed(2)} | ${mean(required).toFixed(2)} | ${mean(first).toFixed(2)} | ${mean(runs.map((r) => illness(r).length)).toFixed(1)} |`);
  }
  console.log(`\n## 振幅${amplitude}・シード${values.seeds}の平均\n`);
  console.log('| 案 | 背骨 | 必須 | 初月の病死 | 病死 |\n|---|---|---|---|---|');
  console.log(spread.join('\n'));
}
