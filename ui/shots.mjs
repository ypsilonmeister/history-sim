import { chromium } from 'playwright';
const browser = await chromium.launch();
const SIZES = [['360x640', 360, 640], ['390x844', 390, 844], ['844x390', 844, 390], ['1366x768', 1366, 768]];
await Promise.all([['before', 5001], ['after', 5002]].flatMap(([tag, port]) => SIZES.map(async ([size, width, height]) => {
  const page = await (await browser.newContext({ viewport: { width, height } })).newPage();
  page.setDefaultTimeout(8000);
  const b = (name) => page.getByRole('button', { name, exact: true });
  const say = (n, v) => console.log('M', tag, size, n, JSON.stringify(v));
  // 要素ごとに [左, 上, 右, 下, その場所で押せるか]
  const at = (sel, text) => page.evaluate(([sel, text]) => {
    const e = [...document.querySelectorAll(sel)].find((x) => !text || x.textContent === text);
    if (!e) return null;
    const r = e.getBoundingClientRect(), hit = document.elementFromPoint((r.left + r.right) / 2, (r.top + r.bottom) / 2);
    return [...[r.left, r.top, r.right, r.bottom].map(Math.round), !!hit && (e === hit || e.contains(hit))];
  }, [sel, text]);
  const step = async (n, f) => { try { say(n, await f()); } catch (e) { say(n, 'ERR ' + String(e).split('\n')[0]); } };
  const open = async () => { await page.goto(`http://localhost:${port}/`); await page.waitForFunction(() => [...document.querySelectorAll('button')].some((x) => x.textContent === '設定' && !x.disabled), null, { timeout: 120000 }); };
  const tap = (sel) => page.evaluate((sel) => document.querySelector(sel).dispatchEvent(new MouseEvent('click', { bubbles: true })), sel);
  await open();
  await step('settings', async () => { await b('設定').click(); await page.waitForSelector('dialog form'); return { dialog: await at('dialog'), run: await at('dialog button', '再実行'), scroll: await page.evaluate(() => { const d = document.querySelector('dialog'); return [d.scrollTop, d.clientHeight, d.scrollHeight, d.scrollWidth - d.clientWidth]; }) }; });
  await step('settings_end', async () => { await page.evaluate(() => { const d = document.querySelector('dialog'); d.scrollTop = d.scrollHeight; }); return { bar: await at('.modal-actions'), run: await at('dialog button', '再実行') }; });
  await page.keyboard.press('Escape');
  await step('person', async () => { await tap('.chip.person[aria-label^="安東愛季"]'); await page.waitForTimeout(200); return { body: await at('.panel-body'), roster: await at('.roster'), picked: await at('.roster [aria-pressed=true]'), tool: await at('.inspector button', '手入れする') }; });
  await step('faction', async () => { await tap('.relation[aria-label*="伊達・相馬"], .relation [aria-label*="伊達・相馬"]'); await page.waitForTimeout(200); return { focus: await at('.paper.focus'), body: await at('.panel-body') }; });
  await step('region', async () => { await tap('[data-region="suruga"] [role=button]'); await page.waitForTimeout(200); return { body: await at('.panel-body'), tool: await at('.panel-body button', 'この地域に手入れする') }; });
  await step('tool', async () => { await b('手入れ').click(); return { dialog: await at('dialog'), commit: await at('dialog button', 'この手入れを投入') }; });
  await step('notice', async () => { await page.getByLabel(/^値/).fill('95'); await b('この手入れを投入').click(); await page.waitForTimeout(500); return { status: await at('.iv-status'), body: await at('.panel-body'), x: await at('.iv-notice button') }; });
  await step('notice_gone', async () => { await b('お知らせを消す').click(); return { status: await at('.iv-status'), body: await at('.panel-body') }; });
  await step('ending', async () => { await b('最後まで').click(); await page.waitForSelector('dialog'); return { dialog: await at('dialog'), save: await at('dialog button', '標本を保存'), replay: await at('dialog button', '最初から再生') }; });
  await step('box', async () => { await b('標本を保存').click(); await b('閉じる').click(); await b('標本箱（1）').click(); await page.waitForSelector('dialog article'); return { restore: await at('dialog button', 'この条件で再実行'), del: await at('dialog button', '削除'), article: await at('dialog article') }; });
  await page.keyboard.press('Escape');
  await open();
  await step('legend', async () => { await page.locator('.legend summary').click(); return { map: await at('.map'), legend: await at('.legend'), summary: await at('.legend summary'), stage: await at('.stage-area') }; });
  await step('overflowX', () => page.evaluate(() => document.documentElement.scrollWidth - innerWidth));
})));
await browser.close();
