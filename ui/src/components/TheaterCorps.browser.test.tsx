/** 方面軍の表示（Issue #32）。全国版の初期状態に方面軍を足して部品へ渡し、世界は走らせない。 */
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { page } from 'vitest/browser';
import '../styles/tokens.css';
import '../styles/layout.css';
import '../styles/incident.css';
import { CHUBU_GEO } from '../data/geography.chubu.ts';
import { NATIONAL_GEO } from '../data/geography.regions.ts';
import type { State } from '../engine/incident/index.ts';
import type { IncidentSimulation } from '../state/useIncidentSimulation.ts';
import { NATIONAL_SHORT } from '../test-fixtures/worlds.ts';
import * as dialogs from './dialogs.ts';
import { IncidentPanel, type IncidentTab } from './incident/Panel';
import { ALL_LAYERS, IncidentMap, type Selection } from './StrategicMap';

const FIRST = 18725;
const plain = NATIONAL_SHORT().world as State;
const corps = (faction: string, commander: string, hq: string, since: number) => ({
  [`corps-${faction}-${hq}`]: { id: `corps-${faction}-${hq}`, faction, commander, hq, regions: [hq], formed_month: since, commander_since: since },
});
/** 面のある北信濃と、点で描く局地拠点の山吹城周辺 */
const STATE: State = {
  ...plain,
  theater_corps: {
    ...corps('takeda', 'obu-toramasa', 'shinano_north', FIRST + 3),
    ...corps('amago', 'amago-yoshihisa', 'iwami_yamabuki', FIRST),
  },
};

let root: Root;
let host: HTMLElement;
beforeEach(() => {
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});
afterEach(() => {
  root.unmount();
  host.remove();
});

describe('地図の方面軍', () => {
  const map = (props: Partial<Parameters<typeof IncidentMap>[0]> = {}) => root.render(
    <IncidentMap state={STATE} geo={NATIONAL_GEO} monthEvents={[]} changedRegions={[]} {...props} />);
  const areas = () => [...host.querySelectorAll('[data-corps]')].map((n) => n.getAttribute('data-corps')).sort();
  const names = () => [...host.querySelectorAll('.chip.person.corps text')].map((n) => n.textContent).sort();
  const heads = () => [...host.querySelectorAll('.chip.person:not(.corps)')].map((n) => n.getAttribute('transform'));

  it('受け持ちを縁取り、軍団長の名札を出す。当主の名札は動かさない', async () => {
    map({ state: plain });
    await expect.poll(() => heads().length).toBeGreaterThan(0);
    expect(areas()).toStrictEqual([]);
    map();
    await expect.poll(areas).toStrictEqual(['iwami_yamabuki', 'shinano_north']);
    expect(names()).toStrictEqual(['方面軍 尼子義久', '方面軍 飯富虎昌']);
    // 名札の位置は表示幅で決まる。幅を測り終えた後どうしで比べる
    const withCorps = heads();
    map({ state: plain });
    await expect.poll(areas).toStrictEqual([]);
    expect(heads()).toStrictEqual(withCorps);
    map({ layers: { ...ALL_LAYERS, territory: false, persons: false } });
    await expect.poll(areas).toStrictEqual([]);
    expect(names()).toStrictEqual([]);
  });

  it.each([[390, 844], [1366, 768]])('%i×%i の全国図の標準ズームで、縁が地域を塗りつぶさない', async (width, height) => {
    await page.viewport(width, height);
    host.style.cssText = `width: ${width}px; height: ${height / 2}px`;
    map({ compact: width < 769 });
    const edge = () => host.querySelector<SVGPathElement>('[data-corps="shinano_north"]')!;
    const ratio = () => {
      const box = edge().getBoundingClientRect();
      // 線の半分は地域の外側で、切り抜かれて見えない。両側の縁を足すと線の太さになる
      return parseFloat(getComputedStyle(edge()).strokeWidth) / Math.min(box.width, box.height);
    };
    await expect.poll(areas).toContain('shinano_north');
    expect(getComputedStyle(edge()).vectorEffect).toBe('non-scaling-stroke');
    await expect.poll(ratio).toBeLessThan(0.15);
  });

  it('中部シートでは、そのシートにある受け持ちだけを出す', async () => {
    map({ geo: CHUBU_GEO });
    await expect.poll(areas).toStrictEqual(['shinano_north']);
    expect(names()).toStrictEqual(['方面軍 飯富虎昌']);
  });

  it.each<[string, Selection]>([
    ['家', { kind: 'faction', id: 'takeda' }],
    ['地域', { kind: 'region', id: 'shinano_north' }],
    ['人物', { kind: 'person', id: 'obu-toramasa' }],
  ])('スマホ幅の俯瞰では縁取りだけを出し、%sを選ぶとその軍団長の名札が出る', async (_, selection) => {
    map({ compact: true });
    await expect.poll(areas).toStrictEqual(['iwami_yamabuki', 'shinano_north']);
    expect(names()).toStrictEqual([]);
    map({ compact: true, selection });
    await expect.poll(names).toStrictEqual(['方面軍 飯富虎昌']);
  });
});

