import { describe, expect, it } from 'vitest';
import { IncidentConfig } from '../engine/incident/index.ts';
import {
  activeMechanismLabels, MECHANISM_SWITCHES, mechanismField, overridesFromForm,
} from './mechanismSwitches.ts';
import { sameOverrides } from './specimenBase.ts';

describe('実験機構スイッチ（#242）', () => {
  it('対象キーはすべて実在し、既定が 0（現行挙動）である', () => {
    const defaults = new IncidentConfig() as unknown as Record<string, unknown>;
    for (const sw of MECHANISM_SWITCHES) {
      expect(defaults[sw.key], sw.key).toBe(0);
    }
  });

  it('何も選ばなければ overrides は undefined（従来と同一）', () => {
    const data = new FormData();
    for (const sw of MECHANISM_SWITCHES) {
      if (sw.kind === 'number') data.set(mechanismField(sw.key), '0');
    }
    expect(overridesFromForm(data)).toBeUndefined();
  });

  it('フラグと数値を、既定と異なるものだけ取り出す', () => {
    const data = new FormData();
    data.set(mechanismField('STRATEGIC_GOAL_ENABLED'), 'on');
    data.set(mechanismField('INVASION_MEMORY_MONTHS'), '12');
    data.set(mechanismField('FRONT_CONTINUITY_PENALTY'), '0');
    expect(overridesFromForm(data)).toEqual({ STRATEGIC_GOAL_ENABLED: 1, INVASION_MEMORY_MONTHS: 12 });
  });

  it('有効な機構の表示名を返す（数値は値つき）', () => {
    const labels = activeMechanismLabels({
      worldSeed: 0, amplitude: 0, interventions: [],
      configOverrides: { STRATEGIC_GOAL_ENABLED: 1, INVASION_MEMORY_MONTHS: 12 },
    });
    expect(labels).toEqual(['目標維持（段階3a）', '守備の観測更新（か月） 12']);
    expect(activeMechanismLabels({ worldSeed: 0, amplitude: 0, interventions: [] })).toEqual([]);
  });

  it('家臣の兵の不参加の上限は、エンジンが受け付ける 100 と一致する', () => {
    const sw = MECHANISM_SWITCHES.find((x) => x.key === 'VASSAL_LEVY_WITHHELD_PERCENT')!;
    expect(sw.max).toBe(100);
    expect(() => new IncidentConfig({ VASSAL_LEVY_WITHHELD_PERCENT: 100 })).not.toThrow();
    expect(() => new IncidentConfig({ VASSAL_LEVY_WITHHELD_PERCENT: 101 })).toThrow();
  });

  it('数値入力の上限は、エンジンが受け付ける範囲と一致する（範囲外は画面で止める）', () => {
    for (const sw of MECHANISM_SWITCHES.filter((x) => x.kind === 'number')) {
      expect(() => new IncidentConfig({ [sw.key]: sw.max ?? 1_000_000 }), sw.key).not.toThrow();
      if (sw.max !== undefined) expect(() => new IncidentConfig({ [sw.key]: sw.max! + 1 }), sw.key).toThrow();
    }
  });

  it('sameOverrides はキーと値の集合で比べる', () => {
    expect(sameOverrides(undefined, undefined)).toBe(true);
    expect(sameOverrides({ A: 1 }, { A: 1 })).toBe(true);
    expect(sameOverrides({ A: 1 }, { A: 2 })).toBe(false);
    expect(sameOverrides({ A: 1 }, undefined)).toBe(false);
    expect(sameOverrides({ A: 1 }, { A: 1, B: 2 })).toBe(false);
  });
});
