/** 世界を最後まで走らせる確認（L4 統合）。静的な検査は src/data/worlds.test.ts。 */
import { describe, expect, it } from 'vitest';
import { validateInvariants } from '../engine/incident/index.ts';
import { makeIncidentSpecimen, compareWorlds } from '../state/specimens.ts';
import { staleVersions } from '../components/WorldCompareModal';
import { getWorld, lookupWorld, worldIds, worlds } from '../data/worlds.ts';
import { runWithNaming } from './realRuns.ts';

describe('世界の選択', () => {
  it.each(['okehazama_world', 'national_1560', 'owari_1552', 'national_1560_institutions', 'national_1560_local_autonomy', 'national_1560_local_command'])('%s は不変条件を満たし、その世界の命名器で最後まで走る', (id) => {
    const def = getWorld(id)!;
    expect(() => validateInvariants(structuredClone(def.world))).not.toThrow();
    const run = runWithNaming(def.world, { registry: def.registry, createDriver: def.createDriver });
    expect(run.last).toBeGreaterThan(run.first);
    expect(def.registryVersion).toBe(def.registry.registry_version);
    if (id.startsWith('national_1560')) {
      const names = (run.namingReport?.matches ?? []).filter((m) => m.resolution_state === 'accepted')
        .map((m) => m.pattern_id);
      expect(names).toContain('pat-1561-kawanakajima4');
      if (id === 'national_1560_local_autonomy') {
        expect(run.invariantViolations).toEqual([]);
        expect(run.state.local_autonomy?.units.map(u=>u.activity)).toEqual([true,false]);
        expect(run.chronicle.some(e=>e.kind==='collective_local_aid'&&Number(e.outcome.amount)>0)).toBe(true);
      }
      if (id === 'national_1560_institutions') {
        expect(run.state.institutional_case?.rights).toBe('permitted');
        expect(run.state.institutional_case?.hasConflict).toBe(true);
        expect(run.state.regions.kaga.controller).toBeNull();
        expect(run.invariantViolations).toEqual([]);
      }
    }
  });
});

describe('標本の世界', () => {
  const make = (worldId: string) => {
    const def = getWorld(worldId)!;
    const run = runWithNaming(def.world, { registry: def.registry, createDriver: def.createDriver });
    return makeIncidentSpecimen(run, { worldSeed: 0, amplitude: 0, interventions: [] }, def.registry,
      new Date('2026-01-01T00:00:00Z'), undefined, worldId);
  };

  it('worldId を保存し、世界の命名パターンの版で古さを判定する', () => {
    const nat = make('national_1560');
    const pilot = make('okehazama_world');
    expect(nat.replay.worldId).toBe('national_1560');
    expect(staleVersions(nat, lookupWorld)).toEqual([]);
    expect(staleVersions(pilot, lookupWorld)).toEqual([]);
    expect(staleVersions({ ...nat, replay: { ...nat.replay, registryVersion: 'old' } }, lookupWorld)[0]).toMatch(/命名パターンの版/);
    expect(staleVersions({ ...nat, replay: { ...nat.replay, worldId: 'nowhere' } }, lookupWorld)[0]).toMatch(/未知の世界/);
  });

  it('比較表に上杉・北条の内部 ID が出ない', () => {
    const nat = make('national_1560');
    const result = compareWorlds(nat, nat, lookupWorld);
    const all = Object.values(result).flat().map((r) => `${r.label} ${r.left} ${r.right}`).join('\n');
    expect(all).not.toMatch(/uesugi|hojo/);
    // 標本の要約は系譜と月を持たないので静的な名前（越後長尾）に落ちる。1561-04 以降も切り替わらない（§11-33 で許容）
    expect(all).toContain('越後長尾家');
    expect(worldIds()).toEqual(Object.keys(worlds()));
  });
});
