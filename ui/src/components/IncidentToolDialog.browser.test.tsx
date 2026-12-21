import { createRoot, type Root } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import type { Faction, State } from '../engine/incident/index.ts';
import { IncidentToolDialog } from './IncidentToolDialog';

const faction: Faction = {
  exists: true, status: 'active', head: null, heir_status: 'unknown', treasury_supply: 0,
  maintainable_troops: 0, exhaustion: 0,
};
const active = { ...faction, nominal_house: { host: null, lean_to: null, lean: 0 } };
let root: Root;
let host: HTMLElement;
afterEach(() => {
  root.unmount();
  host.remove();
});

const select = (name: string) => page.getByRole('combobox', { name, exact: true });
const options = (name: string) => [...(select(name).element() as HTMLSelectElement).options];
const choose = (name: string, id: string) => userEvent.selectOptions(select(name), id);
const submit = page.getByRole('button', { name: 'この手入れを投入' });

async function open(factions: State['factions']) {
  const state: State = {
    period: { start: [1, 1], end: [1, 12] }, factions, persons: {}, regions: {}, relations: [], campaigns: {},
  };
  const commit = vi.fn();
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
  root.render(<IncidentToolDialog state={state} targetMonth={13} onCommit={commit} onClose={() => {}} />);
  await choose('種類', 'set_relation');
  return commit;
}

it('人物がいなくても存続中の実勢力を選べ、ペア変更と種類の切替で関係を選び直す', async () => {
  const commit = await open({
    stub: { ...faction, stub: { replace_with: '本データ', schedule: [] } },
    gone: { ...faction, exists: false }, a: active, b: active, c: active,
  });
  await expect.element(select('人物')).not.toBeInTheDocument();
  await expect.element(select('対象')).not.toBeInTheDocument();
  await expect.element(page.getByRole('spinbutton')).not.toBeInTheDocument();
  expect(options('勢力1').map(o => o.value)).toEqual(['a', 'b', 'c']);
  expect(options('勢力2').map(o => o.value)).toEqual(['b', 'c']);
  await expect.element(select('勢力1')).toHaveValue('a');
  await expect.element(select('勢力2')).toHaveValue('b');
  await expect.element(submit).toBeDisabled();
  await choose('関係', 'alliance');
  await submit.click();
  expect(commit.mock.calls).toStrictEqual([[{ kind: 'set_relation', between: ['a', 'b'], relation: 'alliance' }]]);
  await choose('勢力1', 'b');
  await expect.element(select('勢力2')).toHaveValue('a');
  await expect.element(submit).toBeDisabled();
  await choose('関係', 'war');
  await choose('勢力2', 'c');
  await expect.element(select('関係')).toHaveValue('');
  await choose('関係', 'truce');
  await choose('種類', 'set_resource');
  await choose('種類', 'set_relation');
  await expect.element(submit).toBeDisabled();
  await choose('関係', 'clear');
  await submit.click();
  expect(commit.mock.calls[1]).toStrictEqual([{ kind: 'set_relation', between: ['b', 'c'], relation: null }]);
});

it('崩壊した勢力を選ぶと同盟だけが無効になる', async () => {
  await open({ a: active, b: faction });
  expect(options('関係').filter(o => o.disabled).map(o => o.text)).toEqual(['同盟']);
  expect(options('関係').slice(1).map(o => o.text)).toEqual(['交戦', '同盟', '従属', '停戦', '敵対', '解消']);
  await choose('関係', 'subordinate');
  await expect.element(submit).toBeEnabled();
});

it('候補が1勢力だけなら理由を表示して投入を止める', async () => {
  await open({ a: faction });
  await expect.element(page.getByText(/2勢力が必要/)).toBeInTheDocument();
  await expect.element(submit).toBeDisabled();
});
