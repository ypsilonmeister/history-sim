import { describe, expect, it } from 'vitest';
import { getWorld } from '../data/worlds.ts';
import { runWithNaming, toIndex } from '../engine/integration/runner.ts';
import { whatIfPresets } from './whatIfPresets.ts';

describe('開始盤面のお題', () => {
  it.each([
    ['national_1560', ['ordinary-nobunaga', 'strong-yoshimoto', 'owari-truce', 'kai-echigo-alliance']],
    ['okehazama_world', ['ordinary-nobunaga', 'strong-yoshimoto', 'owari-truce']],
    ['owari_1552', ['ordinary-nobunaga', 'strong-yoshimoto', 'without-mizuno']],
  ])('%s: 手入れの全件が開始月にエンジンで実際に受理される', (id, expectedIds) => {
    const { world } = getWorld(id)!;
    const first = toIndex(world.period.start);
    const before = JSON.stringify(world);
    const presets = whatIfPresets(world, first);
    expect(presets.map(p => p.id)).toEqual(expectedIds);
    for (const p of presets) {
      const result = runWithNaming(world, {
        end: first, interventions: p.interventions, enableNaming: false, captureStateHashes: false,
      });
      const records = result.chronicle.filter(e => e.kind === 'intervention');
      expect(records).toHaveLength(p.interventions.length);
      expect(records.every(e => e.month_index === first && e.state_diffs.length > 0)).toBe(true);
      for (const [index, iv] of p.interventions.entries()) {
        const diff = records[index].state_diffs[0];
        if (iv.kind === 'set_relation') {
          expect(diff.path).toBe('relations');
          expect((diff.after as { kind?: string } | null)?.kind ?? null).toBe(iv.relation);
        } else {
          expect(diff.after).toBe(iv.value);
          if (iv.kind === 'set_stat') expect(p.preview).toContain(`${diff.before} → ${diff.after}`);
        }
      }
    }
    expect(JSON.stringify(world)).toBe(before);
  });

  it.each(['okehazama_world', 'owari_1552'] as const)('%s: 全お題が無介入の世界と異なる年代記を生む', (id) => {
    const { world } = getWorld(id)!;
    const first = toIndex(world.period.start);
    const base = runWithNaming(world, { worldSeed: 0, amplitude: 0, enableNaming: false, captureStateHashes: false });
    const sig = (chronicle: typeof base.chronicle) => chronicle
      .filter(e => e.kind !== 'intervention')
      .map(e => `${e.month_index}:${e.kind}:${e.region_id ?? ''}`);
    const baseSig = sig(base.chronicle);
    for (const p of whatIfPresets(world, first)) {
      const r = runWithNaming(world, {
        worldSeed: 0, amplitude: 0, interventions: p.interventions, enableNaming: false, captureStateHashes: false,
      });
      expect(sig(r.chronicle), p.id).not.toEqual(baseSig);
    }
  });

  it('対象のない世界にも仮勢力にも無効な手入れを出さない', () => {
    const w = structuredClone(getWorld('owari_1552')!.world);
    w.persons = {};
    w.factions.oda.stub = w.factions.imagawa.stub;
    expect(whatIfPresets(w, toIndex(w.period.start))).toEqual([]);
  });
});
