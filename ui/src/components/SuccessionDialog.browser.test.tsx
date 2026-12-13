/** 家督交替ダイアログの振る舞い（L3）。短い fixture 世界で UI だけを見る。世界の結果は L4 node（succession.integration.test.ts）。 */
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import '../styles/tokens.css';
import '../styles/layout.css';
import '../styles/animations.css';
import '../styles/incident.css';
import { authorityLines, contextLines, eventLine, successionCardsFor, successionTitle } from '../adapter/successionView.ts';
import { App } from '../App';
import type { WorldDef } from '../data/worlds.ts';
import { toIndex, type IntegrationResult } from '../engine/integration/runner.ts';
import { monthLabel } from '../engine/integration/text.ts';
import type { PatternMatch } from '../engine/naming/index.ts';
import { clearSpecimens } from '../state/specimenDb.ts';
import { abdicationWorld, fixtureSource, OKEHAZAMA_SHORT } from '../test-fixtures/worlds.ts';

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
  host.id = 'root';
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
const dialog = () => host.querySelector<HTMLDialogElement>('dialog.succession-host');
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
    await wait(3300);
    await userEvent.click(dialog()!, { position: { x: 3, y: 3 } });
    await userEvent.click(dialog()!.querySelector('h2')!);
    expect(dialogText()).toContain('北畠家 家督譲渡');
    expect(date()).toBe(monthLabel(FIRST));
    await proceed();
    await poll(date).toBe(monthLabel(FIRST + 1));
    expect(dialog()).toBeNull();
  });

  it('再生後に Esc だけで同月4件を順に確認すると再生が続く', async () => {
    hook.transform = (raw) => {
      const result = raw as IntegrationResult;
      const chronicle = result.chronicle.flatMap((incident) => incident.kind === 'abdication'
        ? Array.from({ length: 4 }, (_, i) => ({ ...incident, incident_id: `${incident.incident_id}-${i}` }))
        : [incident]);
      return { ...result, chronicle };
    };
    mount(abdicationWorld(2));
    await play();
    await poll(dialogText).toContain('4件中1件目');
    const hostDialog = dialog()!;
    for (let i = 1; i <= 4; i++) {
      await poll(() => hostDialog.textContent).toContain(`4件中${i}件目`);
      expect(hostDialog.open).toBe(true);
      expect(hostDialog.matches(':modal')).toBe(true);
      expect(document.activeElement).toBe(element('続ける'));
      expect(date()).toBe(monthLabel(FIRST));
      await userEvent.keyboard('{Escape}');
    }
    await poll(date).toBe(monthLabel(FIRST + 1));
    expect(dialog()).toBeNull();
  });

  it('Esc の長押しでは送らず、取り消せない閉鎖要求の後も次のカードを表示する', async () => {
    mount(abdicationWorld(2, ['azai', 'kitabatake']));
    await play();
    await poll(dialogText).toContain('2件中1件目');
    const current = dialog()!;
    const repeat = new KeyboardEvent('keydown', { key: 'Escape', repeat: true, bubbles: true, cancelable: true });
    element('続ける').dispatchEvent(repeat);
    expect(repeat.defaultPrevented).toBe(true);
    await wait(30);
    expect(dialogText()).toContain('2件中1件目');

    // 取り消し不可の cancel に続いてブラウザが dialog を閉じるケースを再現する。
    current.dispatchEvent(new Event('cancel', { cancelable: false }));
    current.close();
    await poll(dialogText).toContain('2件中2件目');
    expect(current.matches(':modal')).toBe(true);
    expect(document.activeElement).toBe(element('続ける'));
    await proceed();
    await poll(date).toBe(monthLabel(FIRST + 1));
  });

  it.each(['続ける', 'Esc'])('同じ月の2件目も %s のあとに開き、すべて閉じると再生が進む', async (how) => {
    mount(abdicationWorld(2, ['azai', 'kitabatake']));
    await play();
    await poll(dialogText).toContain('2件中1件目');
    expect(dialogText()).toContain('浅井家');
    if (how === 'Esc') await userEvent.keyboard('{Escape}');
    else await button('続ける').click();
    await poll(dialogText).toContain('2件中2件目');
    expect(dialogText()).toContain('北畠家');
    expect(date()).toBe(monthLabel(FIRST));
    await button('続ける').click();
    await poll(date).toBe(monthLabel(FIRST + 1));
  });

  it('「この月の残りを閉じる」で同じ月の分をまとめて閉じる', async () => {
    mount(abdicationWorld(2, ['azai', 'kitabatake']));
    await play();
    await poll(dialogText).toContain('2件中1件目');
    await button('この月の残りを閉じる').click();
    await poll(() => document.activeElement === host.querySelector('.play')).toBe(true);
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
      seen.push(`${current.querySelector('small')!.textContent!.slice(0, 7)} ${current.querySelector('h2')!.textContent!.split('家')[0]}`);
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

      expect(dialog()!.querySelector('h2')!.textContent).toContain('北畠家 家督譲渡');
      expect(dialogText()).toContain(`${monthLabel(FIRST)}の家督交替`);
      expect(dialogText()).toContain(holdsAfter ? '史実の家督交替と一致' : '判定できません');
      expect(dialogText()).not.toContain(holdsAfter ? '判定できません' : '史実の家督交替と一致');
    });
});

