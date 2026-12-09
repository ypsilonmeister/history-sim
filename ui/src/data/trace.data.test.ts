/** トレース目標データの検証（走らせず読むだけ）。L2 データ検証。 */
import { describe, expect, it } from 'vitest';
import events from '@data/pilot/events.json';
import { defaultRegistry } from '../engine/naming/index.ts';
import { defaultTraceTargets, exactPatternIds, parseTraceTargets } from '../engine/integration/trace.ts';

const TARGETS = defaultTraceTargets();
const registry = defaultRegistry();

const OKE = 'evt-1560-okehazama';
const WITHDRAWAL = 'evt-1560-imagawa-withdrawal';
const KAMINOGO = 'evt-1562-kaminogo';

describe('目標データ', () => {
  it('events.json の15件と過不足なく一致し、分母は9件', () => {
    const ids = (list: { id: string; order: number }[]) => list.map((e) => [e.id, e.order]).sort();
    expect(ids(TARGETS.targets.map((t) => ({ id: t.event_id, order: t.order })))).toStrictEqual(ids(events.events));
    const count = (tier: string) => TARGETS.targets.filter((t) => t.tier === tier).length;
    expect(['exact', 'partial', 'equivalent', 'subsumed', 'excluded'].map(count)).toStrictEqual([1, 4, 4, 3, 3]);
    for (const t of TARGETS.targets) {
      if (t.pattern_id) expect(registry.patterns.map((p) => p.pattern_id)).toContain(t.pattern_id);
    }
    expect(exactPatternIds(registry, TARGETS)).toStrictEqual(['pat-1560-okehazama']);
  });

  it('不正な参照と欠けた項目は読込で失敗する', () => {
    const broken = (id: string, change: (t: any) => void) => {
      const data = structuredClone(TARGETS);
      change(data.targets.find((t) => t.event_id === id));
      return () => parseTraceTargets(data);
    };
    // 自分自身、後ろの equivalent、subsumed、excluded、存在しない id
    for (const after of [WITHDRAWAL, KAMINOGO, 'evt-1560-otaka-supply', 'evt-1562-kiyosu-visit', 'evt-x']) {
      expect(broken(WITHDRAWAL, (t) => { t.rule.after_event = after; })).toThrow(/bad after_event/);
    }
    expect(broken(KAMINOGO, (t) => { t.rule.after_event = WITHDRAWAL; })).not.toThrow();
    expect(broken(WITHDRAWAL, (t) => { delete t.rule.after_event; })).toThrow(/follows needs after_event/);
    expect(broken(WITHDRAWAL, (t) => { t.rule.follows = 'yes'; })).toThrow(/follows must be/);
    expect(broken(OKE, (t) => { delete t.pattern_id; })).toThrow(/needs pattern_id/);
    expect(broken('evt-1562-kiyosu-visit', (t) => { delete t.reason; })).toThrow(/needs reason/);
    expect(broken('evt-1560-otaka-supply', (t) => { t.parent = 'evt-x'; })).toThrow(/parent/);
  });
});
