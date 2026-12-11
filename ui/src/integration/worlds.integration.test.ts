/** 世界を最後まで走らせる確認（L4 統合）。静的な検査は src/data/worlds.test.ts。 */
import { describe, expect, it } from 'vitest';
import { validateInvariants } from '../engine/incident/index.ts';
import { makeIncidentSpecimen, compareWorlds } from '../state/specimens.ts';
import { staleVersions } from '../components/WorldCompareModal';
import { getWorld, worldIds, worlds } from '../data/worlds.ts';
import { runWithNaming } from './realRuns.ts';
import { toIndex } from '../engine/integration/runner.ts';

describe('世界の選択', () => {
  it.each(['okehazama_world', 'national_1560'])('%s は不変条件を満たし、その世界の命名器で最後まで走る', (id) => {
    const def = getWorld(id)!;
    expect(() => validateInvariants(structuredClone(def.world))).not.toThrow();
    const run = runWithNaming(def.world, { registry: def.registry });
    const end = toIndex(def.world.period.end);
    expect(run.last).toBe(end);
    expect(run.seriesStates[end]).toBeDefined();
    expect(run.invariantViolations).toEqual([]);
    expect(run.abortedOnInvariantViolation).toBe(false);
    expect(def.registryVersion).toBe(def.registry.registry_version);
  });

  it('全国版の命名器が第四次川中島を成立と判定する', () => {
    const def = getWorld('national_1560')!;
    const run = runWithNaming(def.world, { registry: def.registry });
    const names = (run.namingReport?.matches ?? []).filter((m) => m.resolution_state === 'accepted')
      .map((m) => m.pattern_id);
    expect(names).toContain('pat-1561-kawanakajima4');
  });
});

describe('標本の世界', () => {
  const make = (worldId: string) => {
    const def = getWorld(worldId)!;
    const run = runWithNaming(def.world, { registry: def.registry });
    return makeIncidentSpecimen(run, { worldSeed: 0, amplitude: 0, interventions: [] }, def.registry,
      new Date('2026-01-01T00:00:00Z'), undefined, worldId);
  };

  it('worldId を保存し、世界の命名パターンの版で古さを判定する', () => {
    const nat = make('national_1560');
    const pilot = make('okehazama_world');
    expect(nat.replay.worldId).toBe('national_1560');
    expect(staleVersions(nat)).toEqual([]);
    expect(staleVersions(pilot)).toEqual([]);
    expect(staleVersions({ ...nat, replay: { ...nat.replay, registryVersion: 'old' } })[0]).toMatch(/命名パターンの版/);
    expect(staleVersions({ ...nat, replay: { ...nat.replay, worldId: 'nowhere' } })[0]).toMatch(/未知の世界/);
  });

  it('比較表に上杉・北条の内部 ID が出ない', () => {
    const nat = make('national_1560');
    const result = compareWorlds(nat, nat);
    const all = Object.values(result).flat().map((r) => `${r.label} ${r.left} ${r.right}`).join('\n');
    expect(all).not.toMatch(/uesugi|hojo/);
    expect(all).toContain('上杉家（仮）');
    expect(worldIds()).toEqual(Object.keys(worlds()));
  });
});