function frameStyle(selector: string) {
  const panel = host.querySelector(selector + ' .cutin.rank-S > .cutin-panel')!;
  const { backgroundColor, color, border } = getComputedStyle(panel);
  const { fontFamily, fontSize } = getComputedStyle(panel.querySelector('h2')!);
  return { backgroundColor, color, border, fontFamily, fontSize };
}

it.each([
  ['死去継承', OKEHAZAMA_SHORT()], ['生前譲渡', abdicationWorld(2)],
] as const)('%s の本文と枠', async (kind, def) => {
  let run: IntegrationResult;
  hook.transform = (raw) => (run = raw as IntegrationResult);
  mount(def);
  await button('次の月').click();
  await poll(cutIn).not.toBeNull();
  const named = kind === '死去継承';
  const style = named && frameStyle('main.iv-map');
  if (named) expect(cutIn()!.dataset.type).toMatch(/^(exact|partial)$/);
  await skipCutIns();
  await poll(() => dialog()?.open).toBe(true);
  const actual = frameStyle('dialog.succession-host:modal');
  if (named) expect(actual).toEqual(style);
  const month = toIndex(def.world.period.start);
  const card = successionCardsFor(run!, def, month)[0];
  const state = run!.timeline.getStateAtMonth(month);
  for (const line of [successionTitle(card, state), ...authorityLines(card, state),
    ...contextLines(card, state), eventLine(card.history)]) {
    if (line) expect(dialogText()).toContain(line);
  }
});

it('カード送りでモーダルを保ち、キーボードの選択と復帰先を示す', async () => {
  mount(abdicationWorld(3, ['azai', 'kitabatake']));
  await play();
  const player = host.querySelector('.play');
  await poll(dialogText).toContain('2件中1件目');
  const first = dialog()!;
  const next = element('続ける');
  expect(document.activeElement).toBe(next);
  for (const [keys, name] of [['{Tab}', 'この月の残りを閉じる'], ['{Shift>}{Tab}{/Shift}', '続ける']]) {
    await userEvent.keyboard(keys);
    const target = element(name);
    expect(document.activeElement).toBe(target);
    expect(target.matches(':focus-visible')).toBe(true);
    const css = getComputedStyle(target);
    expect([css.outlineStyle, css.outlineWidth, css.outlineOffset, css.outlineColor])
      .toEqual(['solid', '3px', '1px', 'rgb(31, 27, 24)']);
    expect(getComputedStyle(target.closest('.row')!).backgroundColor).toBe('rgb(242, 234, 217)');
  }
  await proceed();
  await poll(dialogText).toContain('2件中2件目');
  expect(dialog()).toBe(first);
  expect(element('続ける')).not.toBe(next);
  expect(document.activeElement).toBe(element('続ける'));
  await userEvent.click(first, { position: { x: 5, y: 5 } });
  await userEvent.keyboard('{Escape}');
  await poll(() => document.activeElement === player).toBe(true);
});

