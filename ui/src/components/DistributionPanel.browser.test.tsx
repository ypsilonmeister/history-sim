import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { App } from '../App';
import { fixtureSource, OKEHAZAMA_SHORT } from '../test-fixtures/worlds';

let host: HTMLElement, root: ReturnType<typeof createRoot>;
const button = (name: string) => page.getByRole('button', { name, exact: true });
beforeEach(() => {
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
  root.render(<App worlds={fixtureSource(OKEHAZAMA_SHORT())} />);
});
afterEach(() => { root.unmount(); host.remove(); });

it('比較画面から実際の Worker を起動し、手入れを含む両条件を完走して元の地図に戻れる', async () => {
  await button('手入れ').click();
  await userEvent.selectOptions(page.getByRole('combobox', { name: '人物', exact: true }), 'oda-nobunaga');
  await page.getByLabelText(/^値/).fill('0');
  await button('この手入れを投入').click();
  const stamp = host.querySelector('.iv-date')!.textContent;
  await button('比較').click(); await button('複数の世界線を試す').click();
  await expect.element(page.getByText('今の手入れ 1 件と無介入を同じシードで比較')).toBeVisible();
  await expect.element(page.getByLabelText('シード数', {exact:true})).toBeDisabled();
  await page.getByLabelText('振幅', {exact:true}).fill('20');
  await page.getByLabelText('開始シード').fill('7');
  await page.getByLabelText('シード数', {exact:true}).fill('2');
  await button('集計を始める').click();
  await expect.element(page.getByRole('region',{name:'集計結果'})).toBeVisible();
  await expect.element(page.getByText('シード 7〜8 ・ 振幅 20 ・ 有効 2 / 2 件')).toBeVisible();
  await expect.element(page.getByRole('columnheader',{name:'手入れあり'}).first()).toBeVisible();
  // 条件を変更したまま古い結果を表示しない。
  await page.getByLabelText('開始シード').fill('9');
  expect(host.querySelector('.dist-findings')).toBeNull();
  await button('閉じる').click();
  expect(host.querySelector('.iv-date')!.textContent).toBe(stamp);
}, 30000);
