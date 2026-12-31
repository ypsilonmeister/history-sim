/** 全国マップのラベル重なりの回帰（L3）: 指摘のあった2組が初期月に重ならないこと。 */
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it } from 'vitest';
import { page } from 'vitest/browser';
import '../styles/tokens.css';
import '../styles/layout.css';
import '../styles/animations.css';
import '../styles/incident.css';
import { App } from '../App';
import { toIndex } from '../engine/integration/runner.ts';
import { getWorld } from '../data/worlds.ts';
import { fixtureSource } from '../test-fixtures/worlds.ts';
import { computed } from '../test-fixtures/computed.ts';

let root: Root;
let host: HTMLElement;
afterEach(() => { root?.unmount(); host?.remove(); });

const rectOf = (pred: (e: HTMLElement) => boolean): DOMRect => {
  const el = [...host.querySelectorAll('.iv-map .chip')].find((n) => pred(n as HTMLElement)) as HTMLElement;
  expect(el, 'チップが見つかること').toBeTruthy();
  return el.getBoundingClientRect();
};
const regionChip = (id: string) => rectOf((e) => e.closest('[data-region]')?.getAttribute('data-region') === id && !e.classList.contains('person'));
const personChip = (name: string) => rectOf((e) => e.classList.contains('person') && (e.textContent ?? '') === name);
const overlaps = (a: DOMRect, b: DOMRect) =>
  Math.min(a.right, b.right) - Math.max(a.left, b.left) > 2 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 2;

describe('全国マップのラベル配置', () => {
  it('南信濃の地域チップが武田信玄の人物チップに重ならず、西上野と東上野の地域チップ同士も重ならない', async () => {
    // 仮勢力の名札はスマホ幅の標準ズームでは隠れるので、広い画面で重なりを確かめる
    await page.viewport(1366, 900);
    host = document.body.appendChild(document.createElement('div'));
    host.id = 'root';
    root = createRoot(host);
    const nat = getWorld('national_1560')!;
    root.render(<App worlds={fixtureSource(nat)} />);
    for (let i = 0; i < 50 && !host.querySelector('.iv-map .chip'); i++) await new Promise((r) => setTimeout(r, 200));
    await computed();
    await page.getByRole('slider', { name: '表示月' }).fill(String(toIndex(nat.world.period.start)));
    await new Promise((r) => setTimeout(r, 400));
    expect(overlaps(regionChip('shinano_south'), personChip('武田信玄'))).toBe(false);
    expect(overlaps(regionChip('kozuke_west'), regionChip('kozuke_east'))).toBe(false);
  }, 60_000);
});
