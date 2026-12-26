/**
 * 2つの走行（設定違い・版違い）を比べ、何が変わり、どこから分かれたかを Markdown にする。
 * 使い方:
 *   npm run diff -- --set WAR_STALEMATE_MONTHS=36          # 現行の既定 と 設定を変えた走行
 *   npm run diff -- --base origin/main                     # 指定した版 と 作業ツリー（コード・データの変更）
 *   npm run diff -- --base origin/main --set KEY=VALUE     # 版の違いと設定の違いを重ねる（設定は作業ツリー側だけ）
 * オプション:
 *   --config '<JSON>'   まとめて指定（--set が後から上書きする）
 *   --world <id>        national_1560（既定）/ owari_1552 / okehazama_world。背骨は national_1560 だけ
 *   --seeds 0:20        振幅を振った分布も比べる（--amplitude の既定は 10）
 *   --limit <n>         各一覧に出す件数（既定 20）
 *   --controls          変更後の設定で、匿名化・時間ずらし・中断再開の一致を確かめる
 *   --out <path>        Markdown を書き出す
 */
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual, parseArgs } from 'node:util';
import { worlds } from '../src/data/worlds.ts';
import { IncidentConfig, IncidentEngine, type ConfigValues, type State } from '../src/engine/incident/index.ts';
import { anonymizedWorld, restoreIds, restoreMonths, stripDisplay, timeShiftedWorld } from '../src/engine/integration/transforms.ts';
import { renderDiff } from '../src/spine/runDiff.ts';
import { configOverrides, intList, userPath } from './cli-common.ts';
import { snapshot, type Job, type Snapshot } from './diff-snapshot.ts';
import { resolveConfig } from './sweep-params.ts';

const UI = fileURLToPath(new URL('..', import.meta.url));

/** "KEY=VALUE"。VALUE は JSON（数値・配列・表）。 */
export function parseSettings(config: string | undefined, sets: string[]): Record<string, unknown> {
  const out: Record<string, unknown> = { ...configOverrides(config ?? '{}') };
  for (const text of sets) {
    const at = text.indexOf('=');
    if (at <= 0) throw new Error(`--set expects KEY=VALUE: '${text}'`);
    try {
      out[text.slice(0, at)] = JSON.parse(text.slice(at + 1));
    } catch {
      throw new Error(`--set ${text}: 値は JSON で書いてください`);
    }
  }
  return out;
}

const git = (args: string[]) => execFileSync('git', args, { cwd: UI, encoding: 'utf-8' }).trim();

/** 指定の版を一時の作業ツリーに展開し、そのコードとデータで走らせる。依存は手元の node_modules を使う。 */
function snapshotAt(ref: string, job: Job): Snapshot {
  const commit = git(['rev-parse', '--verify', `${ref}^{commit}`]);
  const dir = mkdtempSync(join(tmpdir(), 'history-sim-diff-'));
  const tree = join(dir, 'tree');
  try {
    git(['worktree', 'add', '--detach', '--quiet', tree, commit]);
    const ui = join(tree, 'ui');
    symlinkSync(join(UI, 'node_modules'), join(ui, 'node_modules'), 'dir');
    copyFileSync(join(UI, 'scripts/diff-snapshot.ts'), join(ui, 'scripts/diff-snapshot.ts'));
    const jobPath = join(dir, 'job.json');
    const outPath = join(dir, 'out.json');
    writeFileSync(jobPath, JSON.stringify(job));
    execFileSync(process.execPath, ['scripts/run-ts.mjs', 'scripts/diff-snapshot.ts', jobPath, outPath],
      { cwd: ui, stdio: ['ignore', 'inherit', 'inherit'] });
    return JSON.parse(readFileSync(outPath, 'utf-8')) as Snapshot;
  } finally {
    try {
      git(['worktree', 'remove', '--force', tree]);
    } catch {
      // 展開に失敗した場合は登録がない
    }
    rmSync(dir, { recursive: true, force: true });
  }
}

