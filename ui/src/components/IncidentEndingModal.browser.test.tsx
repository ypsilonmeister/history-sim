/** 結末の画面で、史実とのずれと、登録した史実と照合できなかっただけの大事件を分けて見せる（L3）。 */
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { runWithNaming, toIndex } from '../engine/integration/runner.ts';
import type { WorldDef } from '../data/worldDef.ts';
import { OKEHAZAMA_SHORT } from '../test-fixtures/worlds.ts';
import { IncidentEndingModal } from './IncidentEndingModal';

const DEF = OKEHAZAMA_SHORT();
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

const section = (name: string) => host.querySelector(`.iv-ending section[aria-label="${name}"]`)?.textContent;
async function show(def: WorldDef, leadership?: number) {
  const interventions = leadership === undefined ? [] : [{
    month_index: toIndex(def.world.period.start), kind: 'set_stat', person_id: 'oda-nobunaga', stat: 'leadership', value: leadership,
  }];
  const run = runWithNaming(def.world, { worldSeed: 0, amplitude: 0, interventions, registry: def.registry });
  const noop = () => undefined;
  root.render(<IncidentEndingModal run={run} baseline={run} def={def} interventions={[]} savedNote=""
    onSave={noop} onCompare={noop} onReplay={noop} onClose={noop} />);
  await expect.poll(() => section('史実からのずれ')).toBeTruthy();
}

it('ずれと無名の大事件が両方あるとき、欄を分ける', async () => {
  // 参照事実を外して、上位5件に両方が入るようにする
  await show({ ...DEF, reference: { ...DEF.reference, reference_facts: [] } }, 0);
  expect(section('史実からのずれ')).toContain('桶狭間の戦いは部分一致');
  expect(section('史実からのずれ')).not.toContain('斎藤対今川');
  expect(section('無名の大事件')).toContain('尾張の合戦（斎藤対今川');
  expect(section('無名の大事件')).toContain('史実になかったとは限りません');
  expect(host.textContent).not.toContain('史実にない');
});

it('無名の大事件しか無ければ、ずれは見つからないと書く', async () => {
  await show({ ...DEF, traceTargets: { ...DEF.traceTargets, targets: [] } });
  expect(section('史実からのずれ')).toContain('ずれは見つかりません');
  expect(section('無名の大事件')).toContain('三河の合戦（今川対松平');
});

it('無名の大事件が無ければ、その欄を出さない', async () => {
  await show(DEF);
  expect(section('無名の大事件')).toBeUndefined();
});
