import { expect, it } from 'vitest';
import { upsertIntervention } from './interventions.ts';

const ab = { month_index: 2, kind: 'set_relation', between: ['a', 'b'], relation: 'alliance' };
const ac = { ...ab, between: ['a', 'c'], relation: 'truce' };

it('同月の別ペアを保ち、逆順の交戦と同順の解消で同じペアだけを置き換える', () => {
  const both = upsertIntervention(upsertIntervention([], ab), ac);
  expect(both).toEqual([ab, ac]);
  const war = { ...ab, between: ['b', 'a'], relation: 'war' };
  const changed = upsertIntervention(both, war);
  expect(changed).toEqual([ac, war]);
  const clear = { ...war, relation: null };
  expect(upsertIntervention(changed, clear)).toEqual([ac, clear]);
  expect(war.between).toEqual(['b', 'a']);
  expect(both).toEqual([ab, ac]);
  expect(changed).toEqual([ac, war]);
});

it('同月の順序と別月の予約を保ち、既存の各種類も同じ対象だけを上書きする', () => {
  const stat = { month_index: 2, kind: 'set_stat', person_id: 'p', stat: 'valor', value: 10 };
  const resource = { month_index: 2, kind: 'set_resource', target_type: 'region', target_id: 'r', field: 'garrison', value: 20 };
  const kill = { month_index: 2, kind: 'kill_person', person_id: 'p' };
  const future = { ...ab, month_index: 3 };
  const others = [{ ...stat, stat: 'politics' }, { ...resource, field: 'population' }, { ...kill, person_id: 'q' }];
  const previous = [...others, stat, resource, kill, future];
  const next = [ab, { ...stat, value: 30 }, { ...resource, value: 40 }, kill];
  expect(next.reduce(upsertIntervention, previous)).toEqual([...others, ...next, future]);
  expect(previous).toEqual([...others, stat, resource, kill, future]);
});
