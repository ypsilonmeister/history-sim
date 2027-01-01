/** 年代記の「ログ詳細」。人工の年代記を本物の IncidentPanel へ渡す。 */
import { useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { page } from 'vitest/browser';
import type { Incident, StateDiff } from '../engine/incident/index.ts';
import type { IncidentSimulation } from '../state/useIncidentSimulation.ts';
import * as dialogs from './dialogs.ts';
import { IncidentPanel, type IncidentTab } from './incident/Panel';

const relation: StateDiff = {
  path: 'relations',
  before: { between: ['oda', 'saito'], kind: 'alliance' }, after: { between: ['oda', 'saito'], kind: 'hostile' },
} as unknown as StateDiff;
const incident = (id: string, kind: string, month: number, diffs: StateDiff[] = []) => ({
  incident_id: id, kind, month_index: month, region_id: 'owari', outcome: {}, state_diffs: diffs,
  roles: { actor: 'oda', target: 'owari', factions: ['oda', 'saito'], attacker: 'oda' },
}) as unknown as Incident;

const CHRONICLE = [
  incident('1', 'invasion_launched', 13),
  incident('2', 'intrigue_failed', 13),
  incident('3', 'alliance_rejected', 13),
  incident('4', 'intrigue_exposed', 13, [relation]),
  incident('5', 'infiltration_exposed', 13),
  incident('6', 'retreat', 13),
  incident('7', 'supply_exhausted', 14),
];
const SIM = {
  state: { persons: {}, factions: {}, campaigns: {} }, diff: { added: [], removed: [], changed: [] }, viewMonth: 13, marks: new Map(),
  settings: { interventions: [] },
  run: { chronicle: CHRONICLE, state: { persons: {}, factions: {} }, unverifiedScope: [] },
} as unknown as IncidentSimulation;

function Host() {
  const [tab, setTab] = useState<IncidentTab>('年代記');
  return <IncidentPanel tab={tab} onTab={setTab} sim={SIM} registry={{ patterns: [] } as never}
    details={dialogs} selection={null} onSelect={() => {}} onTool={() => {}} />;
}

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

const rows = () => [...host.querySelectorAll('.iv-chronicle > ol > li[data-kind]')];
const kinds = () => rows().map((li) => li.getAttribute('data-kind'));
const toggle = () => page.getByRole('checkbox', { name: 'ログ詳細' });
const visible = CHRONICLE.filter((i) => i.month_index <= 13).map((i) => i.kind);
const defaults = ['invasion_launched', 'intrigue_exposed', 'retreat'];

describe('年代記のログ詳細', () => {
  it('既定はオフで、失敗した試みを出さず、関係が変わった発覚は変化を併記する', async () => {
    root.render(<Host />);
    await expect.element(toggle()).not.toBeChecked();
    // 前提: 表示月までに隠す出来事がある
    expect(visible).toContain('intrigue_failed');
    expect(kinds()).toStrictEqual(defaults);
    expect(rows()[1].textContent).toMatch(/調略発覚.*同盟 → .*敵対/);
  });

  it('オンで全件になり、タブを往復しても保たれ、オフで戻る', async () => {
    root.render(<Host />);
    await toggle().click();
    await expect.poll(kinds).toStrictEqual(visible);
    await page.getByRole('tab', { name: '戦況' }).click();
    await expect.poll(() => host.querySelector('.iv-chronicle')).toBeNull();
    await page.getByRole('tab', { name: '年代記' }).click();
    await expect.element(toggle()).toBeChecked();
    expect(kinds()).toStrictEqual(visible);
    await toggle().click();
    await expect.poll(kinds).toStrictEqual(defaults);
  });
});
