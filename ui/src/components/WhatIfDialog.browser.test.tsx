import { createRoot } from 'react-dom/client';
import { afterEach, expect, it } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { App } from '../App';
import { fixtureSource, OKEHAZAMA_SHORT } from '../test-fixtures/worlds.ts';

const host = () => document.body.appendChild(document.createElement('div'));
const button = (name: string) => page.getByRole('button', { name, exact: true });
let unmount: () => void;
afterEach(() => unmount());

it('お題の数値を見て一括投入し、既存手入れを消さずに戻る・置換する・消す', async () => {
  const el = host();
  const root = createRoot(el);
  unmount = () => { root.unmount(); el.remove(); };
  root.render(<App worlds={fixtureSource(OKEHAZAMA_SHORT())} />);
  const log = () => el.querySelector('.iv-interventions')?.textContent;
  const date = () => el.querySelector('.iv-date')?.textContent;
  await button('設定').click();
  await page.getByRole('spinbutton', { name: 'seed', exact: true }).fill('7');
  await page.getByRole('spinbutton', { name: '振幅', exact: true }).fill('9');
  await button('再実行').click();
  await button('もしも').click();
  await expect.element(page.getByText(/統率 95 → 50、武勇 90 → 50、知略 90 → 50/)).toBeInTheDocument();
  await button('「信長が凡将だったら」で始める').click();
  await expect.poll(log).toContain('手入れ 3 件');
  expect(date()).toBe('1560-05');
  expect(el.querySelector('.hud-seed')?.textContent).toBe('世界線 7｜振幅 9');

  // 通常のカスタム手入れもそのまま使える。
  await button('手入れ').click();
  await userEvent.selectOptions(page.getByRole('combobox', { name: '人物', exact: true }), 'oda-nobunaga');
  await page.getByLabelText(/^値/).fill('73');
  await button('この手入れを投入').click();
  await expect.poll(log).toContain('手入れ 4 件');
  const previous = log();
  const month = date();

  await button('もしも').click();
  const pick = '「織田の蔵が空だったら」で始める';
  await button(pick).click();
  await expect.poll(() => el.querySelector('[role=alert]')?.textContent).toContain('今の手入れ 4 件を、このお題の 1 件に置き換えます');
  await button('お題に戻る').click();
  await expect.element(button(pick)).toHaveFocus();
  await userEvent.keyboard('{Escape}');
  await expect.element(page.getByRole('dialog')).not.toBeInTheDocument();
  expect(log()).toBe(previous);
  expect(date()).toBe(month);
  await button('もしも').click();
  await button(pick).click();
  await button('置き換えて始める').click();
  await expect.poll(log).toMatch(/蔵の兵糧 \d+ → 0/);
  expect(log()).not.toContain('統率');
  expect(date()).toBe('1560-05');
  await button('すべて消す').click();
  await expect.poll(log).toBeUndefined();
});
