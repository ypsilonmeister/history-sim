/** 仮勢力の表示と手入れの候補（§11-18）。人工世界を部品へ直接渡す。 */
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import type { Person, Region, State } from '../engine/incident/index.ts';
import type { IncidentSimulation } from '../state/useIncidentSimulation.ts';
import * as dialogs from './dialogs.ts';
import { IncidentPanel, type IncidentTab } from './incident/Panel';
import { IncidentToolDialog } from './IncidentToolDialog';

const region = (controller: string, neighbors: string[]): Region => ({
  controller, occupier: null, occupying_campaign_id: null, occupation_months: 0, neighbors, terrain: 'plain',
  population: 1000, kokudaka: 100, devastation: 0, garrison: 100, mobilizable_troops: 0, supply_stock: 10,
});
const person = (faction: string, name: string): Person => ({
  alive: true, faction, name, role: 'head', active_campaign_id: null,
  stats: { ambition: 50, leadership: 50, valor: 50, intellect: 50, politics: 50, loyalty: 80 },
});
const faction = (head: string) => ({
  exists: true, status: 'active', head, heir_status: 'unknown', treasury_supply: 0, maintainable_troops: 0, exhaustion: 0,
});

const STATE: State = {
  period: { start: [1, 1], end: [1, 12] },
  factions: {
    a: faction('ha'),
    s: { ...faction('hs'), name: '試験', stub: { replace_with: '試験の本データ', schedule: [] } },
  },
  persons: { ha: person('a', '実の人'), hs: person('s', '仮の人') },
  regions: { r_stub: region('s', ['r_real']), r_real: region('a', ['r_stub']) },
  relations: [],
  campaigns: {},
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

const select = (name: string) => page.getByRole('combobox', { name, exact: true });
const options = (name: string) => [...(select(name).element() as HTMLSelectElement).options].map((o) => o.value);
const dialog = (initial?: { person?: string; region?: string }) => root.render(
  <IncidentToolDialog state={STATE} targetMonth={13} initial={initial} onCommit={() => {}} onClose={() => {}} />);

describe('仮勢力の手入れ', () => {
  it('仮勢力の人物では忠誠を選べず、選んだまま切り替えると統率に戻る', async () => {
    dialog({ person: 'ha' });
    await expect.element(select('能力')).toBeInTheDocument();
    await userEvent.selectOptions(select('能力'), 'loyalty');
    await userEvent.selectOptions(select('人物'), 'hs');
    expect(options('能力')).not.toContain('loyalty');
    await expect.element(select('能力')).toHaveValue('leadership');
  });

  it('丈夫さは生年のある人物だけに出て、現在値は50になる', async () => {
    const state = { ...STATE, persons: { ...STATE.persons, ha: { ...STATE.persons.ha, birth_month: 1 } } };
    root.render(<IncidentToolDialog state={state} targetMonth={13} initial={{ person: 'ha' }} onCommit={() => {}} onClose={() => {}} />);
    await expect.element(select('能力')).toBeInTheDocument();
    await userEvent.selectOptions(select('能力'), 'vitality');
    await expect.element(page.getByLabelText('値（現在 50）')).toHaveValue(50);
    await userEvent.selectOptions(select('人物'), 'hs');
    expect(options('能力')).not.toContain('vitality');
    await expect.element(select('能力')).toHaveValue('leadership');
  });

  it('死亡と資源の候補に仮勢力が出ない', async () => {
    dialog({ person: 'hs' });
    await expect.element(select('種類')).toBeInTheDocument();
    await userEvent.selectOptions(select('種類'), 'kill_person');
    expect(options('人物')).toStrictEqual(['ha']);
    await expect.element(select('人物')).toHaveValue('ha');
    await userEvent.selectOptions(select('種類'), 'set_resource');
    expect(options('対象')).toStrictEqual(['r_real']);
    await userEvent.selectOptions(select('対象の種類'), 'faction');
    expect(options('対象')).toStrictEqual(['a']);
  });

  it('初期値の地域が候補外なら先頭の候補にする', async () => {
    dialog({ region: 'r_stub' });
    await expect.element(select('対象')).toHaveValue('r_real');
  });
});

describe('仮勢力の表示', () => {
  const panel = (tab: IncidentTab, regionId = 'r_stub') => {
    const sim = { state: STATE, baselineState: STATE, run: { chronicle: [] }, viewMonth: 13, targetMonth: 13 };
    root.render(<IncidentPanel tab={tab} onTab={() => {}} sim={sim as unknown as IncidentSimulation}
      details={dialogs} registry={{} as never} selection={{ kind: 'region', id: regionId }} onSelect={() => {}} onTool={() => {}} />);
  };
  const tool = () => page.getByRole('button', { name: 'この地域に手入れする' });

  it('勢力欄に仮勢力の印と置き換え予定を出す', async () => {
    panel('勢力');
    await expect.poll(() => host.textContent).toContain('試験家（仮）');
    expect(host.textContent).toContain('仮勢力: 史実の予定で動く。本データに置き換え予定');
    // 置き換え先の内部 ID は画面に出さない
    expect(host.textContent).not.toContain('試験の本データ');
  });

  it('仮勢力の地域では手入れのボタンが無効', async () => {
    panel('地域・城');
    await expect.element(tool()).toBeDisabled();
    panel('地域・城', 'r_real');
    await expect.element(tool()).toBeEnabled();
  });
});
