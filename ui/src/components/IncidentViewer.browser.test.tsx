/** 実ブラウザで <App /> を描画し、命名表示・手入れの反応・標本と比較までを操作する。 */
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { App } from '../App';
import { clearSpecimens } from '../state/specimenDb.ts';

let root: Root;
let host: HTMLElement;

beforeEach(async () => {
  await clearSpecimens();
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
  root.render(<App />);
});
afterEach(() => {
  root.unmount();
  host.remove();
});

const button = (name: string) => page.getByRole('button', { name, exact: true });
const text = () => host.textContent ?? '';

describe('発生型ビューア', () => {
  it('最後まで実行すると命名つき年代記とダイジェストが出る', async () => {
    await button('最後まで').click();
    await expect.poll(text).toContain('この世界の結末');
    expect(text()).toContain('史実から最もずれた点');
    expect(text()).toContain('桶狭間の戦いは部分一致');
    expect(text()).toContain('手入れなし（無介入の基準世界線）');
    await button('閉じる').click();
    const chronicle = host.querySelector('.iv-chronicle')!;
    expect(chronicle.textContent).toContain('桶狭間の戦いに相当する出来事');
    expect(chronicle.textContent).toContain('結果: 期待=今川義元の戦死 / 実測=生存');
    expect(chronicle.textContent).toContain('無名の大事件');
    await expect.element(button('手入れ')).toBeDisabled();
  });

  it('手入れが即座に返り、因果が強調され、標本を保存して比較できる', async () => {
    await button('手入れ').click();
    await userEvent.selectOptions(page.getByRole('combobox', { name: '人物', exact: true }), 'oda-nobunaga');
    await page.getByLabelText(/^値/).fill('30');
    await button('この手入れを投入').click();
    await expect.poll(text).toContain('統率(leadership) 95 → 30');
    expect(text()).toContain('当月の合戦および翌月以降の判断に反映');
    expect(host.querySelector('.iv-date')!.textContent).toBe('1560-05');
    expect(host.querySelector('.iv-chronicle li[data-mark="intervention"]')).not.toBeNull();

    await button('最後まで').click();
    await expect.poll(text).toContain('最終支配: 尾張 織田 → 今川');
    await button('標本を保存').click();
    await expect.poll(text).toContain('保存しました');
    await button('世界線を比較').click();
    await expect.poll(() => host.querySelectorAll('.iv-table tr[data-differs]').length).toBeGreaterThan(0);
    await button('閉じる').click();
    expect(host.querySelector('.iv-chronicle li[data-kind="control_changed"][data-mark]')).not.toBeNull();

    await button('標本箱（1）').click();
    for (const heading of ['命名された史実名', '手入れの記録', '最終勢力図と生死・断絶']) {
      await expect.poll(text).toContain(heading);
    }
    expect(text()).toContain('命名されなかった大事件');
    await button('この条件で再実行').click();
    await expect.poll(text).toContain('の条件で再実行しました');
  });

  it('進行中の作戦を矢印で描き、台本型へ切り替えられる', async () => {
    await button('次の月').click();
    // 1560-05 の今川は同じ月のうちに出陣して撤退する
    expect(host.querySelectorAll('.campaign .march')).toHaveLength(2);
    expect(host.querySelector('.iv-map')!.textContent).toContain('今川 当月出陣');
    await button('台本型へ').click();
    await expect.element(button('発生型へ')).toBeInTheDocument();
    expect(location.search).toContain('mode=scripted');
    await button('発生型へ').click();
    await expect.element(button('台本型へ')).toBeInTheDocument();
  });
});
