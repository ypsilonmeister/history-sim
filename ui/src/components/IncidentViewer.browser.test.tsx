/** 実ブラウザで <App /> を描画し、命名表示・手入れの反応・標本と比較までを操作する。 */
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { App } from '../App';
import type { State } from '../engine/incident/index.ts';
import { WORLD } from '../engine/integration/world.ts';
import { clearSpecimens } from '../state/specimenDb.ts';
import { IncidentMap } from './StrategicMap';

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
    expect(text()).toContain('参照データの範囲では、ずれは見つかりません');
    expect(text()).toContain('手入れなし（無介入の基準世界線）');
    await button('閉じる').click();
    const chronicle = host.querySelector('.iv-chronicle')!;
    expect(chronicle.textContent).toContain('史実名');
    expect(chronicle.textContent).toContain('桶狭間の戦い');
    expect(chronicle.textContent).toContain('桶狭間の戦い の一部');
    expect(chronicle.textContent).not.toContain('無名の大事件');
    expect(chronicle.textContent).not.toContain('部分一致');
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
    const chronicle = host.querySelector('.iv-chronicle')!;
    expect(chronicle.textContent).toContain('結果: 期待=今川義元の戦死 / 実測=生存');
    expect(chronicle.textContent).toContain('無名の大事件');
    expect(host.querySelector('.iv-chronicle li[data-kind="control_changed"][data-mark]')).not.toBeNull();

    await button('標本箱（1）').click();
    for (const heading of ['命名された史実名', '手入れの記録', '最終勢力図と生死・断絶']) {
      await expect.poll(text).toContain(heading);
    }
    expect(text()).toContain('命名されなかった大事件');
    await button('この条件で再実行').click();
    await expect.poll(text).toContain('の条件で再実行しました');
  });

  it('独立勢力が生まれても地図・年代記・結末が人物名で表示される', async () => {
    const change = async (person: string, stat: string, value: string) => {
      await button('最初へ').click();
      await button('手入れ').click();
      await userEvent.selectOptions(page.getByRole('combobox', { name: '人物', exact: true }), person);
      await userEvent.selectOptions(page.getByRole('combobox', { name: '能力', exact: true }), stat);
      await page.getByLabelText(/^値/).fill(value);
      await button('この手入れを投入').click();
    };
    await change('oda-nobunaga', 'leadership', '30');
    await change('imagawa-ujizane', 'loyalty', '0');
    await change('imagawa-ujizane', 'ambition', '100');
    await page.getByRole('slider', { name: '表示月' }).fill('18727');
    await expect.poll(() => host.querySelector('.iv-map')!.textContent).toContain('駿河（今川氏真方）');
    await button('最後まで').click();
    await expect.poll(text).toContain('この世界の結末');
    expect(text()).toContain('今川氏真方: 断絶');
    await button('閉じる').click();
    const chronicle = host.querySelector('.iv-chronicle')!.textContent!;
    expect(chronicle).toContain('今川氏真の独立');
    expect(chronicle).toContain('調略見送り');
    expect(text()).not.toMatch(/fac_ind_|\[object|undefined/);
  });

  it('出陣と同じ月に占領へ移った作戦は、占領中の矢印1本だけになる', async () => {
    await button('手入れ').click();
    await userEvent.selectOptions(page.getByRole('combobox', { name: '人物', exact: true }), 'oda-nobunaga');
    await page.getByLabelText(/^値/).fill('30');
    await button('この手入れを投入').click();
    await expect.poll(text).toContain('統率(leadership) 95 → 30');
    await page.getByRole('slider', { name: '表示月' }).fill('18747');
    await expect.poll(() => host.querySelector('.iv-date')!.textContent).toBe('1562-03');
    const arrows = [...host.querySelectorAll('.campaign title')].map((t) => t.textContent);
    expect(arrows.filter((t) => t!.startsWith('今川'))).toStrictEqual([expect.stringContaining('今川 占領中')]);
  });

  it('同じ向きの作戦が複数あってもチップが重ならない', async () => {
    const campaign = { attacker: 'imagawa', origin: 'mikawa', target: 'owari', phase: 'marching', troops_active: 1, supply_line_ok: true };
    const state = { ...WORLD, campaigns: { a: campaign, b: campaign, c: campaign } } as unknown as State;
    root.render(<IncidentMap state={state} monthEvents={[]} changedRegions={[]} />);
    await expect.poll(() => host.querySelectorAll('.campaign .chip rect')).toHaveLength(3);
    const boxes = [...host.querySelectorAll('.campaign .chip rect')].map((r) => r.getBoundingClientRect())
      .sort((a, b) => a.top - b.top);
    boxes.slice(1).forEach((box, i) => expect(box.top).toBeGreaterThanOrEqual(boxes[i].bottom));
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
