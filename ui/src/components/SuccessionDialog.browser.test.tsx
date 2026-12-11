/** 家督交替ダイアログの振る舞い（L3）。短い fixture 世界で UI だけを見る。世界の結果は L4 node（succession.integration.test.ts）。 */
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { App } from '../App';
import type { WorldDef } from '../data/worlds.ts';
import { toIndex, type IntegrationResult } from '../engine/integration/runner.ts';
import { monthLabel } from '../engine/integration/text.ts';
import type { PatternMatch } from '../engine/naming/index.ts';
import { clearSpecimens } from '../state/specimenDb.ts';
import { abdicationWorld, fixtureSource } from '../test-fixtures/worlds.ts';

/** 実行器の結果を差し替える口。既定は実エンジンのまま。 */
const hook = vi.hoisted(() => ({
  transform: null as null | ((result: unknown, interventions: number) => unknown),
}));
vi.mock('../engine/integration/runner.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../engine/integration/runner.ts')>();
  return {
    ...actual,
    runWithNaming: (...args: Parameters<typeof actual.runWithNaming>) => {
      const result = actual.runWithNaming(...args);
      return hook.transform ? hook.transform(result, args[1]?.interventions?.length ?? 0) : result;
    },
  };
});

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
  hook.transform = null;
});

const mount = (def: WorldDef) => root.render(<App worlds={fixtureSource(def)} />);
const FIRST = toIndex(abdicationWorld(1).world.period.start);
const button = (name: string) => page.getByRole('button', { name, exact: true });
const element = (name: string) => [...host.querySelectorAll('button')].find((b) => b.textContent === name)!;
const date = () => host.querySelector('.iv-date')?.textContent ?? '';
const dialog = () => host.querySelector<HTMLDialogElement>('dialog.iv-succession');
const dialogText = () => (dialog()?.open ? dialog()!.textContent ?? '' : '');
const cutIn = () => host.querySelector<HTMLElement>('.iv-cutin');
const chronicle = () => host.querySelector('.iv-chronicle')?.textContent ?? '';
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const poll = (read: () => unknown) => expect.poll(read, { timeout: 10_000, interval: 50 });

async function skipCutIns() {
  while (cutIn()) {
    cutIn()!.click();
    await wait(30);
  }
}
const play = async () => {
  await userEvent.selectOptions(page.getByRole('combobox', { name: '再生速度' }), '速い');
  await button('再生').click();
};
const proceed = () => userEvent.click(element('続ける'));
const toggleSetting = async () => {
  await page.getByRole('button', { name: /設定/ }).click();
  await page.getByRole('checkbox', { name: '家督交替で一時停止' }).click();
  await button('閉じる').click();
};
const kill = async (person: string) => {
  await button('手入れ').click();
  await userEvent.selectOptions(page.getByRole('combobox', { name: '種類' }), 'kill_person');
  await userEvent.selectOptions(page.getByRole('combobox', { name: '人物', exact: true }), person);
  await button('この手入れを投入').click();
};

