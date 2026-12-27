import { describe, expect, it, vi } from 'vitest';
import { IncidentConfig, type State } from '../engine/incident';
import { runWithNaming } from '../engine/integration/runner';
import { runJob } from './runJob';
import { twoSides } from '../test-fixtures/twoSides';
import { measure, sample, validPlan, type Plan } from './model';

const plan: Plan = { first: 8, count: 3, amplitude: 20, person: 'head_a', region: 'r1' };
const outcome = (alive: boolean, control: string | null, map = String(control)) => ({ alive, control, map });

describe('シード分布', () => {
  it('連続シードを両条件に渡し、同じ組でのみ差を数える', () => {
    const every = vi.fn(), run = vi.fn((seed: number, edited: boolean) => outcome(!edited || seed === 8, edited ? null : 'a'));
    const result = sample(plan, true, run, every);
    expect(run.mock.calls).toEqual([[8,false],[8,true],[9,false],[9,true],[10,false],[10,true]]);
    expect(every.mock.calls).toEqual([[1],[2],[3]]);
    expect(result).toMatchObject({ attempted:3, valid:3, differentMaps:3, baseline:{ alive:3, maps:1, control:[['a',3]] },
      edited:{ alive:1, maps:1, control:[[null,3]] }, errors:[] });
  });
  it('片側だけ成功した組も除外し、失敗側とシードを保存する', () => {
    const run = (s: number, edited: boolean) => {
      if (s === 8 || (s === 9 && edited)) throw Error('対象なし');
      return outcome(true,'a');
    };
    const res = sample(plan, true, run, () => {});
    expect(res.valid).toBe(1); expect(res.baseline.alive).toBe(1); expect(res.edited.alive).toBe(1);
    expect(res.errors).toEqual([{seed:8, side:'無介入',detail:'対象なし'},{seed:9,side:'手入れあり',detail:'対象なし'}]);
  });
  it('振幅0の疑似反復・安全整数外の範囲を受け付けない。無介入なら同じ計算を1回だけ行う', () => {
    for (const v of [{ count: 0 }, { count: 21 }, { first: -1 }, { first: Number.MAX_SAFE_INTEGER }, {amplitude:0}, {amplitude:501}])
      expect(validPlan({...plan,...v})).toBe(false);
    const run = vi.fn(() => outcome(false,null));
    expect(sample({...plan,count:1,amplitude:0,first:Number.MAX_SAFE_INTEGER},false,run,()=>{}).differentMaps).toBe(0);
    expect(run.mock.calls).toHaveLength(1);
  });
  it('支配者の組は表示順に依存せず、別地域の違いを落とさない', () => {
    const a = twoSides(), b: State = { ...a, regions: Object.fromEntries(Object.entries(a.regions).reverse()) };
    expect(measure(b,plan)).toEqual(measure(a,plan));
    b.regions = { ...b.regions, r2: { ...b.regions.r2, controller:'a' } };
    expect(measure(b,plan).map).not.toBe(measure(a,plan).map);
  });
  it('エンジンの期間末を再現し、手入れを世界の初期状態に混ぜない', () => {
    const w = twoSides(); w.period.end = w.period.start;
    const interventions = [{kind:'kill_person',person_id:'head_a',month_index:13}];
    const configOverrides = { AGING_ENABLED: 1 };
    const test = () => runJob({world:w, plan, settings:{interventions,configOverrides}}, () => {});
    const result = test();
    // ビューアの正規経路（命名・タイムラインを含む）で同じ期間と設定を再現する。
    const expected = sample(plan, true, (worldSeed, edited) => measure(runWithNaming(w, {
      worldSeed, amplitude:plan.amplitude, interventions:edited ? interventions : [], config:new IncidentConfig(configOverrides),
    }).state,plan), () => {});
    expect(result).toEqual(expected);
    expect(result).toEqual(test()); expect(result.valid).toBe(3);
    expect(result.baseline.alive).toBe(3); expect(result.edited.alive).toBe(0); expect(w.persons.head_a.alive).toBe(true);
  });
});
