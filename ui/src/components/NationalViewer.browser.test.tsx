/** 全国版（既定）をビューアで通して操作する: 勢力の表示・第四次川中島・手入れ・世界の切り替え・画面サイズ。 */
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import '../styles/tokens.css';
import '../styles/layout.css';
import '../styles/animations.css';
import '../styles/incident.css';
import { App } from '../App';
import { clearSpecimens } from '../state/specimenDb.ts';

let root: Root;
let host: HTMLElement;

const mount = (query = '') => {
  history.replaceState(null, '', `${location.pathname}${query}`);
  host = document.body.appendChild(document.createElement('div'));
  host.id = 'root';
  root = createRoot(host);
  root.render(<App />);
};
beforeEach(async () => { await clearSpecimens(); });
afterEach(() => {
  root.unmount();
  host.remove();
  history.replaceState(null, '', location.pathname);
});

const button = (name: string) => page.getByRole('button', { name, exact: true });
const text = () => host.textContent ?? '';
const goTo = async (month: number) => page.getByRole('slider', { name: '表示月' }).fill(String(month));

describe('全国版の表示', () => {
  it('既定で武田・上杉・北条が地図と凡例に出て、上杉・北条だけに「（仮）」が付く', async () => {
    mount();
    await expect.element(button('設定')).toBeInTheDocument();
    const legend = host.querySelector('.legend')!.textContent!;
    expect(legend).toContain('武田');
    expect(legend).toContain('上杉（仮）');
    expect(legend).toContain('北条（仮）');
    expect(legend).not.toContain('武田（仮）');
    const map = host.querySelector('.iv-map')!.textContent!;
    expect(map).toContain('越後（上杉（仮））');
    expect(map).toContain('相模（北条（仮））');
    expect(map).toContain('甲斐（武田）');
    for (const id of ['kai', 'echigo', 'sagami']) expect(host.querySelector(`[data-region="${id}"]`), id).not.toBeNull();
    expect(host.querySelector('.iv-map')!.textContent).not.toContain('駿河（地図外）');
    // 色が別々（代替色に落ちない）
    const fills = ['takeda', 'uesugi', 'hojo'].map((f) => (
      [...host.querySelectorAll('.legend svg')].find((s) => s.getAttribute('aria-label')?.startsWith(FACTION_NAME[f]))!
        .querySelector('circle')!.getAttribute('fill')));
    expect(new Set(fills).size).toBe(3);
  });

  it('第四次川中島: 1561-08 に上杉が出陣・合戦・撤退まで済ませ、1561-09 の撤収予定は見送られる', async () => {
    mount();
    await expect.element(button('設定')).toBeInTheDocument();
    await goTo(18740);
    await expect.poll(() => host.querySelector('.iv-date')!.textContent).toBe('1561-08');
    const titles = () => [...host.querySelectorAll('.iv-map title')].map((t) => t.textContent ?? '');
    await expect.poll(() => titles().some((t) => /上杉（仮）.*(出陣|進軍中|占領中)/.test(t) && t.includes('越後→北信濃'))).toBe(true);
    await expect.poll(() => host.querySelector('.iv-chronicle')!.textContent).toContain('第四次川中島の戦い');
    expect(host.querySelector('.iv-chronicle')!.textContent).toContain('上杉（仮）の撤退');
    await goTo(18741);
    await expect.poll(() => host.querySelector('.iv-date')!.textContent).toBe('1561-09');
    // エンジンは出陣・合戦・撤退を 1561-08 のうちに終えるので、翌月の撤収予定は見送りになる
    await expect.poll(() => host.querySelector('.iv-chronicle')!.textContent).toContain('上杉（仮）の撤収見送り');
    expect(titles().some((t) => t.includes('越後→北信濃'))).toBe(false);
  });

  it('「再生」で 1560-05 から自動で進み、第四次川中島のカットインをはさんで 1562-12 に結末が出る（英語 ID が出ない）', async () => {
    mount();
    await expect.element(button('設定')).toBeInTheDocument();
    const date = () => host.querySelector('.iv-date')!.textContent ?? '';
    expect(date()).toContain('開始前');
    await userEvent.selectOptions(page.getByRole('combobox', { name: '再生速度' }), '速い');
    await button('再生').click();
    // 途中経過: 開始月から月が進む
    await expect.poll(date, { timeout: 20_000, interval: 50 }).toBe('1560-05');
    // 第四次川中島のカットインで止まり、時間が経つと自動で閉じて先へ進む
    await expect.poll(() => host.querySelector('.iv-cutin')?.textContent ?? '', { timeout: 40_000, interval: 50 }).toContain('川中島');
    await expect.poll(() => host.querySelector('.iv-cutin'), { timeout: 10_000, interval: 50 }).toBeNull();
    expect(host.textContent).not.toContain('この世界の結末');
    // 最後まで飛ばさずに、期間末で結末が開く
    await expect.poll(text, { timeout: 55_000, interval: 200 }).toContain('この世界の結末');
    expect(date()).toBe('1562-12');
    expect(text()).not.toMatch(/uesugi_|hojo|takeda_|fac_ind_|\[object|undefined/);
  }, 90_000);

  it('能力値の手入れで差分が出る', async () => {
    mount();
    await button('手入れ').click();
    await userEvent.selectOptions(page.getByRole('combobox', { name: '人物', exact: true }), 'takeda-harunobu');
    await page.getByLabelText(/^値/).fill('0');
    await button('この手入れを投入').click();
    await expect.poll(text).toContain('→ 0');
    expect(text()).toContain('手入れ 1 件');
  });

  it('世界を切り替えると選択・パネル・手入れがリセットされ、地図も桶狭間に変わる', async () => {
    mount();
    await expect.element(button('設定')).toBeInTheDocument();
    host.querySelector<SVGRectElement>('[data-region="echigo"] .hit')!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await expect.poll(text).toContain('越後');
    await goTo(18740);
    await button('設定').click();
    await userEvent.selectOptions(page.getByRole('combobox', { name: '世界', exact: true }), 'okehazama_world');
    await button('再実行').click();
    await expect.poll(() => host.querySelector('[data-region="kai"]')).toBeNull();
    expect(host.querySelector('[data-region="owari"]')).not.toBeNull();
    expect(host.querySelector('.iv-date')!.textContent).toContain('開始前');
    expect(host.querySelector('.legend')!.textContent).not.toContain('武田');
    expect(text()).toContain('桶狭間（縦切り）に切り替えました');
  });

  it('標本は世界を覚え、別世界の標本を復元すると世界ごと切り替わる', async () => {
    mount();
    await button('最後まで').click();
    await button('標本を保存').click();
    await expect.poll(text).toContain('保存しました');
    await button('閉じる').click();
    await button('設定').click();
    await userEvent.selectOptions(page.getByRole('combobox', { name: '世界', exact: true }), 'okehazama_world');
    await button('再実行').click();
    await expect.poll(() => host.querySelector('[data-region="kai"]')).toBeNull();
    await button('標本箱（1）').click();
    expect(text()).not.toMatch(/uesugi|hojo/);
    await button('この条件で再実行').click();
    await expect.poll(() => host.querySelector('[data-region="kai"]')).not.toBeNull();
    expect(text()).toContain('の条件で再実行しました');
  });
});

const FACTION_NAME: Record<string, string> = { takeda: '武田', uesugi: '上杉', hojo: '北条' };
const SIZES = [[1366, 768], [1100, 700], [769, 600], [390, 844], [844, 390]] as const;

describe('全国版（人物 37 名）の画面サイズ', () => {
  it.each(SIZES)('%i×%i で人物タブと手入れダイアログが横にはみ出さない', async (width, height) => {
    await page.viewport(width, height);
    mount();
    await expect.element(button('設定')).toBeInTheDocument();
    const overflow = () => document.documentElement.scrollWidth - document.documentElement.clientWidth;
    expect(overflow()).toBeLessThanOrEqual(1);
    await page.getByRole('tab', { name: '人物' }).click().catch(() => button('人物').click());
    expect(host.querySelectorAll('.roster li, .roster button').length).toBeGreaterThan(0);
    expect(overflow()).toBeLessThanOrEqual(1);
    await button('手入れ').click();
    const select = page.getByRole('combobox', { name: '人物', exact: true });
    await expect.element(select).toBeInTheDocument();
    const box = (document.querySelector('dialog, [role="dialog"]') ?? host).getBoundingClientRect();
    expect(box.right).toBeLessThanOrEqual(window.innerWidth + 1);
    expect(overflow()).toBeLessThanOrEqual(1);
  });
});
