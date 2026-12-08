/**
 * TS の CLI を Vite で読み込んで実行する（Node 22 は .ts を直接実行できない。@data の解決も必要）。
 * 使い方: node scripts/run-ts.mjs scripts/<name>.ts [引数...]
 */
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

const root = fileURLToPath(new URL('..', import.meta.url));
const [script, ...args] = process.argv.slice(2);
if (!script) throw new Error('usage: run-ts.mjs <script.ts> [args...]');

const server = await createServer({
  root,
  configFile: resolve(root, 'vite.config.ts'),
  appType: 'custom',
  logLevel: 'error',
  server: { middlewareMode: true, hmr: false, ws: false, watch: null },
  optimizeDeps: { noDiscovery: true, include: [] },
});
try {
  const module = await server.ssrLoadModule(resolve(root, script));
  await module.main(args);
} catch (error) {
  console.error(error);
  process.exitCode = 1;
} finally {
  await server.close();
}
