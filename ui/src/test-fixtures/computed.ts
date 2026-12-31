/** ブラウザテスト用: 開始前の地図を出した後の分割計算が終わる（「設定」が押せる）まで待つ。 */
import { expect } from 'vitest';
import { page } from 'vitest/browser';

export const computed = () =>
  expect.element(page.getByRole('button', { name: '設定', exact: true }), { timeout: 30_000 }).toBeEnabled();
