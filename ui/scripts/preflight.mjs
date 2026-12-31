/**
 * PR を出す前の確認をまとめて実行する。途中で落ちても最後まで走り、結果を一覧にする。
 *   npm run preflight            # CI の fast・worldline ジョブと golden の確認
 *   npm run preflight -- --full  # さらに test:ui と test:integration
 *   npm run preflight -- --fix   # 先に世界線レコードを再生成する。golden は origin/main から RULE_VERSION を
 *                                # 変えたときだけ再生成する（意図しない結果の変化を上書きで隠さないため）
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const UI = fileURLToPath(new URL('..', import.meta.url));
const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const RNG = 'ui/src/engine/incident/rng.ts';

export const ruleVersion = (source) => /RULE_VERSION\s*=\s*'([^']+)'/.exec(source)?.[1];

export function resolveNpmInvocation(
  args,
  env = process.env,
  platform = process.platform,
  execPath = process.execPath,
) {
  const npmExecPath = env.npm_execpath;
  if (typeof npmExecPath === 'string' && /\.[cm]?js$/i.test(npmExecPath)) {
    return { command: execPath, args: [npmExecPath, ...args], shell: false };
  }
  return platform === 'win32'
    ? { command: 'npm.cmd', args, shell: true }
    : { command: 'npm', args, shell: false };
}

function probeExecutable(command, probeArgs) {
  const result = spawnSync(command, probeArgs, { stdio: 'ignore' });
  return !result.error && result.status === 0;
}

export function resolvePythonInvocation(args, platform = process.platform, probe = probeExecutable) {
  const candidates = platform === 'win32'
    ? [['python', []], ['py', ['-3']], ['python3', []]]
    : [['python3', []], ['python', []]];
  for (const [command, prefix] of candidates) {
    if (probe(command, [...prefix, '--version'])) {
      return { command, args: [...prefix, ...args], shell: false };
    }
  }
  const [command, prefix] = candidates[0];
  return { command, args: [...prefix, ...args], shell: false };
}

const git = (...args) => execFileSync('git', args, { cwd: ROOT, encoding: 'utf-8', stdio: ['ignore', 'pipe', 'ignore'] });

/** origin/main との分岐点から版が変わったか。分岐点が分からなければ undefined。 */
function ruleVersionChanged() {
  try {
    const base = git('merge-base', 'origin/main', 'HEAD').trim();
    return ruleVersion(git('show', `${base}:${RNG}`)) !== ruleVersion(readFileSync(`${ROOT}/${RNG}`, 'utf-8'));
  } catch {
    return undefined;
  }
}

function step(name, { command, args, shell = false }, cwd = UI) {
  console.log(`\n=== ${name}: ${command} ${args.join(' ')}`);
  const started = Date.now();
  const { status, error } = spawnSync(command, args, { cwd, stdio: 'inherit', shell });
  if (error) console.error(`起動失敗: ${error.message}`);
  return { name, ok: !error && status === 0, seconds: Math.round((Date.now() - started) / 1000) };
}

function main(argv) {
  const { values } = parseArgs({ args: argv, options: { fix: { type: 'boolean' }, full: { type: 'boolean' } } });
  const npm = (name, script, ...args) =>
    step(name, resolveNpmInvocation(['run', '-s', script, ...(args.length ? ['--', ...args] : [])]));
  const results = [];
  if (values.fix) {
    const changed = ruleVersionChanged();
    if (changed) results.push(npm('golden 再生成', 'golden'));
    else {
      console.log(changed === false
        ? 'RULE_VERSION は origin/main と同じなので golden は再生成しません'
        : 'origin/main との分岐点が分からないので golden は再生成しません');
    }
    results.push(npm('世界線レコード再生成', 'worldline'));
  }
  results.push(
    npm('型チェック', 'typecheck'),
    step('高速テスト', resolveNpmInvocation(['test', '--silent'])),
    npm('初回ロードの上限', 'bundle:check'),
    npm('golden', 'golden', '--check'),
    npm('世界線レコード', 'worldline', '--check'),
    step('データ検証', resolvePythonInvocation(['data/pilot/validate.py']), ROOT),
    step('データの unittest', resolvePythonInvocation(['-m', 'unittest', 'tests.test_resources', 'tests.test_map_paths']), ROOT),
  );
  if (values.full) results.push(npm('UI テスト', 'test:ui'), npm('統合テスト', 'test:integration'));

  console.log('\n=== 結果');
  for (const r of results) console.log(`${r.ok ? 'OK' : 'NG'}  ${r.name}（${r.seconds}秒）`);
  if (results.some((r) => !r.ok)) process.exitCode = 1;
}

const isDirectRun = (argv1 = process.argv[1], metaUrl = import.meta.url, platform = process.platform) => {
  if (!argv1) return false;
  const a = resolve(argv1);
  const b = fileURLToPath(metaUrl);
  return platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b;
};

if (isDirectRun()) main(process.argv.slice(2));
