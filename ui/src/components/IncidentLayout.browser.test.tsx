/** CSS を main.tsx と同じ順で読み込み、画面サイズごとの配置と CSS の効きを確かめる。 */
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import '../styles/tokens.css';
import '../styles/layout.css';
import '../styles/animations.css';
import '../styles/incident.css';
import { App } from '../App';
import type { State } from '../engine/incident/index.ts';
import { WORLD } from '../engine/integration/world.ts';
import { IncidentMap } from './StrategicMap';

let root: Root;
let host: HTMLElement;

beforeEach(() => {
  history.replaceState(null, '', `${location.pathname}?world=okehazama_world`);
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
    root.render(<App />);
    await expect.element(button('設定')).toBeInTheDocument();
    for (const mode of ['戦略', '観察']) {
      if (mode === '観察') await button('観察へ').click();
      for (const name of ['最初へ', '再生', '次の月', '最後まで', '手入れ', '設定']) {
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

  it('全種類の関係線が描かれる', async () => {
    const kinds = ['war', 'alliance', 'subordinate', 'truce', 'hostile'];
    const state = { ...WORLD, relations: kinds.map((kind) => ({ between: ['oda', 'saito'], kind })) } as State;
    const ghost = { ...WORLD, relations: [{ between: ['oda', 'imagawa'], kind: 'alliance' }] } as State;
    root.render(<IncidentMap state={state} ghost={ghost} monthEvents={[]} changedRegions={[]} />);
    await expect.poll(() => host.querySelectorAll('.relation')).toHaveLength(6);
    for (const kind of [...kinds, 'lost']) {
      const path = host.querySelector(`.relation.${kind} path:not(.relation-hit)`)!;
      expect(getComputedStyle(path).stroke, kind).not.toBe('none');
    }
  });

  it('年代記は末尾まで自動でスクロールする', async () => {
    await page.viewport(1366, 768);
    root.render(<App />);
    // 無介入の年代記は短いので、出来事が多くなる手入れをした世界で確かめる
    await button('手入れ').click();
    await userEvent.selectOptions(page.getByRole('combobox', { name: '人物', exact: true }), 'oda-nobunaga');
    await page.getByLabelText(/^値/).fill('30');
    await button('この手入れを投入').click();
    await button('最後まで').click();
    await button('閉じる').click();
    await expect.poll(() => host.querySelector('.iv-chronicle ol')!.scrollTop).toBeGreaterThan(0);
  });
});
