/** 戦略画面シェルの表示: カットイン、パネル、再生の完走、台本型の回帰。 */
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { App } from '../App';
import { cutInsFor } from '../adapter/incidentView.ts';
import { runWithNaming, toIndex } from '../engine/integration/runner.ts';
import { WORLD } from '../engine/integration/world.ts';
import { clearSpecimens } from '../state/specimenDb.ts';
import { Crest } from './Crest';
import { PortraitFrame } from './PortraitFrame';

let root: Root;
let host: HTMLElement;
const FIRST = toIndex(WORLD.period.start);
const mount = () => {
  root = createRoot(host);
  root.render(<App />);
};

beforeEach(async () => {
  await clearSpecimens();
  history.replaceState(null, '', location.pathname);
  host = document.body.appendChild(document.createElement('div'));
  mount();
});
afterEach(() => {
  root.unmount();
  host.remove();
});

const button = (name: string) => page.getByRole('button', { name, exact: true });
const tab = (name: string) => page.getByRole('tab', { name, exact: true });
const text = (selector?: string) => (selector ? host.querySelector(selector) : host)?.textContent ?? '';
const card = () => host.querySelector('.iv-cutin');
const date = () => text('.iv-date');

async function intervene(person: string, stat: string, value: string) {
  await button('手入れ').click();
  await userEvent.selectOptions(page.getByRole('combobox', { name: '人物', exact: true }), person);
  await userEvent.selectOptions(page.getByRole('combobox', { name: '能力', exact: true }), stat);
  await page.getByLabelText(/^値/).fill(value);
  await button('この手入れを投入').click();
}
const weakenNobunaga = () => intervene('oda-nobunaga', 'leadership', '30');

async function playToEnd() {
  await userEvent.selectOptions(page.getByRole('combobox', { name: '再生速度' }), '速い');
  await button('再生').click();
  await expect.poll(() => text(), { timeout: 55_000, interval: 200 }).toContain('この世界の結末');
  expect(date()).toBe('1562-12');
}

