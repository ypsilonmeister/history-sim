/** 世界・中部シート・開く画面の読み込み中・失敗の振る舞い（Issue #156）。世界の結果は assert しない。 */
import { StrictMode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { App } from '../App';
import { CHUBU_GEO } from '../data/geography.chubu.ts';
import { NATIONAL_GEO } from '../data/geography.regions.ts';
import type { GeoSet } from '../data/geography.ts';
import * as dialogs from './dialogs.ts';
import type { LoadDialogs } from './IncidentViewer';
import type { WorldDef, WorldSource } from '../data/worldDef.ts';
import { runWithNaming, toIndex } from '../engine/integration/runner.ts';
import { clearSpecimens, saveSpecimen } from '../state/specimenDb.ts';
import { makeIncidentSpecimen } from '../state/specimens.ts';
import { independentSnapshot, NATIONAL_SHORT, OKEHAZAMA_SHORT } from '../test-fixtures/worlds.ts';

const FIRST = OKEHAZAMA_SHORT();
const NATIONAL = NATIONAL_SHORT();
const THIRD = independentSnapshot();

type Deferred<T> = { resolve: (value: T) => void; reject: (error: Error) => void };

/** 読み込みの完了と失敗をテストから指示する WorldSource。`loaded` は最初から読み込み済み。 */
function lazySource(defs: WorldDef[], loaded: WorldDef[]) {
  const ready = new Map(loaded.map((d) => [d.id, d]));
  const waiting = new Map<string, Deferred<WorldDef>[]>();
  const byId = new Map(defs.map((d) => [d.id, d]));
  const source: WorldSource = {
    ids: () => [...byId.keys()],
    label: (id) => byId.get(id)?.label,
    initialId: () => defs[0].id,
    get: (id) => ready.get(id),
    load: (id) => (ready.has(id) ? Promise.resolve(ready.get(id)!) : new Promise((resolve, reject) => {
      waiting.set(id, [...waiting.get(id) ?? [], { resolve, reject }]);
    })),
  };
  const settle = async (id: string, ok: boolean) => {
    await expect.poll(() => waiting.get(id)?.length ?? 0).toBeGreaterThan(0);
    const requests = waiting.get(id)!;
    waiting.delete(id);
    if (ok) ready.set(id, byId.get(id)!);
    for (const r of requests) {
      if (ok) r.resolve(byId.get(id)!);
      else r.reject(new Error('offline'));
    }
  };
  return { source, arrive: (d: WorldDef) => settle(d.id, true), fail: (d: WorldDef) => settle(d.id, false) };
}

let root: Root;
let host: HTMLElement;

beforeEach(async () => {
  await clearSpecimens();
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});
afterEach(() => {
  root.unmount();
  host.remove();
});

const button = (name: string) => page.getByRole('button', { name, exact: true });
const text = () => host.textContent ?? '';

const switchTo = async (def: WorldDef) => {
  await button('設定').click();
  await userEvent.selectOptions(page.getByRole('combobox', { name: '世界', exact: true }), def.id);
  await button('再実行').click();
};

const intervene = async () => {
  await button('手入れ').click();
  await userEvent.selectOptions(page.getByRole('combobox', { name: '人物', exact: true }), 'oda-nobunaga');
  await page.getByLabelText(/^値/).fill('0');
  await button('この手入れを投入').click();
  await expect.poll(text).toContain('手入れ 1 件');
};

const saveOtherWorld = async (def: WorldDef) => {
  const run = runWithNaming(def.world, { worldSeed: 0, amplitude: 0, registry: def.registry });
  await saveSpecimen(makeIncidentSpecimen(run, { worldSeed: 0, amplitude: 0, interventions: [] }, def.registry,
    new Date(), '別世界の標本', def.id));
};

describe('起動', () => {
  it('読み込みの間は待ち画面を出し、届いたら地図を表示する', async () => {
    const { source, arrive } = lazySource([FIRST], []);
    root.render(<App worlds={source} />);
    await expect.element(page.getByRole('status')).toHaveTextContent('読み込んでいます…');
    await arrive(FIRST);
    await expect.element(button('設定')).toBeVisible();
    expect(host.querySelector('svg.map')).not.toBeNull();
  });

  it('初回の読み込みに失敗したら、理由と再読み込みを出す', async () => {
    const { source, fail } = lazySource([FIRST], []);
    root.render(<App worlds={source} />);
    await fail(FIRST);
    await expect.element(page.getByRole('alert')).toBeVisible();
    expect(text()).toContain('offline');
    await expect.element(button('再読み込み')).toBeVisible();
  });
});

describe('世界の切り替え', () => {
  it('未読み込みの世界も一覧に出て、失敗したら元の世界と手入れが残る', async () => {
    const { source, fail } = lazySource([FIRST, NATIONAL], [FIRST]);
    root.render(<App worlds={source} />);
    await intervene();
    await button('設定').click();
    const select = page.getByRole('combobox', { name: '世界', exact: true });
    await expect.element(page.getByRole('option', { name: NATIONAL.label })).toBeInTheDocument();
    await userEvent.selectOptions(select, NATIONAL.id);
    await button('再実行').click();
    await expect.poll(text).toContain(`${NATIONAL.label}を読み込んでいます…`);
    expect(text()).toContain('手入れ 1 件');
    await fail(NATIONAL);
    await expect.poll(text).toContain(`${NATIONAL.label}を読み込めませんでした`);
    expect(text()).toContain('手入れ 1 件');
  });

  it('切り替え先で計算できない条件なら、理由を出して元の世界と手入れを残す', async () => {
    const run = runWithNaming(NATIONAL.world, { worldSeed: 0, amplitude: 0, registry: NATIONAL.registry });
    const specimen = makeIncidentSpecimen(run, { worldSeed: 0, amplitude: 0, interventions: [] }, NATIONAL.registry,
      new Date(), '計算できない標本', NATIONAL.id);
    specimen.replay.interventions = [{ kind: 'kill_person', person_id: 'nobody',
      month_index: toIndex(NATIONAL.world.period.start) }];
    await saveSpecimen(specimen);
    root.render(<App worlds={lazySource([FIRST, NATIONAL], [FIRST, NATIONAL]).source} />);
    await intervene();
    await button('標本箱（1）').click();
    await button('この条件で再実行').click();
    await expect.poll(text).toContain(`${NATIONAL.label}ではこの条件を計算できないため、今の世界のままです`);
    expect(text()).toContain('手入れ 1 件');
    await button('設定').click();
    await expect.element(page.getByRole('combobox', { name: '世界', exact: true })).toHaveValue(FIRST.id);
  });

  it('続けて切り替えたら、後から届いた古い要求ではなく最後の要求を表示する', async () => {
    const { source, arrive } = lazySource([FIRST, NATIONAL, THIRD], [FIRST]);
    root.render(<App worlds={source} />);
    await switchTo(NATIONAL);
    await switchTo(THIRD);
    await arrive(THIRD);
    await expect.poll(text).toContain(`${THIRD.label}に切り替えました`);
    await arrive(NATIONAL);
    await button('設定').click();
    await expect.element(page.getByRole('combobox', { name: '世界', exact: true })).toHaveValue(THIRD.id);
  });
});

describe('全国の国の面の読み込み', () => {
  it('届くまでは面も境界線もない地図を出し、届いたら境界線を描く', async () => {
    const requests: Deferred<GeoSet>[] = [];
    const loadNational = () => new Promise<GeoSet>((resolve, reject) => { requests.push({ resolve, reject }); });
    root.render(<App worlds={lazySource([NATIONAL], [NATIONAL]).source} loadNational={loadNational} />);
    await expect.element(button('設定')).toBeVisible();
    await expect.poll(() => requests.length).toBe(1);
    expect(host.querySelector('[data-region="musashi"]')).not.toBeNull();
    expect(host.querySelector('[data-border]')).toBeNull();
    requests[0].resolve(NATIONAL_GEO);
    await expect.poll(() => host.querySelectorAll('[data-border]').length).toBeGreaterThan(0);
  });

  it('失敗は通知する', async () => {
    const loadNational = () => Promise.reject(new Error('offline'));
    root.render(<App worlds={lazySource([NATIONAL], [NATIONAL]).source} loadNational={loadNational} />);
    await expect.poll(text).toContain('国の境界を読み込めませんでした');
  });
});

describe('中部シートの読み込み', () => {
  it('読み込み中は全国のままで、全国を押すと取りやめ、失敗は通知する', async () => {
    const requests: Deferred<GeoSet>[] = [];
    const loadChubu = () => new Promise<GeoSet>((resolve, reject) => { requests.push({ resolve, reject }); });
    root.render(<App worlds={lazySource([NATIONAL], [NATIONAL]).source} loadChubu={loadChubu} />);
    const national = button('全国');
    const chubu = button('中部');
    await chubu.click();
    await expect.element(chubu).toHaveAttribute('aria-busy', 'true');
    await expect.element(national).toHaveAttribute('aria-pressed', 'true');

    await national.click();
    requests[0].resolve(CHUBU_GEO);
    await expect.element(chubu).not.toHaveAttribute('aria-busy');
    await expect.element(national).toHaveAttribute('aria-pressed', 'true');

    await chubu.click();
    requests[1].reject(new Error('offline'));
    await expect.poll(text).toContain('中部の地図を読み込めませんでした');
    await expect.element(national).toHaveAttribute('aria-pressed', 'true');

    await chubu.click();
    requests[2].resolve(CHUBU_GEO);
    await expect.element(chubu).toHaveAttribute('aria-pressed', 'true');
  });
});

describe('開く画面の読み込み', () => {
  const later = () => {
    const requests: Deferred<Awaited<ReturnType<LoadDialogs>>>[] = [];
    const loadDialogs: LoadDialogs = () => new Promise((resolve, reject) => { requests.push({ resolve, reject }); });
    return { requests, loadDialogs };
  };
  const source = () => lazySource([FIRST], [FIRST]).source;
  const openDialogs = () => host.querySelectorAll('dialog[open]').length;

  it('地図を出したら先読みし、届いていれば待たせずに開く', async () => {
    const { requests, loadDialogs } = later();
    root.render(<App worlds={source()} loadDialogs={loadDialogs} />);
    await expect.poll(() => requests.length).toBe(1);
    expect(host.querySelector('svg.map')).not.toBeNull();
    expect(openDialogs()).toBe(0);
    requests[0].resolve(dialogs);
    await button('手入れ').click();
    await expect.element(button('この手入れを投入')).toBeVisible();
  });

  it('届く前に開いたら待ちを出し、届いたら置き換え、閉じるとフォーカスが開いたボタンへ戻る', async () => {
    const { requests, loadDialogs } = later();
    root.render(<App worlds={source()} loadDialogs={loadDialogs} />);
    await button('手入れ').click();
    await expect.element(page.getByRole('dialog', { name: '手入れ', exact: true })).toBeVisible();
    expect(text()).toContain('読み込んでいます…');
    for (const r of requests) r.resolve(dialogs);
    await expect.element(button('この手入れを投入')).toBeVisible();
    expect(openDialogs()).toBe(1);
    await userEvent.keyboard('{Escape}');
    await expect.poll(openDialogs).toBe(0);
    await expect.element(button('手入れ')).toHaveFocus();
  });

  it('設定の先読みが遅れても、届いたら実験機構を選んで再実行できる', async () => {
    const { requests, loadDialogs } = later();
    root.render(<App worlds={source()} loadDialogs={loadDialogs} />);
    await button('設定').click();
    await expect.poll(text).toContain('読み込んでいます…');
    expect(host.querySelector('form.form')).toBeNull();
    for (const r of requests) r.resolve(dialogs);
    const sw = page.getByRole('checkbox', { name: '盟約の破棄' });
    await expect.element(sw).not.toBeChecked();
    await sw.click();
    await button('再実行').click();
    await expect.poll(text).toContain('実験機構: 盟約の破棄');
    await button('設定').click();
    await expect.element(sw).toBeChecked();
  });

  it('届く前に標本を保存したら、届いてから保存し、届かなければその旨を出す', async () => {
    const { requests, loadDialogs } = later();
    root.render(<App worlds={source()} loadDialogs={loadDialogs} />);
    await expect.poll(() => requests.length).toBe(1);
    await button('標本保存').click();
    await expect.poll(() => requests.length).toBe(2);
    requests[1].reject(new Error('offline'));
    await expect.element(button('保存できません')).toHaveAttribute('title', expect.stringContaining('読み込めませんでした'));
    await button('保存できません').click();
    await expect.poll(() => requests.length).toBe(3);
    requests[2].resolve(dialogs);
    await expect.element(button('標本箱（1）')).toBeVisible();
  });

  it('待っている間に閉じたら、届いても開かない', async () => {
    const { requests, loadDialogs } = later();
    root.render(<App worlds={source()} loadDialogs={loadDialogs} />);
    await button('標本箱（0）').click();
    await expect.poll(openDialogs).toBe(1);
    await button('閉じる').click();
    await expect.poll(openDialogs).toBe(0);
    for (const r of requests) r.resolve(dialogs);
    await button('手入れ').click();
    await expect.element(button('この手入れを投入')).toBeVisible();
    expect(openDialogs()).toBe(1);
  });

  it('失敗したら知らせ、再試行で開ける。先読みの失敗だけでは何も出さない', async () => {
    const { requests, loadDialogs } = later();
    root.render(<App worlds={source()} loadDialogs={loadDialogs} />);
    await expect.poll(() => requests.length).toBe(1);
    requests[0].reject(new Error('offline'));
    await button('比較').click();
    await expect.poll(() => requests.length).toBe(2);
    await expect.poll(text).toContain('読み込んでいます…');
    requests[1].reject(new Error('offline'));
    await expect.element(page.getByRole('alert')).toBeVisible();
    expect(text()).toContain('画面を読み込めませんでした');
    await button('再試行').click();
    await expect.poll(() => requests.length).toBe(3);
    requests[2].resolve(dialogs);
    await expect.element(page.getByRole('dialog', { name: '世界線の比較' })).toBeVisible();
    await expect.poll(() => host.querySelectorAll('.iv-table').length).toBeGreaterThan(0);
  });

  it.each([['戦況', '進行中の作戦'], ['勢力', '当主:'], ['地域・城', '支配の移り変わり']])('%sのタブは、失敗したら知らせ、再試行で中身が出る', async (name, shown) => {
    const { requests, loadDialogs } = later();
    root.render(<App worlds={source()} loadDialogs={loadDialogs} />);
    await expect.poll(() => requests.length).toBe(1);
    requests[0].reject(new Error('offline'));
    await page.getByRole('tab', { name }).click();
    await expect.poll(() => requests.length).toBe(2);
    const panel = page.getByRole('tabpanel', { name });
    await expect.element(panel).toHaveTextContent('読み込んでいます…');
    requests[1].reject(new Error('offline'));
    await expect.element(panel).toHaveTextContent(`${name}を読み込めませんでした`);
    await button('再試行').click();
    await expect.poll(() => requests.length).toBe(3);
    requests[2].resolve(dialogs);
    await expect.element(panel).toHaveTextContent(shown);
  });

  it('StrictMode でも、待ちの画面は開いたままで、閉じられる', async () => {
    const { loadDialogs } = later();
    root.render(<StrictMode><App worlds={source()} loadDialogs={loadDialogs} /></StrictMode>);
    await button('手入れ').click();
    await expect.poll(openDialogs).toBe(1);
    await new Promise((resolve) => { setTimeout(resolve, 100); });
    expect(openDialogs()).toBe(1);
    await userEvent.keyboard('{Escape}');
    await expect.poll(openDialogs).toBe(0);
  });
});

describe('別の世界の標本', () => {
  it('標本箱は読み込みを待ち、失敗した世界は勢力名の行と比較の表を出さない', async () => {
    await saveOtherWorld(NATIONAL);
    const { source, fail } = lazySource([FIRST, NATIONAL], [FIRST]);
    root.render(<App worlds={source} />);
    await button('標本箱（1）').click();
    await expect.poll(text).toContain('読み込んでいます…');
    await fail(NATIONAL);
    await expect.poll(text).toContain('命名パターンの版を確認できません');
    expect(text()).toContain('生存:');
    expect(text()).not.toContain('断絶:');
    await page.getByRole('article').getByRole('button', { name: '比較', exact: true }).click();
    await userEvent.selectOptions(page.getByRole('combobox', { name: '左', exact: true }),
      page.getByRole('option', { name: '別世界の標本' }).first());
    await fail(NATIONAL).catch(() => {});
    await expect.element(button('再読み込み')).toBeVisible();
    expect(host.querySelector('.iv-table')).toBeNull();
  });

  it('復元は読み込んでから切り替える', async () => {
    await saveOtherWorld(NATIONAL);
    const { source, arrive } = lazySource([FIRST, NATIONAL], [FIRST]);
    root.render(<App worlds={source} />);
    await button('標本箱（1）').click();
    await arrive(NATIONAL);
    await expect.poll(text).toContain('断絶:');
    await button('この条件で再実行').click();
    await expect.poll(text).toContain('標本「別世界の標本」の条件で再実行しました');
    await button('設定').click();
    await expect.element(page.getByRole('combobox', { name: '世界', exact: true })).toHaveValue(NATIONAL.id);
  });
});
