/** CSS を main.tsx と同じ順で読み込み、画面サイズごとの配置と CSS の効きを確かめる（L3。短い fixture 世界）。 */
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import '../styles/tokens.css';
import '../styles/layout.css';
import '../styles/animations.css';
import '../styles/incident.css';
import { App } from '../App';
import { fixtureSource, OKEHAZAMA_SHORT } from '../test-fixtures/worlds.ts';
import { computed } from '../test-fixtures/computed.ts';

const source = () => fixtureSource(OKEHAZAMA_SHORT());

let root: Root;
let host: HTMLElement;

beforeEach(() => {
  host = document.body.appendChild(document.createElement('div'));
  host.id = 'root';
  root = createRoot(host);
});
afterEach(() => {
  root.unmount();
  host.remove();
});

const button = (name: string) => page.getByRole('button', { name, exact: true });

/** 画面内にあり、実際にその位置でクリックできる（overflow: hidden で切れていない）。 */
function onScreen(element: Element) {
  const r = element.getBoundingClientRect();
  expect(r.width * r.height).toBeGreaterThan(0);
  expect(r.left).toBeGreaterThanOrEqual(0);
  expect(r.top).toBeGreaterThanOrEqual(0);
  expect(r.right).toBeLessThanOrEqual(innerWidth + 0.5);
  expect(r.bottom).toBeLessThanOrEqual(innerHeight + 0.5);
  for (const y of [r.top + 2, r.bottom - 2]) {
    const hit = document.elementFromPoint(r.left + r.width / 2, y);
    expect(element === hit || element.contains(hit), element.textContent ?? '').toBe(true);
  }
}

const SIZES = [[1366, 768], [1100, 700], [769, 600], [390, 844], [844, 390]] as const;

describe('レイアウト', () => {
  it.each(SIZES)('%i×%i で操作と年代記に届く', async (width, height) => {
    await page.viewport(width, height);
    root.render(<App worlds={source()} />);
    await computed();
    for (const mode of ['戦略', '観察']) {
      if (mode === '観察') await button('観察へ').click();
      for (const name of ['最初へ', '再生', '次の月', '最後まで', '手入れ', 'もしも', '設定']) {
        const element = [...host.querySelectorAll('button')].find((b) => b.textContent === name)!;
        // 開始前の「手入れ」「次の月」も含め、disabled でも位置は確かめる
        onScreen(element);
        if (width === 390 && element.closest('.deck')) expect(element.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
      }
      // 横向きと PC の観察モードは右パネルを隠す
      if (mode === '戦略' || width === 390) {
        const list = host.querySelector('.iv-chronicle ol')!.getBoundingClientRect();
        expect(list.height).toBeGreaterThan(40);
        expect(list.bottom).toBeLessThanOrEqual(height + 0.5);
      }
      expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
      expect(host.querySelector('.map')!.getBoundingClientRect().height).toBeGreaterThan(150);
    }
  });

  it('年代記は末尾まで自動でスクロールする', async () => {
    // 3 か月の年代記が溢れるよう、低い画面で確かめる
    await page.viewport(1366, 420);
    root.render(<App worlds={source()} />);
    // 3 か月の年代記は短いので、出来事が多くなる手入れをした世界で確かめる
    await button('手入れ').click();
    await userEvent.selectOptions(page.getByRole('combobox', { name: '人物', exact: true }), 'oda-nobunaga');
    await page.getByLabelText(/^値/).fill('30');
    await button('この手入れを投入').click();
    await button('最後まで').click();
    await button('閉じる').click();
    const list = host.querySelector('.iv-chronicle ol')!;
    // 前提: 年代記が表示領域より長い（溢れていなければスクロールの検査にならない）
    expect(list.scrollHeight).toBeGreaterThan(list.clientHeight);
    await expect.poll(() => list.scrollTop).toBeGreaterThan(0);
  });
});