/** AGENTS.md の「当てはめの線引き」に触れていないかを確かめる3対照。 */
function controls(world: State, point: Partial<ConfigValues>): string[] {
  const run = (state: State) => {
    const engine = new IncidentEngine(state, { config: new IncidentConfig(point) });
    return { state: engine.run(), events: engine.chronicle };
  };
  const base = run(world);
  const anon = anonymizedWorld(world);
  const restored = restoreIds(run(anon.world), anon.maps);
  const { meta: _a, ...actual } = stripDisplay(restored.state);
  const { meta: _b, ...expected } = stripDisplay(base.state);
  const first = new IncidentEngine(world, { config: new IncidentConfig(point) });
  first.run(null, base.events[Math.floor(base.events.length / 2)].month_index);
  const resumed = IncidentEngine.fromSnapshot(first.toSnapshot(false));
  const results: [string, boolean][] = [
    ['匿名化しても同じ', isDeepStrictEqual(actual, expected)
      && isDeepStrictEqual(stripDisplay(restored.events), stripDisplay(base.events))],
    ['時間をずらしても同じ', isDeepStrictEqual(restoreMonths(run(timeShiftedWorld(world).world)), base)],
    ['中断して再開しても同じ', isDeepStrictEqual(resumed.run(), base.state)
      && isDeepStrictEqual([...first.chronicle, ...resumed.chronicle], base.events)],
  ];
  return ['## 対照（変更後の設定、振幅0）', '', ...results.map(([name, ok]) => `- ${name}: ${ok ? 'OK' : 'NG'}`), ''];
}

export function main(argv: string[]): void {
  const { values } = parseArgs({
    args: argv,
    options: {
      base: { type: 'string' }, config: { type: 'string' }, set: { type: 'string', multiple: true },
      world: { type: 'string', default: 'national_1560' }, seeds: { type: 'string' }, amplitude: { type: 'string' },
      limit: { type: 'string', default: '20' }, controls: { type: 'boolean' }, out: { type: 'string' },
    },
  });
  const settings = parseSettings(values.config, values.set ?? []);
  if (values.base === undefined && !Object.keys(settings).length) {
    throw new Error('比べる相手がありません。--set KEY=VALUE か --base <版> を指定してください');
  }
  const world = values.world!;
  if (!worlds()[world]) throw new Error(`unknown world: ${world}（${Object.keys(worlds()).join(', ')}）`);
  if (values.amplitude !== undefined && values.seeds === undefined) throw new Error('--amplitude は --seeds と組で指定します');
  const config = resolveConfig(settings);
  const limit = Number(values.limit);
  if (!Number.isInteger(limit) || limit < 1) throw new Error('--limit は 1 以上の整数');

  const sides = (job: Omit<Job, 'config'>): [Snapshot, Snapshot] => [
    values.base === undefined ? snapshot({ ...job, config: {} }) : snapshotAt(values.base, { ...job, config: {} }),
    snapshot({ ...job, config }),
  ];
  const main0 = sides({ world, amplitude: 0, seeds: [0] });
  const amplitude = Number(values.amplitude ?? 10);
  const spread = values.seeds === undefined ? undefined
    : { amplitude, sides: sides({ world, amplitude, seeds: intList(values.seeds) }) };

  const set = Object.keys(config).length ? ` + ${JSON.stringify(config)}` : '';
  let report = renderDiff({
    world, limit,
    beforeLabel: values.base === undefined ? '現行の既定' : `${values.base}（${git(['rev-parse', '--short', values.base])}）`,
    afterLabel: `作業ツリー${set}`,
    before: main0[0], after: main0[1], spread,
  });
  if (values.controls) report += controls(worlds()[world].world, config).join('\n');
  if (values.out === undefined) process.stdout.write(report);
  else writeFileSync(userPath(values.out), report);
}
