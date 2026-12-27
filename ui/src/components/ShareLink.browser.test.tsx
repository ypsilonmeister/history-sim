import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import { App } from '../App.tsx';
import { IncidentConfig } from '../engine/incident/index.ts';
import { runWithNaming, toIndex } from '../engine/integration/runner.ts';
import { clearSpecimens, listSpecimens, saveSpecimen } from '../state/specimenDb.ts';
import { makeIncidentSpecimen, type IncidentSettings } from '../state/specimens.ts';
import { makeShareLink } from '../state/shareWorldline.ts';
import { fixtureSource, NATIONAL_SHORT, OKEHAZAMA_SHORT } from '../test-fixtures/worlds.ts';

const originalUrl = location.href;
let host: HTMLDivElement;
let root: Root;
beforeEach(async () => { await clearSpecimens(); host = document.body.appendChild(document.createElement('div')); root = createRoot(host); });
afterEach(() => { root.unmount(); host.remove(); history.replaceState(null, '', originalUrl); vi.restoreAllMocks(); });
const button = (name: string) => page.getByRole('button', { name, exact: true });

describe('共有URLで実際のビューアを開く', () => {
  it.each([OKEHAZAMA_SHORT(), NATIONAL_SHORT()])('$id: 手入れ・機構を復元し、拒否されたコピーは手動選択へ、標本はそのまま', async d => {
    const defs = [OKEHAZAMA_SHORT(), NATIONAL_SHORT()];
    const opts: IncidentSettings = { worldSeed: 35, amplitude: 22, configOverrides: { STRATEGIC_GOAL_ENABLED: 1 },
      interventions: [{ kind: 'set_stat', person_id: d.world.factions[d.defaultFocus].head!, stat: 'leadership', value: 35,
        month_index: toIndex(d.world.period.start) }] };
    const r = runWithNaming(d.world, { ...opts, config: new IncidentConfig(opts.configOverrides), registry: d.registry });
    const saved = makeIncidentSpecimen(r, opts, d.registry, new Date(0), '端末だけの標本', d.id);
    await saveSpecimen(saved);
    const link = makeShareLink(originalUrl, d, opts, r);
    history.replaceState(null, '', link);
    root.render(<App worlds={fixtureSource(...defs)} />);
    await expect.poll(() => host.textContent).toContain('共有リンクの世界線を再現しました');
    expect(host.textContent).toContain('世界線 35｜振幅 22');
    await button('設定').click();
    expect(host.querySelector<HTMLSelectElement>('[name=world]')?.value).toBe(d.id);
    expect(host.querySelector<HTMLInputElement>('[name="mech:STRATEGIC_GOAL_ENABLED"]')?.checked).toBe(true);
    vi.spyOn(navigator, 'clipboard', 'get').mockReturnValue({ writeText: async () => { throw new Error('denied'); } } as unknown as Clipboard);
    await button('この世界線の共有リンクをコピー').click();
    await expect.poll(() => host.textContent).toContain('リンクを選択してコピー');
    const input = host.querySelector<HTMLInputElement>('input[readonly]')!;
    expect(input.value).toBe(link);
    input.focus(); expect(input.selectionEnd! - input.selectionStart!).toBe(link.length);
    expect(await listSpecimens()).toEqual([saved]);
  });
  it('再読み込みを伴わない hash の変更も反映し、通常アンカーでは表示を失わない', async () => {
    const d = OKEHAZAMA_SHORT();
    const at = toIndex(d.world.period.start);
    const linkWithSeed = (worldSeed: number) => {
      const opts: IncidentSettings = { worldSeed, amplitude: 22,
        interventions: [{ kind: 'set_stat', person_id: d.world.factions[d.defaultFocus].head!, stat: 'leadership',
          value: 35, month_index: at }] };
      return new URL(makeShareLink(originalUrl, d, opts, runWithNaming(d.world, { ...opts, registry: d.registry })));
    };
    const link1 = linkWithSeed(24), link2 = linkWithSeed(53);
    const navigate = async (hash: string) => {
      const changed = new Promise<void>(resolve => window.addEventListener('hashchange', () => resolve(), { once: true }));
      location.hash = hash;
      await changed;
    };
    history.replaceState(null, '', link1.pathname + link1.search + '#normal');
    root.render(<App worlds={fixtureSource(d)} />);
    await button('設定').click();
    const seed = host.querySelector<HTMLInputElement>('[name="seed"]')!;
    seed.value = '5';
    await button('再実行').click();
    await expect.poll(() => host.textContent).toContain('世界線 5｜振幅 0');
    const shell = host.querySelector('.iv-shell');
    await navigate('#other-anchor');
    expect(host.querySelector('.iv-shell')).toBe(shell);
    expect(host.textContent).toContain('世界線 5｜振幅 0');

    // query と path は同じ。DOM もテスト実行環境も再読み込みせず、別の共有世界に切り替わる。
    await navigate(link1.hash);
    await expect.poll(() => host.textContent).toContain('世界線 24｜振幅 22');
    await navigate(link2.hash);
    await expect.poll(() => host.textContent).toContain('世界線 53｜振幅 22');
    await navigate('#worldline=broken');
    await expect.poll(() => host.querySelector('[role="alert"]')?.textContent).toContain('共有世界線は開いていません');
    expect(host.querySelector('.iv-shell')).toBeNull();
    await navigate(link1.hash);
    await expect.poll(() => host.textContent).toContain('世界線 24｜振幅 22');
    expect(await listSpecimens()).toEqual([]);
  });
  it('不正リンクは標本箱も通常世界も開かない', async () => {
    history.replaceState(null, '', location.pathname + '?world=okehazama_world#worldline=broken');
    root.render(<App worlds={fixtureSource(OKEHAZAMA_SHORT())} />);
    await expect.poll(() => host.querySelector('[role="alert"]')?.textContent).toContain('共有世界線は開いていません');
    expect(host.querySelector('.iv-shell')).toBeNull();
    expect(await listSpecimens()).toEqual([]);
  });
});