it.each([
  [1366, 768, false], [390, 844, false], [390, 844, true], [844, 390, false],
] as const)('%d×%d（パネル展開 %s）で背後の入力を遮断する', async (width, height, expanded) => {
  const original = [innerWidth, innerHeight] as const;
  await page.viewport(width, height);
  try {
    mount(abdicationWorld(3, ['azai', 'kitabatake']));
    await addIntervention();
    await poll(cutIn).not.toBeNull();
    await button('再生').click();
    if (expanded) await button('▲ 広げる').click();
    await skipCutIns();
    await poll(dialogText).toContain('2件中1件目');
    await wait(350);
    const logs = () => host.querySelector('.iv-interventions')?.textContent;
    const before = [date(), logs(), dialogText()];
    expect(logs()).toContain('削除');
    const targets = width === 1366
      ? ['最初へ', '前の月', '最後まで', '表示月', '削除', 'すべて消す', '手入れ', '設定']
      : [expanded ? '削除' : '最初へ'];
    for (const name of targets) {
      const target = name === '表示月' ? host.querySelector('input[aria-label="表示月"]')! : element(name);
      expect(target.matches(':enabled')).toBe(true);
      const rect = target.getBoundingClientRect();
      const position = { x: rect.left + rect.width * (name === '表示月' ? 0.9 : 0.5), y: rect.top + rect.height / 2 };
      const hit = document.elementFromPoint(position.x, position.y)!;
      expect(hit.closest('button'), name).toBeNull();
      await userEvent.click(dialog()!, { position });
      expect([date(), logs(), dialogText()]).toEqual(before);
      expect(host.querySelectorAll('dialog[open]')).toHaveLength(1);
    }
    for (const title of ['浅井家', '北畠家']) {
      await poll(dialogText).toContain(title);
      await wait(350);
      const panel = dialog()!.querySelector('.cutin-panel')!;
      expect(panel.scrollWidth).toBeLessThanOrEqual(panel.clientWidth);
      const next = element('続ける');
      const r = next.getBoundingClientRect();
      expect(r.top >= 0 && r.bottom <= height && r.left >= 0 && r.right <= width).toBe(true);
      expect(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)).toBe(next);
      await proceed();
    }
    expect(host.querySelector('.sheet-open') !== null).toBe(expanded);
    await poll(date).toBe(monthLabel(FIRST + 1));
    if (expanded) {
      await button('削除').click();
      await poll(logs).toBeUndefined();
    } else {
      await button('最初へ').click();
      await poll(date).not.toBe(monthLabel(FIRST + 1));
    }
  } finally {
    await page.viewport(...original);
  }
}, 15000);

async function addIntervention() {
  await button('手入れ').click();
  await userEvent.selectOptions(page.getByRole('combobox', { name: '人物', exact: true }), 'oda-nobunaga');
  await page.getByLabelText(/^値/).fill('30');
  await button('この手入れを投入').click();
}

it('確認画面がなければ月移動・設定・手入れを操作できる', async () => {
  const original = [innerWidth, innerHeight] as const;
  await page.viewport(1366, 768);
  try {
    mount(abdicationWorld(3, ['azai', 'kitabatake']));
    await toggleSetting();
    for (const name of ['削除', 'すべて消す']) {
      await addIntervention();
      await button(name).click();
      await poll(() => host.querySelector('.iv-interventions')).toBeNull();
    }
    expect(date()).toBe(monthLabel(FIRST + 1));
    await button('前の月').click();
    await poll(date).toBe(monthLabel(FIRST));
    await button('最初へ').click();
    await poll(date).not.toBe(monthLabel(FIRST));
    const slider = host.querySelector('input[aria-label="表示月"]')!;
    const rect = slider.getBoundingClientRect();
    await userEvent.click(slider, { position: { x: rect.width * 0.9, y: rect.height / 2 } });
    await poll(date).toBe(monthLabel(FIRST + 2));
    await button('閉じる').click();
    await button('最初へ').click();
    await button('最後まで').click();
    await poll(date).toBe(monthLabel(FIRST + 2));
  } finally {
    await page.viewport(...original);
  }
}, 15000);
