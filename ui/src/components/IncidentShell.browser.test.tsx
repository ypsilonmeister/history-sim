/** 戦略画面シェルの表示: カットイン、パネル、再生の完走（L3）。短い fixture 世界で UI の振る舞いだけを見る。世界の結果は L4 node（viewer.integration.test.ts）。 */
import '../styles/layout.css';
import '../styles/animations.css';
import '../styles/incident.css';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { App } from '../App';
import { cutInsFor, type CutInCard } from '../adapter/incidentView.ts';
import type { Intervention } from '../engine/incident/index.ts';
import { runWithNaming, toIndex } from '../engine/integration/runner.ts';
import { factionLabel, monthLabel } from '../engine/integration/text.ts';
import { clearSpecimens } from '../state/specimenDb.ts';
import { fixtureSource, independentSnapshot, OKEHAZAMA_SHORT } from '../test-fixtures/worlds.ts';
import { Crest } from './Crest';
import { PortraitFrame } from './PortraitFrame';

let root: Root;
let host: HTMLElement;
const DEF = OKEHAZAMA_SHORT();
const FIRST = toIndex(DEF.world.period.start);
const LAST = toIndex(DEF.world.period.end);
const mount = (def = DEF) => {
  root = createRoot(host);
  root.render(<App worlds={fixtureSource(def)} />);
};
/** 画面と同じ条件（seed 0・振幅 0）で fixture 世界を走らせた結果。期待値はここから求める。 */
const runOf = (interventions: Intervention[] = []) => runWithNaming(DEF.world, {
  worldSeed: 0, amplitude: 0, interventions, registry: DEF.registry,
});
const cardsOf = (run: ReturnType<typeof runOf>, month: number): CutInCard[] => cutInsFor(run, month);
const WEAKEN: Intervention = { month_index: FIRST, kind: 'set_stat', person_id: 'oda-nobunaga', stat: 'leadership', value: 30 };

