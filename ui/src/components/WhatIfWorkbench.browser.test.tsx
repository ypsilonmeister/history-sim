/** #308・#309・#310: お題の実条件を共有し、同一条件の分布を試す。エンジン本体には介入しない。 */
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import { App } from '../App';
import { fixtureSource, OKEHAZAMA_SHORT } from '../test-fixtures/worlds';
import { clearSpecimens, listSpecimens } from '../state/specimenDb';

const originalUrl = location.href;
let dispose: (() => void) | undefined;
afterEach(() => {
  dispose?.();
  history.replaceState(null, '', originalUrl);
  vi.restoreAllMocks();
});
const button = (name: string) => page.getByRole('button', { name, exact: true });

it('お題→URL→共有世界の再現→同じ手入れのペア集計までつながる', async () => {
  await clearSpecimens();
  const def = OKEHAZAMA_SHORT();
  history.replaceState(null, '', location.pathname + '?world=' + def.id);
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  dispose = () => { root.unmount(); host.remove(); };
  root.render(<App worlds={fixtureSource(def)} />);
  await button('設定').click();
  await page.getByRole('spinbutton', { name: 'seed', exact: true }).fill('19');
  await page.getByRole('spinbutton', { name: '振幅', exact: true }).fill('20');
  await button('再実行').click();
  await button('もしも').click();
  await button('「信長が凡将だったら」で始める').click();
  await expect.poll(() => host.querySelector('.iv-interventions')?.textContent).toContain('手入れ 3 件');
  await button('設定').click();
  vi.spyOn(navigator, 'clipboard', 'get').mockReturnValue({
    writeText: async () => { throw Error('denied'); },
  } as unknown as Clipboard);
  await button('この世界線の共有リンクをコピー').click();
  await expect.poll(() => host.querySelector<HTMLInputElement>('input[readonly]')?.value).toContain('#worldline=');
  const link = new URL(host.querySelector<HTMLInputElement>('input[readonly]')!.value);
  // Same page hash navigation actually replays the exact encoded scenario.
  const changed = new Promise<void>(r => window.addEventListener('hashchange', () => r(), { once: true }));
  location.hash = link.hash;
  await changed;
  await expect.poll(() => host.textContent).toContain('共有リンクの世界線を再現しました');
  expect(host.querySelector('.hud-seed')?.textContent).toBe('世界線 19｜振幅 20');
  expect(host.querySelector('.iv-interventions')?.textContent).toContain('手入れ 3 件');
  const month = host.querySelector('.iv-date')!.textContent;
  await button('比較').click();
  await button('複数の世界線を試す').click();
  await expect.element(page.getByText('今の手入れ 3 件と無介入を同じシードで比較')).toBeVisible();
  await expect.element(page.getByLabelText('開始シード')).toHaveValue(19);
  await expect.element(page.getByLabelText('振幅', {exact: true})).toHaveValue(20);
  await page.getByLabelText('シード数', {exact: true}).fill('2');
  await button('集計を始める').click();
  await expect.element(page.getByRole('region', {name: '集計結果'})).toBeVisible();
  await expect.element(page.getByText('シード 19〜20 ・ 振幅 20 ・ 有効 2 / 2 件')).toBeVisible();
  await button('閉じる').click();
  expect(host.querySelector('.iv-date')!.textContent).toBe(month);
  expect(await listSpecimens()).toEqual([]);
}, 60_000);
