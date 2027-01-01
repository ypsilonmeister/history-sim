import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';
mkdirSync('shots', { recursive: true });
const browser = await chromium.launch();
for (const [tag, port] of [['before', 5001], ['after', 5002]])
  for (const [size, width, height] of [['360', 360, 640], ['390', 390, 844], ['land', 844, 390], ['pc', 1366, 768]]) {
    const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: size === 'pc' ? 1 : 2, hasTouch: size !== 'pc' });
    const page = await ctx.newPage();
    const b = (name) => page.getByRole('button', { name, exact: true });
    const shot = (n) => page.screenshot({ path: `shots/${n}_${size}_${tag}.png` });
    const step = async (n, f) => { try { await f(); await shot(n); } catch (e) { console.log(tag, size, n, String(e).split('\n').slice(0, 3).join(' ')); } };
    page.setDefaultTimeout(8000);
    const open = async () => { await page.goto(`http://localhost:${port}/`); await page.waitForSelector('.map'); await page.waitForFunction(() => [...document.querySelectorAll('button')].some((x) => x.textContent === '設定' && !x.disabled), null, { timeout: 120000 }); };
    await open();
    await step('0main', async () => {});
    await step('1settings', () => b('設定').click());
    await step('1settings_end', () => page.evaluate(() => { const d = document.querySelector('dialog'); d.scrollTop = d.scrollHeight; }));
    await page.keyboard.press('Escape');
    await step('2person', async () => { await page.evaluate(() => [...document.querySelectorAll('.chip.person')].find((e) => e.getAttribute('aria-label')?.startsWith('安東愛季')).dispatchEvent(new MouseEvent('click', { bubbles: true }))); await page.waitForTimeout(300); });
    await step('3region', async () => { await page.evaluate(() => document.querySelector('[data-region="suruga"] [role=button]').dispatchEvent(new MouseEvent('click', { bubbles: true }))); await page.waitForTimeout(300); });
    await step('4tool', () => b('手入れ').click());
    await step('5notice', async () => { await page.getByLabel(/^値/).fill('95'); await b('この手入れを投入').click(); await page.waitForTimeout(6000); });
    await step('5notice_gone', async () => { if (tag === 'after') await b('お知らせを消す').click(); });
    await step('6ending', async () => { await b('最後まで').click(); await page.waitForTimeout(800); });
    await step('7box', async () => { await b('標本を保存').click(); await b('閉じる').click(); await b('標本箱（1）').click(); await page.waitForTimeout(300); });
    await page.keyboard.press('Escape');
    await step('8compare', async () => { await b('比較').click(); await page.waitForTimeout(300); });
    await step('9dist', () => b('複数の世界線を試す').click());
    await page.keyboard.press('Escape');
    await step('a_whatif', () => b('もしも').click());
    await page.keyboard.press('Escape');
    await open();
    await step('b_legend', () => page.locator('.legend summary').click());
    try { await page.locator('.legend summary').click({ timeout: 3000 }); console.log(tag, size, 'legend closed', await page.evaluate(() => !document.querySelector('.legend').open)); } catch { console.log(tag, size, 'legend CANNOT CLOSE'); }
    await ctx.close();
  }
await browser.close();