beforeEach(async () => {
  await clearSpecimens();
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
const transform = () => host.querySelector<SVGGElement>('.camera')?.style.transform;
const date = () => text('.iv-date');

async function intervene(person: string, stat: string, value: string) {
  await button('手入れ').click();
  await userEvent.selectOptions(page.getByRole('combobox', { name: '人物', exact: true }), person);
  await userEvent.selectOptions(page.getByRole('combobox', { name: '能力', exact: true }), stat);
  await page.getByLabelText(/^値/).fill(value);
  await button('この手入れを投入').click();
}
const weakenNobunaga = () => intervene('oda-nobunaga', 'leadership', '30');

/** 家督交替のダイアログ（Issue #100）が出ていれば「続ける」で閉じる。この fixture には今川の死去継承がある。 */
const continueSuccession = () => [...host.querySelectorAll<HTMLButtonElement>('dialog.iv-succession[open] button')]
  .find((b) => b.textContent === '続ける')?.click();

async function playToEnd() {
  await userEvent.selectOptions(page.getByRole('combobox', { name: '再生速度' }), '速い');
  await button('再生').click();
  await expect.poll(() => { continueSuccession(); return text(); }, { timeout: 15_000, interval: 100 }).toContain('この世界の結末');
  expect(date()).toBe(monthLabel(LAST));
}

describe('戦略画面シェル', () => {
  it('無介入の世界を再生ボタンで最後まで再生できる', async () => {
    await playToEnd();
  });

  it('手入れした世界もカットインをはさんで最後まで再生できる', async () => {
    await weakenNobunaga();
    await playToEnd();
  });

  it.each(['自動終了', '飛ばす', 'スライダー'])('%s でドラッグ中の視点に戻る', async (close) => {
    await button('近接').click();
    const svg = host.querySelector('svg.map')!;
    const drag = (type: string, x: number) => svg.dispatchEvent(new PointerEvent(type, { buttons: 1, clientX: x }));
    const zoomed = transform();
    drag('pointerdown', 30);
    drag('pointermove', 60);
    await expect.poll(transform).not.toBe(zoomed);
    await expect.poll(transform).toBeTruthy();
    const original = transform();
    await button('次の月').click();
    await expect.poll(() => card()?.hasAttribute('data-focused')).toBe(true);
    expect(transform()).not.toBe(original);
    drag('pointermove', 100);
    if (close === '飛ばす') await button('飛ばす').click();
    if (close === 'スライダー') await page.getByRole('slider', { name: '表示月' }).fill(String(FIRST - 1));
    await expect.poll(transform, { timeout: 4500 }).toBe(original);
    drag('pointermove', 130);
    await new Promise(requestAnimationFrame);
    expect(transform()).toBe(original);
  });

  it('モーション軽減時は移動と復帰を即時に行う', async () => {
    await button('設定').click();
    const duration = () => getComputedStyle(host.querySelector('.camera')!).transitionDuration;
    expect(duration()).toBe('0.5s');
    await page.getByLabelText('モーション軽減').click();
    await button('閉じる').click();
    await button('次の月').click();
    expect(duration()).toBe('0s');
    await button('飛ばす').click();
    expect(duration()).toBe('0s');
  });

  it('完全一致がカットインと年代記の両方に出る', async () => {
    const exact = cardsOf(runOf(), FIRST).find((c) => c.type === 'exact');
    // 前提: 最初の月に完全一致のカードがある（無ければ世界が変わったということ）
    expect(exact, '最初の月に完全一致のカードがある').toBeDefined();
    const title = (exact as Extract<CutInCard, { title: string }>).title;
    await button('次の月').click();
    await expect.poll(() => card()?.textContent).toContain(title);
    expect(card()!.textContent).toContain('史実名');
    expect(text('.iv-chronicle')).toContain('史実名');
    expect(text('.iv-chronicle')).toContain(title);
  });

  it('部分一致と差異がカットインと年代記の両方に出る', async () => {
    const partial = cardsOf(runOf([WEAKEN]), FIRST).find((c) => c.type === 'partial') as Extract<CutInCard, { title: string }>;
    expect(partial, '最初の月に部分一致のカードがある').toBeDefined();
    expect(partial.diffs.length).toBeGreaterThan(0);
    await expect.poll(transform).toBeTruthy();
    const original = transform();
    await weakenNobunaga();
    await expect.poll(() => card()?.getAttribute('data-type')).toBe('partial');
    expect(transform()).toBe(original);
    expect(card()!.hasAttribute('data-focused')).toBe(false);
    expect(getComputedStyle(card()!).alignItems).toBe('center');
    for (const where of [card()!.textContent, text('.iv-chronicle')]) {
      expect(where).toContain('部分一致');
      for (const diff of partial.diffs) expect(where).toContain(diff);
    }
  });

  it('無名の大事件がカットインと年代記の両方に出る。スライダーでは出ない', async () => {
    const run = runOf();
    let month = FIRST;
    while (month <= LAST && cardsOf(run, month)[0]?.type !== 'unnamed') month++;
    expect(month, 'fixture の期間に無名の大事件がある').toBeLessThanOrEqual(LAST);
    await expect.poll(transform).toBeTruthy();
    const original = transform();
    const slider = page.getByRole('slider', { name: '表示月' });
    await slider.fill(String(month));
    expect(card()).toBeNull();
    await slider.fill(String(month - 1));
    await button('次の月').click();
    await expect.poll(() => card()?.textContent).toContain('無名の大事件');
    expect(transform()).toBe(original);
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
    await expect.poll(() => { continueSuccession(); return date(); }).not.toBe(shown);
    await button('一時停止').click();
  });

  it('「飛ばす」1回で閉じるカットインは1枚だけ', async () => {
    const kill: Intervention = { month_index: FIRST, kind: 'kill_person', person_id: 'imagawa-ujizane' };
    const cards = cardsOf(runOf([kill]), FIRST);
    // 前提: その月に 2 枚以上のカードがある
    expect(cards.map((c) => c.type)).toStrictEqual(['exact', 'unnamed']);
    await button('手入れ').click();
    await userEvent.selectOptions(page.getByRole('combobox', { name: '種類' }), 'kill_person');
    await userEvent.selectOptions(page.getByRole('combobox', { name: '人物', exact: true }), 'imagawa-ujizane');
    await button('この手入れを投入').click();
    await expect.poll(() => card()?.getAttribute('data-type')).toBe('exact');
    expect(card()!.textContent).toContain((cards[0] as Extract<CutInCard, { title: string }>).title);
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
    root.unmount();
    const def = independentSnapshot();
    mount(def);
    await expect.element(button('手入れ')).toBeInTheDocument();
    const id = def.defaultFocus;
    const name = factionLabel(id, def.world);
    await button('最後まで').click();
    await button('閉じる').click();
    for (const tabName of ['戦況', '人物', '勢力', '地域・城', '年代記']) {
      await tab(tabName).click();
      const labels = [...host.querySelectorAll('[aria-label], [title]')]
        .map((e) => `${e.getAttribute('aria-label')} ${e.getAttribute('title')}`).join(' ');
      const titles = [...host.querySelectorAll('title')].map((e) => e.textContent).join(' ');
      expect(`${text()} ${labels} ${titles}`, tabName).not.toMatch(/fac_ind_|\[object|undefined|deceased/);
    }
    await tab('勢力').click();
    expect(text('.panel-body')).toContain(name);
    await tab('人物').click();
    await page.getByRole('group', { name: '人物一覧' }).getByRole('button', { name: new RegExp(`${def.world.persons['imagawa-ujizane'].name}$`) }).click();
    expect(host.querySelector('.inspector .portrait svg')!.getAttribute('aria-label')).toContain(def.world.persons['imagawa-ujizane'].name);
  });

  it('独立勢力・無所属・故人の肖像は代替色と日本語表記になる', async () => {
    root.render(
      <>
        <PortraitFrame person={{ name: '甲', alive: false, role: 'deceased', faction: 'fac_ind_x' }} />
        <PortraitFrame person={{ name: '乙', alive: true, role: 'retainer', faction: '' }} />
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
});