describe('家督交替ダイアログ', () => {
  it('再生を止めて出し、閉じると再生が続く', async () => {
    mount(abdicationWorld(2));
    await play();
    await poll(dialogText).toContain('北畠家 家督譲渡');
    expect(dialogText()).toContain('生前譲渡');
    expect(dialogText()).toContain('実権は前当主 北畠具教が保つ');
    expect(cutIn()).toBeNull();
    await wait(600);
    expect(date()).toBe(monthLabel(FIRST));
    await proceed();
    await poll(date).toBe(monthLabel(FIRST + 1));
    expect(dialog()).toBeNull();
  });

  it.each(['閉じる', 'Esc'])('同じ月の2件目も %s のあとに開き、すべて閉じると再生が進む', async (how) => {
    mount(abdicationWorld(2, ['azai', 'kitabatake']));
    await play();
    await poll(dialogText).toContain('2件中1件目');
    expect(dialogText()).toContain('浅井家');
    if (how === 'Esc') await userEvent.keyboard('{Escape}');
    else await button('閉じる').click();
    await poll(dialogText).toContain('2件中2件目');
    expect(dialogText()).toContain('北畠家');
    expect(date()).toBe(monthLabel(FIRST));
    await button('閉じる').click();
    await poll(date).toBe(monthLabel(FIRST + 1));
  });

  it('「この月の残りを閉じる」で同じ月の分をまとめて閉じる', async () => {
    mount(abdicationWorld(2, ['azai', 'kitabatake']));
    await play();
    await poll(dialogText).toContain('2件中1件目');
    await button('この月の残りを閉じる').click();
    await poll(date).toBe(monthLabel(FIRST + 1));
    expect(dialog()).toBeNull();
  });

  it.each(['再生', '次の月'])('カットインが先に出て、その間は「次の月」が無効（%s）', async (how) => {
    mount(abdicationWorld(2));
    if (how === '再生') await play();
    else await button('次の月').click();
    await poll(cutIn).not.toBeNull();
    expect(dialog()).toBeNull();
    expect(element('次の月').disabled).toBe(true);
    await button('次の月').click({ force: true });
    expect(date()).toBe(monthLabel(FIRST));
    await skipCutIns();
    await poll(dialogText).toContain('北畠家 家督譲渡');
    expect(dialogText()).toContain(`${monthLabel(FIRST)}の家督交替`);
  });

  it('最終月で待機している間は「再生」「最後まで」が無効で、閉じたあとは最初から再生できる', async () => {
    mount(abdicationWorld(1));
    await play();
    await poll(cutIn).not.toBeNull();
    for (const name of ['再生', '最後まで']) {
      expect(element(name).disabled).toBe(true);
      await button(name).click({ force: true });
    }
    expect(date()).toBe(monthLabel(FIRST));
    await skipCutIns();
    await poll(dialogText).toContain('北畠家 家督譲渡');
    await proceed();
    await poll(() => host.textContent).toContain('この世界の結末');
    await button('閉じる').click();
    await button('再生').click();
    await poll(dialogText).toContain('北畠家 家督譲渡');
  });

  it.each([['途中の月', 2], ['最終月', 1]])('%sのカットイン中に設定をオフにすると、待機中のカードを捨てる', async (_, months) => {
    mount(abdicationWorld(months));
    await play();
    await poll(cutIn).not.toBeNull();
    await toggleSetting();
    if (months > 1) {
      expect(element('次の月').disabled).toBe(false);
    } else {
      expect(element('再生').disabled).toBe(false);
      expect(element('最後まで').disabled).toBe(false);
    }
    await skipCutIns();
    if (months > 1) await poll(date).toBe(monthLabel(FIRST + 1));
    expect(dialog()).toBeNull();
    expect(chronicle()).toContain('家督譲渡');
    if (months === 1) {
      await poll(() => host.textContent).toContain('この世界の結末');
      await button('閉じる').click();
    }
    await toggleSetting();
    await wait(200);
    expect(dialog()).toBeNull();
  });

  it('オフならダイアログを出さずに再生が続き、年代記には残る', async () => {
    mount(abdicationWorld(2));
    await toggleSetting();
    await play();
    await poll(cutIn).not.toBeNull();
    await skipCutIns();
    await poll(date).toBe(monthLabel(FIRST + 1));
    expect(dialog()).toBeNull();
    expect(chronicle()).toContain('家督譲渡');
  });

  it('表示月のつまみで飛び越えると出さない', async () => {
    mount(abdicationWorld(2));
    await page.getByRole('slider', { name: '表示月' }).fill(String(FIRST + 1));
    await poll(date).toBe(monthLabel(FIRST + 1));
    expect(dialog()).toBeNull();
    expect(cutIn()).toBeNull();
  });

  /** 開いているダイアログを順に閉じ、見出しの一覧を返す。 */
  async function drain() {
    const seen: string[] = [];
    while (dialog()?.open) {
      const current = dialog()!;
      seen.push(`${current.querySelector('.note')!.textContent!.slice(0, 7)} ${current.querySelector('h1')!.textContent!.split('家')[0]}`);
      await proceed();
      await wait(30);
    }
    return seen;
  }

  it.each(['全部', '残りを閉じる'])('カットイン中の手入れは待機中のカードを残し、月の順に出す（%s）', async (how) => {
    mount(abdicationWorld(3, ['azai', 'kitabatake']));
    await button('次の月').click();
    await poll(cutIn).not.toBeNull();
    await kill('saito-yoshitatsu');
    await poll(date).toBe(monthLabel(FIRST + 1));
    expect(cutIn()).not.toBeNull();
    await kill('oda-nobunaga');
    await poll(date).toBe(monthLabel(FIRST + 2));
    await skipCutIns();
    await poll(dialogText).toContain('2件中1件目');
    if (how === '残りを閉じる') await button('この月の残りを閉じる').click();
    await wait(30);
    const later = [`${monthLabel(FIRST + 1)} 斎藤`, `${monthLabel(FIRST + 2)} 織田`];
    expect(await drain()).toStrictEqual(how === '全部'
      ? [`${monthLabel(FIRST)} 浅井`, `${monthLabel(FIRST)} 北畠`, ...later] : later);
  });
});