describe('情報パネルの方面軍', () => {
  const picked: Selection[] = [];
  const panel = (tab: IncidentTab, selection: Selection, state = STATE) => {
    const sim = {
      state, baselineState: state, baseline: { state }, viewMonth: FIRST + 4, targetMonth: null,
      settings: { interventions: [] }, run: { state, chronicle: [], first: FIRST },
    };
    root.render(<IncidentPanel tab={tab} onTab={() => {}} sim={sim as unknown as IncidentSimulation} details={dialogs}
      registry={{} as never} selection={selection} onSelect={(s) => picked.push(s)} onTool={() => {}} />);
  };
  const body = () => host.querySelector('[role="tabpanel"]')?.textContent ?? '';

  it('戦況に一覧を出し、軍団長を押すと人物を選ぶ。無ければ「ありません」', async () => {
    panel('戦況', null);
    await expect.poll(body).toMatch(/武田: 北信濃（軍団長 飯富虎昌、\s*1560-08から、家の兵の\d+%）/);
    expect(body()).toMatch(/尼子: 山吹城周辺（軍団長 尼子義久、\s*開始時から、/);
    expect(body()).toContain('史実の任命ではありません');
    await page.getByRole('button', { name: '飯富虎昌' }).click();
    expect(picked.at(-1)).toStrictEqual({ kind: 'person', id: 'obu-toramasa' });
    panel('戦況', null, plain);
    await expect.poll(body).not.toContain('軍団長');
    expect(body()).toMatch(/方面軍ありません/);
  });

  it('勢力・地域・人物の欄に出し、方面軍のない地域と人物には出さない', async () => {
    panel('勢力', { kind: 'faction', id: 'takeda' });
    await expect.poll(() => host.querySelector('.paper.focus')?.textContent).toContain('方面軍: 北信濃（軍団長 飯富虎昌、1560-08から');
    expect(host.querySelectorAll('.paper').length).toBeGreaterThan(2);
    expect(body().match(/方面軍:/g)).toHaveLength(2);
    panel('地域・城', { kind: 'region', id: 'shinano_north' });
    await expect.poll(body).toContain('方面軍: 軍団長 飯富虎昌（1560-08から');
    panel('地域・城', { kind: 'region', id: 'kai' });
    await expect.poll(body).not.toContain('軍団長');
    panel('人物', { kind: 'person', id: 'obu-toramasa' });
    await expect.poll(body).toContain('方面軍の軍団長: 北信濃（1560-08から');
    panel('人物', { kind: 'person', id: 'takeda-harunobu' });
    await expect.poll(body).not.toContain('軍団長');
  });
});
