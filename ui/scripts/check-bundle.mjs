/**
 * 初回ロードの分割が逆戻りしていないかを検査する（Issue #156、docs/LOADING_156.md）。
 * ビルド結果のチャンクを、含むモジュールと静的 import で調べる（ファイル名のハッシュには頼らない）。
 * 使い方: npm run bundle:check
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { build } from 'vite';

/** gzip -9 の上限（B） */
const ENTRY_LIMIT = 190_000; // docs/LOADING_156.md「入口の上限を上げる」
const NATIONAL_LIMIT = 260_000; // 入口 + 全国版（docs/LOADING_156.md「入口＋全国版の上限を上げる」）

const root = fileURLToPath(new URL('..', import.meta.url));
const result = await build({ root, logLevel: 'error', build: { write: false } });
const chunks = [result].flat().flatMap((r) => r.output).filter((o) => o.type === 'chunk');
const byFile = new Map(chunks.map((c) => [c.fileName, c]));
const moduleIds = (c) => c.moduleIds.map((id) => id.replaceAll('\\', '/').split('?')[0]);
const has = (c, path) => moduleIds(c).some((id) => id.endsWith(`/${path}`));
const gzip = (set) => [...set].reduce((n, c) => n + gzipSync(c.code, { level: 9 }).length, 0);

const failures = [];

/** 起点のチャンクと、そこから静的 import でたどれるチャンク */
const closure = (starts) => {
  const seen = new Set(starts);
  for (const chunk of seen) for (const file of chunk.imports) {
    const next = byFile.get(file);
    if (next) seen.add(next);
  }
  return seen;
};
const entry = closure(chunks.filter((c) => c.isEntry));
const lazy = (name, path, exclude) => {
  const starts = chunks.filter((c) => has(c, path));
  if (!starts.length) failures.push(`${name}: 起点の ${path} がどのチャンクにもありません`);
  else if (starts.some((c) => entry.has(c))) failures.push(`${name}: 起点の ${path} が入口に含まれています`);
  return new Set([...closure(starts)].filter((c) => !exclude.some((set) => set.has(c))));
};
const national = lazy('全国版', 'ui/src/data/worlds/national.ts', [entry]);
const institutional = lazy('全国版（加賀仮説あり）', 'ui/src/data/worlds/institutional.tsx', [entry]);
if ([...institutional].some(c=>has(c,'ui/src/data/worlds/institutionalPanel.tsx'))) failures.push('制度詳細: 既定世界に静的同梱されています');
const sets = {
  入口: entry,
  全国版: national,
  尾張版: lazy('尾張版', 'ui/src/data/worlds/owari.ts', [entry]),
  中部: lazy('中部', 'ui/src/data/geography.chubu.ts', [entry, national]),
  国の面: lazy('国の面', 'ui/src/data/geography.regions.ts', [entry, national]),
  開く画面: lazy('開く画面', 'ui/src/components/IncidentEndingModal.tsx', [entry, national]),
};

const EXPECTED = {
  全国版: [
    ...['world_1560', 'patterns', 'reference', 'trace_targets', 'map_sites'].map((n) => `data/national/${n}.json`),
    'ui/src/data/generated/national-basemap.json', 'ui/src/data/generated/chubu-shapes.json',
  ],
  中部: ['ui/src/data/generated/chubu-terrain.json'],
  国の面: ['ui/src/data/generated/national-regions.json'],
  開く画面: [
    ...['IncidentEndingModal', 'IncidentToolDialog', 'SpecimenBoxModal', 'WorldCompareModal'].map((n) => `ui/src/components/${n}.tsx`),
    'ui/src/engine/integration/digest.ts', 'ui/src/components/SettingsForm.tsx', 'ui/src/state/mechanismSwitches.ts',
    'ui/src/components/incident/PersonInspector.tsx',
    'ui/src/components/incident/StateTabs.tsx', 'ui/src/adapter/corpsView.ts',
    'ui/src/components/incident/CutIn.tsx',
    'ui/src/components/incident/SuccessionCutIn.tsx',
    'ui/src/components/incident/CutInFrame.tsx',
    'ui/src/components/PortraitFrame.tsx',
    'ui/src/adapter/successionView.ts', 'ui/src/state/specimens.ts', 'ui/src/state/specimenDb.ts',
  ],
  尾張版: ['world_1552', 'patterns', 'reference', 'trace_targets'].map((n) => `data/owari/${n}.json`),
  入口: ['data/integration/okehazama_world.json', 'data/patterns/s0_patterns.json', 'data/national/map_projection.json'],
};
for (const [expected, paths] of Object.entries(EXPECTED)) {
  for (const path of paths) {
    const found = Object.keys(sets).filter((name) => [...sets[name]].some((c) => has(c, path)));
    if (found.length !== 1 || found[0] !== expected) {
      const actual = chunks.filter((c) => has(c, path)).map((c) => c.fileName);
      failures.push(`${path}: 期待した集合は${expected}、実際は ${found.join('・') || 'どの集合にもなし'}（${actual.join(', ') || 'チャンクなし'}）`);
    }
  }
}
for (const chunk of chunks) {
  for (const id of moduleIds(chunk)) {
    if (/\/data\/(.*\/)?sources\//.test(id) || id.endsWith('/ui/src/data/worlds.ts')) {
      failures.push(`${id}: 配布物に含めないモジュールが ${chunk.fileName} にあります`);
    }
  }
}

// 世界データの調査メモは、ビルドのときに外す（scripts/strip-data-notes.ts、Issue #314）
const meta = JSON.parse(readFileSync(new URL('../../data/national/world_1560.json', import.meta.url), 'utf-8')).meta;
for (const [key, text] of Object.entries(meta).filter(([k]) => k.endsWith('_note'))) {
  if (chunks.some((c) => c.code.includes(text.slice(0, 30)))) failures.push(`${key}: 世界データの調査メモが配布物にあります`);
}

const sizes = [['入口', gzip(entry), ENTRY_LIMIT], ['入口+全国版', gzip(entry) + gzip(national), NATIONAL_LIMIT], ['入口+既定全国版（加賀仮説あり）', gzip(entry) + gzip(institutional), NATIONAL_LIMIT]];
for (const [name, size, limit] of sizes) {
  console.log(`${name}: ${size} B（gzip、上限 ${limit}）`);
  if (size > limit) failures.push(`${name}: ${size} B が上限 ${limit} B を超えています`);
}
for (const name of ['尾張版', '中部', '国の面', '開く画面']) console.log(`${name}の追加分: ${gzip(sets[name])} B（gzip）`);
if (failures.length) {
  console.error(failures.join('\n'));
  process.exitCode = 1;
}
