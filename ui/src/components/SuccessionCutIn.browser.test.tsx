/** 家督交替カットインの振る舞い（L3）。短い fixture 世界で UI だけを見る。世界の結果は L4 node（succession.integration.test.ts）。 */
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
import { computed } from '../test-fixtures/computed.ts';

/** 実行器の結果を差し替える口。既定は実エンジンのまま。 */
const hook = vi.hoisted(() => ({
  transform: null as null | ((result: unknown, interventions: number) => unknown),
}));
vi.mock('../engine/integration/runner.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../engine/integration/runner.ts')>();
  return {
    ...actual,
    // 画面の実行はすべて startRun を通る。差し替えるのは全計算後の結果（テストは計算の完了を待つ）
    startRun: (...args: Parameters<typeof actual.startRun>) => {
      const steps = actual.startRun(...args);
      return { ...steps, finish: () => {
        const result = steps.finish();
        return (hook.transform ? hook.transform(result, args[1]?.interventions?.length ?? 0) : result) as typeof result;
      } };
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

const mount = async (def: WorldDef) => {
  root.render(<App worlds={fixtureSource(def)} />);
  await computed();
};
const FIRST = toIndex(abdicationWorld(1).world.period.start);
const button = (name: string) => page.getByRole('button', { name, exact: true });
const element = (name: string) => [...host.querySelectorAll('button')].find((b) => b.textContent === name)!;
const date = () => host.querySelector('.iv-date')?.textContent ?? '';
const succession = () => host.querySelector<HTMLElement>('.iv-succession');
const cardText = () => succession()?.textContent ?? '';
const cutIn = () => host.querySelector<HTMLElement>('.iv-cutin');
const chronicle = () => host.querySelector('.iv-chronicle')?.textContent ?? '';
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const poll = (read: () => unknown) => expect.poll(read, { timeout: 10_000, interval: 50 });

async function skipOtherCutIns() {
  await poll(cutIn).not.toBeNull();
  while (cutIn() && !succession()) {
    cutIn()!.click();
    await wait(30);
  }
}
const play = async () => {
  await userEvent.selectOptions(page.getByRole('combobox', { name: '再生速度' }), '速い');
  await button('再生').click();
};
const kill = async (person: string) => {
  await button('手入れ').click();
  await userEvent.selectOptions(page.getByRole('combobox', { name: '種類' }), 'kill_person');
  await userEvent.selectOptions(page.getByRole('combobox', { name: '人物', exact: true }), person);
  await button('この手入れを投入').click();
};

describe('家督交替カットイン', () => {
  it('「飛ばす」で同月4件を順に確認すると再生が続く', async () => {
    hook.transform = (raw) => {
      const result = raw as IntegrationResult;
      const chronicle = result.chronicle.flatMap((incident) => incident.kind === 'abdication'
        ? Array.from({ length: 4 }, (_, i) => ({ ...incident, incident_id: `${incident.incident_id}-${i}` }))
        : [incident]);
      return { ...result, chronicle };
    };
    await mount(abdicationWorld(2));
    await play();
    await poll(cardText).toContain('4件中1件目');
    for (let i = 1; i <= 4; i++) {
      await poll(cardText).toContain(`4件中${i}件目`);
      expect(date()).toBe(monthLabel(FIRST));
      await button('飛ばす').click();
    }
    await poll(date).toBe(monthLabel(FIRST + 1));
    expect(succession()).toBeNull();
  });

  it.each(['再生', '次の月'])('他のカットインの後に交替を出し、「次の月」で進む（%s）', async (how) => {
    await mount(abdicationWorld(2));
    const camera = () => host.querySelector<SVGGElement>('.camera')?.style.transform;
    await poll(camera).toBeTruthy();
    const original = camera();
    if (how === '再生') await play();
    else await button('次の月').click();
    await poll(cutIn).not.toBeNull();
    expect(succession()).toBeNull();
    expect(element('次の月').disabled).toBe(false);
    await skipOtherCutIns();
    await poll(cardText).toContain('北畠家 家督譲渡');
    expect(cardText()).toContain(`${monthLabel(FIRST)}の家督交替`);
    expect(cardText()).toContain('生前譲渡');
    expect(succession()!.dataset.focused).toBeUndefined();
    expect(camera()).toBe(original);
    await button('次の月').click();
    await poll(date).toBe(monthLabel(FIRST + 1));
  });

  it('表示月のつまみで飛び越えると出さない', async () => {
    await mount(abdicationWorld(2));
    await page.getByRole('slider', { name: '表示月' }).fill(String(FIRST + 1));
    await poll(date).toBe(monthLabel(FIRST + 1));
    expect(succession()).toBeNull();
    expect(cutIn()).toBeNull();
  });

  it('手入れ後は対象月の交替だけを出す', async () => {
    await mount(abdicationWorld(3, ['azai', 'kitabatake']));
    await button('次の月').click();
    await poll(cutIn).not.toBeNull();
    await kill('saito-yoshitatsu');
    await poll(date).toBe(monthLabel(FIRST + 1));
    expect(cutIn()).not.toBeNull();
    await kill('oda-nobunaga');
    await poll(date).toBe(monthLabel(FIRST + 2));
    await skipOtherCutIns();
    await poll(cardText).toContain('織田家');
    expect(cardText()).toContain(`${monthLabel(FIRST + 2)}の家督交替`);
    await button('飛ばす').click();
    expect(cutIn()).toBeNull();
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
    await mount(def);
    await button('次の月').click();
    await skipOtherCutIns();
    await poll(succession).not.toBeNull();
  };

  it('月末の当主が照合データと違えば、帯と根拠を出す', async () => {
    const def = withReference([item('kitabatake', 'kitabatake-tomonori')]);
    await show(def);
    const band = succession()!.querySelector('.history-diverged')!.textContent!;
    expect(band).toContain(`照合データと不一致（${monthLabel(FIRST)} 月末時点の当主）`);
    for (const part of [`${monthLabel(FIRST)}〜${monthLabel(FIRST + 2)}`, '当主は北畠具教ですが', '当主は 北畠具房 です', 'fixture の出典']) {
      expect(band).toContain(part);
    }
    expect(cardText()).not.toMatch(/史実と不一致|史実にない|判定できません/);
  });

  it('項目の無い勢力は「判定できません」とだけ出す', async () => {
    await show(withReference([item('takeda', 'takeda-harunobu')]));
    expect(cardText()).toContain('判定できません');
    expect(cardText()).not.toContain('照合データと不一致');
  });

  it('参照事実の一致と月末の不一致を同じカードに出す', async () => {
    await show(withReference([item('kitabatake', 'kitabatake-tomonori')], [{
      id: 'fixture-abdication', check_type: 'abdication_with_authority',
      params: { faction: 'kitabatake', predecessor: 'kitabatake-tomonori', successor: 'kitabatake-tomofusa', window: [FIRST, FIRST] },
    }]));
    expect(cardText()).toContain('史実の家督交替と一致');
    expect(cardText()).toContain('照合データと不一致');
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
    expect(cardText()).toContain(line);
    expect(succession()!.querySelector('.history-diverged')!.textContent).toContain('根拠');
  });

  it.each([['成立しなくなる', false], ['成立するようになる', true]])(
    '手入れ後のカードは手入れ後の実行結果で照合する（参照事実が%s）', async (_, holdsAfter) => {
      // 同じ incident_id のまま、手入れの前後の片方だけ実権者を外して参照事実を不成立にする
      hook.transform = (raw, interventions) => {
        const result = raw as IntegrationResult;
        if ((interventions > 0) === holdsAfter) return result;
        const timeline = {
          first: result.timeline.first, last: result.timeline.last, through: result.timeline.through,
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
      await mount(base);
      await addIntervention();
      await poll(date).toBe(monthLabel(FIRST));
      await skipOtherCutIns();
      await poll(succession).not.toBeNull();

      expect(succession()!.querySelector('h2')!.textContent).toContain('北畠家 家督譲渡');
      expect(cardText()).toContain(`${monthLabel(FIRST)}の家督交替`);
      expect(cardText()).toContain(holdsAfter ? '史実の家督交替と一致' : '判定できません');
      expect(cardText()).not.toContain(holdsAfter ? '判定できません' : '史実の家督交替と一致');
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
  await mount(def);
  await button('次の月').click();
  await poll(cutIn).not.toBeNull();
  const named = kind === '死去継承';
  const style = named && frameStyle('main.iv-map');
  if (named) expect(cutIn()!.dataset.type).toMatch(/^(exact|partial)$/);
  await skipOtherCutIns();
  await poll(succession).not.toBeNull();
  const actual = frameStyle('main.iv-map');
  if (named) expect(actual).toEqual(style);
  const month = toIndex(def.world.period.start);
  const card = successionCardsFor(run!, def, month)[0];
  const state = run!.timeline.getStateAtMonth(month);
  for (const line of [successionTitle(card, state), ...authorityLines(card, state),
    ...contextLines(card, state), eventLine(card.history)]) {
    if (line) expect(cardText()).toContain(line);
  }
});

it.each([
  [1366, 768], [390, 844], [360, 640], [844, 390],
] as const)('%d×%dで本文をスクロールして飛ばせる', async (width, height) => {
  const original = [innerWidth, innerHeight] as const;
  await page.viewport(width, height);
  try {
    await mount(abdicationWorld(3, ['azai', 'kitabatake']));
    await addIntervention();
    await poll(cutIn).not.toBeNull();
    await button('再生').click();
    await skipOtherCutIns();
    await poll(cardText).toContain('2件中1件目');
    for (const title of ['浅井家', '北畠家']) {
      await poll(cardText).toContain(title);
      await wait(350);
      const panel = succession()!.querySelector('.cutin-panel')!;
      expect(panel.scrollWidth).toBeLessThanOrEqual(panel.clientWidth);
      const next = element('飛ばす');
      const r = next.getBoundingClientRect();
      expect(r.top >= 0 && r.bottom <= height && r.left >= 0 && r.right <= width).toBe(true);
      expect(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)).toBe(next);
      panel.scrollTop = panel.scrollHeight;
      expect(panel.scrollTop + panel.clientHeight).toBeGreaterThanOrEqual(panel.scrollHeight - 1);
      await button('飛ばす').click();
    }
    await poll(date).toBe(monthLabel(FIRST + 1));
  } finally {
    await page.viewport(...original);
  }
}, 15000);

it.each([
  [1366, 768], [390, 844], [360, 640], [844, 390],
] as const)('%d×%dで印が日付に重ならず、家督譲渡の肖像と名前が送らずに見える', async (width, height) => {
  const original = [innerWidth, innerHeight] as const;
  await page.viewport(width, height);
  try {
    await mount(abdicationWorld(2));
    await button('次の月').click();
    await skipOtherCutIns();
    await poll(succession).not.toBeNull();
    await Promise.all(succession()!.querySelector('.cutin-panel')!.getAnimations().map((a) => a.finished));
    const date = succession()!.querySelector('small')!.getBoundingClientRect();
    const seal = succession()!.querySelector('.seal')!.getBoundingClientRect();
    expect(date.right <= seal.left || date.bottom <= seal.top).toBe(true);
    const names = [...succession()!.querySelectorAll('.cutin-people figcaption')];
    expect(names).toHaveLength(2);
    for (const name of names) {
      const r = name.getBoundingClientRect();
      expect(document.elementFromPoint(r.x + r.width / 2, r.bottom - 2)).toBe(name);
    }
  } finally {
    await page.viewport(...original);
  }
});

async function addIntervention() {
  await button('手入れ').click();
  await userEvent.selectOptions(page.getByRole('combobox', { name: '人物', exact: true }), 'oda-nobunaga');
  await page.getByLabelText(/^値/).fill('30');
  await button('この手入れを投入').click();
}

it('月移動・手入れを操作できる', async () => {
  const original = [innerWidth, innerHeight] as const;
  await page.viewport(1366, 768);
  try {
    await mount(abdicationWorld(3, ['azai', 'kitabatake']));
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

it.each([2, 1])('%dか月の世界で家督交替を無操作で通過する', async (months) => {
  await mount(abdicationWorld(months));
  await play();
  await poll(cardText).toContain('実権は前当主 北畠具教が保つ');
  expect(chronicle()).toContain('家督譲渡');
  if (months === 2) await poll(date).toBe(monthLabel(FIRST + 1));
  else await poll(() => host.textContent).toContain('この世界の結末');
  expect(succession()).toBeNull();
}, 20000);

it.each(['一時停止', '次の月', '設定', '表示月', '手入れ'])('交替中も%sを操作できる', async (name) => {
  await mount(abdicationWorld(3));
  await play();
  await skipOtherCutIns();
  await poll(cardText).toContain('実権は前当主 北畠具教が保つ');
  expect(host.querySelector('dialog[open]')).toBeNull();
  expect(document.activeElement).toBe(host.querySelector('.play'));
  if (name === '表示月') {
    const slider = host.querySelector('input[aria-label="表示月"]')!;
    const rect = slider.getBoundingClientRect();
    await userEvent.click(slider, { position: { x: rect.width * 2 / 3, y: rect.height / 2 } });
  } else await button(name).click();
  if (name === '表示月' || name === '次の月') await poll(date).toBe(monthLabel(FIRST + 1));
  else if (name === '一時停止') await poll(() => element('再生')).toBeTruthy();
  else await expect.element(button('閉じる')).toBeVisible();
});

it.each(['再生', '最後まで'])('最終月の交替中も%sを操作できる', async (name) => {
  await mount(abdicationWorld(1));
  await play();
  await skipOtherCutIns();
  await poll(cardText).toContain('実権は前当主 北畠具教が保つ');
  expect(element(name).disabled).toBe(false);
  await button(name).click();
  expect(host.querySelector('.iv-succession')).toBeNull();
  if (name === '再生') await poll(date).not.toBe(monthLabel(FIRST));
  else await poll(() => host.textContent).toContain('この世界の結末');
});
