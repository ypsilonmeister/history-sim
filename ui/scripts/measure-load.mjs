/**
 * 初回ロードの時間の計測（Issue #156）。ビルド済みの dist/ を gzip で配り、キャッシュなしの Chromium で開く。
 * 使い方: node scripts/measure-load.mjs <dist> [<dist>...] [--runs 5]
 * 複数の dist は1回ごとに交互に測る。CI では動かさない。
 */
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, join, resolve, sep } from 'node:path';
import { parseArgs } from 'node:util';
import { gzipSync } from 'node:zlib';
import { chromium } from 'playwright';

const { values, positionals } = parseArgs({ allowPositionals: true, options: { runs: { type: 'string', default: '5' } } });
if (!positionals.length) throw new Error('usage: measure-load.mjs <dist> [<dist>...] [--runs 5]');
const runs = Number(values.runs);

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
const serve = async (dir) => {
  const base = resolve(dir);
  const server = createServer(async (request, response) => {
    const path = new URL(request.url, 'http://localhost').pathname;
    const file = join(base, path === '/' ? 'index.html' : path);
    try {
      if (!file.startsWith(base + sep)) throw new Error('outside dist');
      const body = gzipSync(await readFile(file), { level: 9 });
      response.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream', 'content-encoding': 'gzip' });
      response.end(body);
    } catch {
      response.writeHead(404).end();
    }
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  return { server, url: `http://127.0.0.1:${server.address().port}/` };
};

const CONDITIONS = [
  { name: '減速なし', cpu: 1 },
  { name: 'CPU 4倍・9 Mbps・100 ms', cpu: 4, network: { latency: 100, downloadThroughput: 9e6 / 8, uploadThroughput: 9e6 / 8 } },
];
const WORLDS = ['national_1560', 'owari_1552', 'okehazama_world'];

const measure = async (browser, url, condition) => {
  const context = await browser.newContext();
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: condition.cpu });
  if (condition.network) {
    await cdp.send('Network.enable');
    await cdp.send('Network.emulateNetworkConditions', { offline: false, ...condition.network });
  }
  await page.addInitScript(() => {
    window.longest = 0;
    new PerformanceObserver((list) => list.getEntries().forEach((e) => { window.longest = Math.max(window.longest, e.duration); }))
      .observe({ type: 'longtask', buffered: true });
    new MutationObserver((_, observer) => {
      if (!document.querySelector('svg.map')) return;
      observer.disconnect();
      // 次の描画が終わった時刻
      requestAnimationFrame(() => setTimeout(() => { window.mapAt = performance.now(); }));
    }).observe(document, { childList: true, subtree: true });
  });
  await page.goto(url);
  await page.waitForFunction(() => window.mapAt && performance.getEntriesByName('first-contentful-paint').length, null, { timeout: 120_000 });
  const result = await page.evaluate(() => ({
    FCP: performance.getEntriesByName('first-contentful-paint')[0]?.startTime ?? NaN,
    地図: window.mapAt,
    JS受信: Math.max(...performance.getEntriesByType('resource').filter((e) => e.name.endsWith('.js')).map((e) => e.responseEnd)),
    最長ブロック: window.longest,
  }));
  await context.close();
  return result;
};

const median = (xs) => {
  const sorted = [...xs].sort((a, b) => a - b);
  return (sorted[(sorted.length - 1) >> 1] + sorted[sorted.length >> 1]) / 2;
};

const servers = await Promise.all(positionals.map(serve));
const browser = await chromium.launch();
try {
  for (const condition of CONDITIONS) {
    for (const world of WORLDS) {
      const samples = servers.map(() => []);
      for (let i = 0; i < runs; i += 1) {
        for (const [j, { url }] of servers.entries()) samples[j].push(await measure(browser, `${url}?world=${world}`, condition));
      }
      samples.forEach((rows, j) => {
        const cells = Object.keys(rows[0]).map((k) => `${k} ${Math.round(median(rows.map((r) => r[k])))}`);
        console.log(`${condition.name}\t${world}\t${positionals[j]}\t${cells.join('\t')}`);
      });
    }
  }
} finally {
  await browser.close();
  for (const { server } of servers) server.close();
}
