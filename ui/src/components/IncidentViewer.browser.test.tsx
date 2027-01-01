/** 実ブラウザで <App /> を fixture 世界で描画し、命名表示・手入れの反応・標本と比較までを操作する（L3）。世界の結果は L4 node（viewer.integration.test.ts）。 */
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { App } from '../App';
import { cutInsFor } from '../adapter/incidentView.ts';
import type { Intervention } from '../engine/incident/index.ts';
import { runWithNaming, toIndex } from '../engine/integration/runner.ts';
import { monthLabel, factionFullLabel, factionLabel, factionStatusLabel, regionLabel } from '../engine/integration/text.ts';
import { clearSpecimens } from '../state/specimenDb.ts';
import { fixtureSource, independentSnapshot, OKEHAZAMA_SHORT } from '../test-fixtures/worlds.ts';

const DEF = OKEHAZAMA_SHORT();
const LAST = toIndex(DEF.world.period.end);
const runOf = (interventions: Intervention[] = []) => runWithNaming(DEF.world, {
  worldSeed: 0, amplitude: 0, interventions, registry: DEF.registry,
});

let root: Root;
let host: HTMLElement;

beforeEach(async () => {
  await clearSpecimens();
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
  root.render(<App worlds={fixtureSource(DEF)} />);
});
afterEach(() => {
  root.unmount();
  host.remove();
});

const button = (name: string) => page.getByRole('button', { name, exact: true });
const text = () => host.textContent ?? '';

describe('発生型ビューア', () => {
  it('最後まで実行すると命名つき年代記とダイジェストが出る', async () => {
    const run = runOf();
    const types = new Set(Array.from({ length: LAST - run.first + 1 }, (_, i) => cutInsFor(run, run.first + i)).flat().map((c) => c.type));
    // 前提: fixture の run に完全一致と無名の大事件がある。年代記の札はその種類ごとに出る
    expect(types.has('exact') && types.has('unnamed')).toBe(true);
    await button('最後まで').click();
    await expect.poll(text).toContain('この世界の結末');
    expect(text()).toContain('史実から最もずれた点');
    expect(text()).toContain('手入れなし（無介入の基準世界線）');
    await button('閉じる').click();
    const chronicle = host.querySelector('.iv-chronicle')!;
    if (types.has('exact')) expect(chronicle.textContent).toContain('史実名');
    if (types.has('unnamed')) expect(chronicle.textContent).toContain('無名の大事件');
    if (types.has('partial')) expect(chronicle.textContent).toContain('部分一致');
    for (const m of run.namingReport!.matches.filter((x) => x.resolution_state === 'accepted')) {
      expect(chronicle.textContent).toContain(m.display_name);
    }
    await expect.element(button('手入れ')).toBeDisabled();
  });

  it('手入れが即座に返り、因果が強調され、標本を保存して比較できる', async () => {
    await button('手入れ').click();
    await userEvent.selectOptions(page.getByRole('combobox', { name: '人物', exact: true }), 'oda-nobunaga');
    await page.getByLabelText(/^値/).fill('0');
    await button('この手入れを投入').click();
    const before = DEF.world.persons['oda-nobunaga'].stats.leadership;
    await expect.poll(text).toContain(`統率(leadership) ${before} → 0`);
    expect(text()).toContain('当月の合戦および翌月以降の判断に反映');
    expect(host.querySelector('.iv-date')!.textContent).toBe(monthLabel(toIndex(DEF.world.period.start)));
    expect(host.querySelector('.iv-chronicle li[data-mark="intervention"]')).not.toBeNull();

    await button('最後まで').click();
    await button('標本を保存').click();
    await expect.poll(text).toContain('保存しました');
    await button('世界線を比較').click();
    await expect.poll(() => host.querySelectorAll('.iv-table tr[data-differs]').length).toBeGreaterThan(0);
    // 違う行だけを先に出し、同じ行は押すと元の並びで出る
    const rows = () => host.querySelectorAll('.iv-table[aria-label="最終勢力図"] tbody tr').length;
    const differing = rows();
    expect(host.querySelectorAll('.iv-table[aria-label="最終勢力図"] tr[data-differs]')).toHaveLength(differing);
    const table = page.getByRole('region', { name: '最終勢力図', exact: true });
    await table.getByRole('button', { name: /^同じ \d+ 件も見る$/ }).click();
    await expect.poll(rows).toBeGreaterThan(differing);
    await table.getByRole('button', { name: '違いだけにする' }).click();
    await expect.poll(rows).toBe(differing);
    await button('閉じる').click();
    const chronicle = host.querySelector('.iv-chronicle')!;
    expect(chronicle.textContent).toContain('手入れ');

    await button('標本箱（1）').click();
    for (const heading of ['命名された史実名', '手入れの記録', '最終勢力図と生死・断絶']) {
      await expect.poll(text).toContain(heading);
    }
    expect(text()).toContain('命名されなかった大事件');
    await button('この条件で再実行').click();
    await expect.poll(text).toContain('の条件で再実行しました');
  });

  it('独立勢力が生まれても地図・年代記・結末が人物名で表示される', async () => {
    root.unmount();
    const def = independentSnapshot();
    root = createRoot(host);
    root.render(<App worlds={fixtureSource(def)} />);
    const id = def.defaultFocus;
    const name = factionLabel(id, def.world);
    await expect.poll(() => host.querySelector('.iv-map')!.textContent).toContain(`${regionLabel('suruga')}（${name}）`);
    await button('最後まで').click();
    await expect.poll(text).toContain('この世界の結末');
    await button('閉じる').click();
    expect(host.querySelector('.iv-map')!.textContent).toContain(`${regionLabel('suruga')}（${name}）`);
    expect(host.querySelector('.legend')!.textContent).toContain(name);
    expect(`${factionFullLabel(id, def.world)}: ${factionStatusLabel(def.world, id)}`).toBe(`${name}: 存続`);
    expect(text()).not.toMatch(/fac_ind_|\[object|undefined/);
  });

  it('家臣の兵の不参加は101を送信せず、100で再実行する', async () => {
    await button('設定').click();
    const field = page.getByRole('spinbutton', { name: '家臣の兵の不参加（%）' });
    await expect.element(field).toHaveAttribute('max', '100');
    await field.fill('101');
    await button('再実行').click();
    // 標準の検証で送信されず、設定は開いたまま
    await expect.element(field).toBeVisible();
    expect(text()).not.toContain('実験機構: 家臣の兵の不参加');
    await field.fill('100');
    await button('再実行').click();
    await expect.poll(text).toContain('実験機構: 家臣の兵の不参加（%） 100');
  });
});