describe('戦略画面シェル', () => {
  it('無介入の世界を再生ボタンで最後まで再生できる', async () => {
    await playToEnd();
  }, 60_000);

  it('手入れした世界もカットインをはさんで最後まで再生できる', async () => {
    await weakenNobunaga();
    await playToEnd();
  }, 60_000);

  it('完全一致がカットインと年代記の両方に出る', async () => {
    await button('次の月').click();
    await expect.poll(() => card()?.textContent).toContain('桶狭間の戦い');
    expect(card()!.textContent).toContain('史実名');
    expect(text('.iv-chronicle')).toContain('史実名');
    expect(text('.iv-chronicle')).toContain('桶狭間の戦い');
  });

  it('部分一致と差異がカットインと年代記の両方に出る', async () => {
    await weakenNobunaga();
    await expect.poll(() => card()?.getAttribute('data-type')).toBe('partial');
    for (const where of [card()!.textContent, text('.iv-chronicle')]) {
      expect(where).toContain('部分一致');
      expect(where).toContain('期待=今川義元の戦死 / 実測=生存');
    }
  });

  it('無名の大事件がカットインと年代記の両方に出る。スライダーでは出ない', async () => {
    await weakenNobunaga();
    const run = runWithNaming(WORLD, {
      interventions: [{ month_index: FIRST, kind: 'set_stat', person_id: 'oda-nobunaga', stat: 'leadership', value: 30 }],
    });
    let month = FIRST + 1;
    while (cutInsFor(run, month)[0]?.type !== 'unnamed') month++;
    const slider = page.getByRole('slider', { name: '表示月' });
    await slider.fill(String(month));
    expect(card()).toBeNull();
    await slider.fill(String(month - 1));
    await button('次の月').click();
    await expect.poll(() => card()?.textContent).toContain('無名の大事件');
    expect(text('.iv-chronicle')).toContain('無名の大事件');
  });

  it('カットイン表示中は月が進まず、「飛ばす」で進む', async () => {
    await userEvent.selectOptions(page.getByRole('combobox', { name: '再生速度' }), '速い');
    await button('再生').click();
    await expect.poll(() => card()).not.toBeNull();
    const shown = date();
    await new Promise((r) => setTimeout(r, 900));
    expect(date()).toBe(shown);
    await button('飛ばす').click();
    await expect.poll(date).not.toBe(shown);
    await button('一時停止').click();
  });

  it('「飛ばす」1回で閉じるカットインは1枚だけ', async () => {
    await button('手入れ').click();
    await userEvent.selectOptions(page.getByRole('combobox', { name: '種類' }), 'kill_person');
    await userEvent.selectOptions(page.getByRole('combobox', { name: '人物', exact: true }), 'imagawa-ujizane');
    await button('この手入れを投入').click();
    await expect.poll(() => card()?.getAttribute('data-type')).toBe('exact');
    expect(card()!.textContent).toContain('桶狭間の戦い');
    await button('飛ばす').click();
    expect(card()?.getAttribute('data-type')).toBe('unnamed');
    await button('飛ばす').click();
    expect(card()).toBeNull();
  });

  it('手入れの差が HUD と地図のゴーストに出る', async () => {
    await expect.element(button('手入れ')).toBeInTheDocument();
    expect(text('.iv-diffcount')).toContain('新規0・消滅0・変化0');
    await weakenNobunaga();
    await button('最後まで').click();
    await button('閉じる').click();
    expect(text('.iv-diffcount')).not.toContain('新規0・消滅0・変化0');
    expect(host.querySelector('.iv-map [data-ghost]')).not.toBeNull();
    expect(text('.legend-ghost')).toBe('無介入');
    expect(text('.iv-map')).not.toContain('史実ゴースト');
  });

  it('独立勢力が生まれた後も、5タブに内部 ID や undefined が出ない', async () => {
    await weakenNobunaga();
    for (const [stat, value] of [['loyalty', '0'], ['ambition', '100']]) {
      await button('最初へ').click();
      await intervene('imagawa-ujizane', stat, value);
    }
    await button('最後まで').click();
    await button('閉じる').click();
    for (const name of ['戦況', '人物', '勢力', '地域・城', '年代記']) {
      await tab(name).click();
      const labels = [...host.querySelectorAll('[aria-label], [title]')]
        .map((e) => `${e.getAttribute('aria-label')} ${e.getAttribute('title')}`).join(' ');
      const titles = [...host.querySelectorAll('title')].map((e) => e.textContent).join(' ');
      expect(`${text()} ${labels} ${titles}`, name).not.toMatch(/fac_ind_|\[object|undefined|deceased/);
    }
    await tab('勢力').click();
    expect(text('.panel-body')).toContain('今川氏真方');
    await tab('人物').click();
    await page.getByRole('group', { name: '人物一覧' }).getByRole('button', { name: /今川氏真$/ }).click();
    expect(host.querySelector('.inspector .portrait svg')!.getAttribute('aria-label')).toContain('今川氏真');
  });

  it('独立勢力・無所属・故人の肖像は代替色と日本語表記になる', async () => {
    root.render(
      <>
        <PortraitFrame id="x" person={{ name: '甲', alive: false, role: 'deceased', faction: 'fac_ind_x' }} returned />
        <PortraitFrame id="y" person={{ name: '乙', alive: true, role: 'retainer', faction: '' }} returned />
        <Crest faction="" label="無所属" />
      </>,
    );
    await expect.poll(() => host.querySelectorAll('.portrait svg')).toHaveLength(2);
    const labels = [...host.querySelectorAll('[aria-label]')].map((e) => e.getAttribute('aria-label'));
    expect(labels).toStrictEqual(['甲（故人）', '乙（家臣）', '無所属の紋']);
    for (const svg of host.querySelectorAll('.portrait svg')) {
      expect(svg.querySelector('rect[y="80"]')!.getAttribute('fill')).toBe('#555');
    }
  });

  it('地図の地域をクリックすると地域タブが開き、その地域に手入れできる', async () => {
    await page.getByRole('button', { name: '美濃の詳細' }).click();
    await expect.element(tab('地域・城')).toHaveAttribute('aria-selected', 'true');
    await button('この地域に手入れする').click();
    await expect.element(page.getByRole('combobox', { name: '対象', exact: true })).toHaveValue('mino');
  });

  it('観察モードでも設定と再生操作があり、設定から再実行できる', async () => {
    await button('観察へ').click();
    for (const name of ['設定', '再生', '手入れ', '次の月', '戦略へ']) await expect.element(button(name)).toBeInTheDocument();
    await button('設定').click();
    await button('再実行').click();
    await expect.poll(() => text()).toContain('世界の設定を変えて最初から実行しました');
  });

  it('保存した標本は再マウント後も残る', async () => {
    await button('標本保存').click();
    await expect.element(button('標本箱（1）')).toBeInTheDocument();
    root.unmount();
    mount();
    await expect.element(button('標本箱（1）')).toBeInTheDocument();
  });

  it('台本型は地図とパネルを描き、1か月進めて発生型へ戻れる', async () => {
    await button('台本型へ').click();
    await expect.element(page.getByRole('group', { name: '尾張・美濃・三河の戦略地図' })).toBeInTheDocument();
    expect(host.querySelector('.panel .tabs')).not.toBeNull();
    expect(host.querySelector('.map .land')).not.toBeNull();
    expect(host.querySelectorAll('.map .road').length).toBeGreaterThan(0);
    const before = text('.hud-date');
    await button('1か月進む').first().click();
    await button('1か月進む').first().click();
    await expect.poll(() => text('.hud-date')).not.toBe(before);
    await button('発生型へ').click();
    await expect.element(button('台本型へ')).toBeInTheDocument();
  });
});