describe('史実との照合の表示', () => {
  type Reference = WorldDef['reference'];
  const item = (faction: string, head: string): Reference['historical_series'][number] => ({
    id: `fixture-${faction}`, window: [FIRST, FIRST + 2], check_type: 'faction_head', params: { faction, head },
    scored_in_fitting: true, verified: true, source_note: 'fixture の出典',
  });
  const withReference = (series: Reference['historical_series'], facts: Reference['reference_facts'] = []): WorldDef => {
    const def = abdicationWorld(1);
    return { ...def, reference: { ...def.reference, historical_series: series, reference_facts: facts } };
  };
  const show = async (def: WorldDef) => {
    mount(def);
    await button('次の月').click();
    await skipCutIns();
    await poll(() => dialog()?.open).toBe(true);
  };

  it('月末の当主が照合データと違えば、帯と根拠を出す', async () => {
    const def = withReference([item('kitabatake', 'kitabatake-tomonori')]);
    await show(def);
    const band = dialog()!.querySelector('.history-diverged')!.textContent!;
    expect(band).toContain(`照合データと不一致（${monthLabel(FIRST)} 月末時点の当主）`);
    for (const part of [`${monthLabel(FIRST)}〜${monthLabel(FIRST + 2)}`, '当主は北畠具教ですが', '当主は 北畠具房 です', 'fixture の出典']) {
      expect(band).toContain(part);
    }
    expect(dialogText()).not.toMatch(/史実と不一致|史実にない|判定できません/);
  });

  it('項目の無い勢力は「判定できません」とだけ出す', async () => {
    await show(withReference([item('takeda', 'takeda-harunobu')]));
    expect(dialogText()).toContain('判定できません');
    expect(dialogText()).not.toContain('照合データと不一致');
  });

  it('参照事実の一致と月末の不一致を同じカードに出す', async () => {
    await show(withReference([item('kitabatake', 'kitabatake-tomonori')], [{
      id: 'fixture-abdication', check_type: 'abdication_with_authority',
      params: { faction: 'kitabatake', predecessor: 'kitabatake-tomonori', successor: 'kitabatake-tomofusa', window: [FIRST, FIRST] },
    }]));
    expect(dialogText()).toContain('史実の家督交替と一致');
    expect(dialogText()).toContain('照合データと不一致');
  });

  it.each([
    ['accepted', '史実のパターン「合成の譲渡」と一致'], ['contested', '命名の照合: 競合'], ['deferred', '命名の照合: 判定保留'],
  ] as const)('命名（%s）の行と月末の不一致を併記する', async (resolution_state, line) => {
    hook.transform = (raw) => {
      const result = raw as IntegrationResult;
      const target = result.chronicle.find((i) => i.kind === 'abdication')!;
      const match = {
        match_id: 'fixture', display_name: '合成の譲渡', primary_incident_id: target.incident_id,
        candidate_incident_ids: [target.incident_id], status: 'exact', resolution_state, diffs: [], missing_info: [],
        // 年代記も同じ照合を描くので、実在のパターン ID と出典の欄を持たせる
        pattern_id: 'pat-1561-yoshitatsu-death', match_confidence: 1,
        source_confidence: { evidence_type: 'unverified', confidence: 'possible', claims_ref: [], source_note: 'fixture' },
      } as unknown as PatternMatch;
      return { ...result, namingReport: { ...result.namingReport!, matches: [match] } };
    };
    await show(withReference([item('kitabatake', 'kitabatake-tomonori')]));
    expect(dialogText()).toContain(line);
    expect(dialog()!.querySelector('.history-diverged')!.textContent).toContain('根拠');
  });

  it.each([['成立しなくなる', false], ['成立するようになる', true]])(
    '手入れ後のカードは手入れ後の実行結果で照合する（参照事実が%s）', async (_, holdsAfter) => {
      // 同じ incident_id のまま、手入れの前後の片方だけ実権者を外して参照事実を不成立にする
      hook.transform = (raw, interventions) => {
        const result = raw as IntegrationResult;
        if ((interventions > 0) === holdsAfter) return result;
        const timeline = {
          first: result.timeline.first, last: result.timeline.last,
          getStateAtMonth: (month: number) => {
            const state = structuredClone(result.timeline.getStateAtMonth(month));
            state.factions.kitabatake.de_facto_leader = null;
            return state;
          },
        };
        return { ...result, timeline };
      };
      const base = withReference([], [{
        id: 'fixture-abdication', check_type: 'abdication_with_authority',
        params: { faction: 'kitabatake', predecessor: 'kitabatake-tomonori', successor: 'kitabatake-tomofusa', window: [FIRST, FIRST] },
      }]);
      // 手入れは翌月に入るので、2 か月の世界にする
      const def = { ...base, world: abdicationWorld(2).world };

      mount(def);
      await button('次の月').click();
      await poll(cutIn).not.toBeNull();
      // カットイン中に投入する。手入れ前に作ったカードは、まだ一度も開いていない
      expect(dialog()).toBeNull();
      await kill('oda-nobunaga');
      await poll(date).toBe(monthLabel(FIRST + 1));
      await skipCutIns();
      await poll(() => dialog()?.open).toBe(true);

      expect(dialog()!.querySelector('h1')!.textContent).toContain('北畠家 家督譲渡');
      expect(dialogText()).toContain(`${monthLabel(FIRST)}の家督交替`);
      expect(dialogText()).toContain(holdsAfter ? '史実の家督交替と一致' : '判定できません');
      expect(dialogText()).not.toContain(holdsAfter ? '判定できません' : '史実の家督交替と一致');
    });
});
