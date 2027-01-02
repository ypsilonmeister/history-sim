/** CSS を main.tsx と同じ順で読み込み、画面サイズごとの配置と CSS の効きを確かめる（L3。短い fixture 世界）。 */
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import '../styles/tokens.css';
import '../styles/layout.css';
import '../styles/animations.css';
import '../styles/incident.css';
import { App } from '../App';
import { fixtureSource, NATIONAL_SHORT, OKEHAZAMA_SHORT } from '../test-fixtures/worlds.ts';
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

const SIZES = [[1366, 768], [1100, 700], [769, 600], [390, 844], [360, 640], [844, 390]] as const;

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
        if (width < 400 && element.closest('.deck')) expect(element.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
      }
      // 横向きと PC の観察モードは右パネルを隠す
      if (mode === '戦略' || width < 400) {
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

  it.each(SIZES)('%i×%i で、設定の再実行と結末の操作がスクロールなしで押せる', async (width, height) => {
    await page.viewport(width, height);
    root.render(<App worlds={source()} />);
    await computed();
    await button('設定').click();
    const dialog = () => host.querySelector('dialog')!;
    const inDialog = (name: string) => [...dialog().querySelectorAll('button')].find((b) => b.textContent === name)!;
    await expect.element(button('再実行')).toBeInTheDocument();
    // 前提: 中身が画面より長い（溢れていなければ固定の検査にならない）
    expect(dialog().scrollHeight).toBeGreaterThan(dialog().clientHeight);
    expect(dialog().scrollTop).toBe(0);
    onScreen(inDialog('再実行'));
    dialog().scrollTop = dialog().scrollHeight;
    onScreen(inDialog('再実行'));
    await button('閉じる').click();
    await button('最後まで').click();
    await expect.element(button('標本を保存')).toBeInTheDocument();
    for (const name of ['標本を保存', '世界線を比較', '最初から再生']) onScreen(inDialog(name));
  });

  it.each(SIZES)('%i×%i で、全国図の凡例を開いても地図が残り、閉じられる', async (width, height) => {
    await page.viewport(width, height);
    root.render(<App worlds={fixtureSource(NATIONAL_SHORT())} />);
    await computed();
    const legend = host.querySelector<HTMLDetailsElement>('.legend')!;
    const summary = legend.querySelector('summary')!;
    summary.click();
    await expect.poll(() => legend.open).toBe(true);
    await expect.poll(() => !!legend.querySelector(".legend-ghost") && !!legend.querySelector("small")).toBe(true);
    onScreen(summary);
    legend.scrollTop = legend.scrollHeight;
    onScreen(summary);
    expect(host.querySelector('.map')!.getBoundingClientRect().height).toBeGreaterThan(100);
    await page.getByText('凡例', { exact: false }).first().click();
    await expect.poll(() => legend.open).toBe(false);
  });

  // 390×664 は、スマホのブラウザーで上下の操作列が出ているときの大きさ
  it.each([[390, 844], [390, 664], [360, 640]])('%i×%i で人物を選ぶと、一覧がその人物まで動き「手入れする」が見える。通知は消せる', async (width, height) => {
    await page.viewport(width, height);
    root.render(<App worlds={fixtureSource(NATIONAL_SHORT())} />);
    await computed();
    await page.getByRole('tab', { name: '人物', exact: true }).click();
    const roster = host.querySelector('.roster')!;
    const last = [...roster.querySelectorAll('button')].at(-1)!;
    expect(last.getBoundingClientRect().left).toBeGreaterThan(innerWidth);
    last.click();
    await expect.poll(() => last.getAttribute('aria-pressed')).toBe('true');
    await expect.poll(() => roster.scrollLeft).toBeGreaterThan(0);
    onScreen(last);
    onScreen([...host.querySelectorAll('.inspector button')].find((b) => b.textContent === '手入れする')!);

    await button('手入れ').click();
    await button('この手入れを投入').click();
    await expect.poll(() => host.querySelector('.iv-notice')).not.toBeNull();
    await button('お知らせを消す').click();
    await expect.poll(() => host.querySelector('.iv-notice')).toBeNull();
    expect(host.querySelector('.iv-interventions')).not.toBeNull();
    // 手入れの一覧が残っても、次に選ぶ人物の「手入れする」は隠れない
    await page.getByRole('tab', { name: '人物', exact: true }).click();
    onScreen([...host.querySelectorAll('.inspector button')].find((b) => b.textContent === '手入れする')!);
  });

  it.each([[390, 844, 80], [360, 640, 45]])('%i×%i で、手入れの直後も年代記が %ipx より高く残る', async (width, height, least) => {
    await page.viewport(width, height);
    root.render(<App worlds={source()} />);
    await computed();
    await button('手入れ').click();
    await button('この手入れを投入').click();
    await expect.poll(() => host.querySelector('.iv-notice')).not.toBeNull();
    expect(host.querySelector('.iv-chronicle ol')!.getBoundingClientRect().height).toBeGreaterThan(least);
  });

  it('勢力の一覧で、従属はどちらが従う側かを示す', async () => {
    await page.viewport(390, 844);
    root.render(<App worlds={fixtureSource(NATIONAL_SHORT())} />);
    await computed();
    await page.getByRole('tab', { name: '勢力', exact: true }).click();
    const section = (name: string) => [...host.querySelectorAll('.panel-body section')]
      .find((s) => s.querySelector('h3')?.textContent!.trim().startsWith(name))?.textContent ?? '';
    await expect.poll(() => section('田尻')).toContain('大友に従属');
    expect(section('大友')).toContain('田尻を従える');
  });
});
