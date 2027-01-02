import { describe, expect, it } from 'vitest';
import { staleVersions } from '../components/WorldCompareModal';
import { runWithNaming } from '../engine/integration/runner.ts';
import { makeShareLink, openShareLink } from '../state/shareWorldline.ts';
import { makeIncidentSpecimen } from '../state/specimens.ts';
import { shortWorld } from '../test-fixtures/worlds.ts';
import { WORLD_LABELS, worldIds } from './worldCatalog.ts';
import type { WorldDef, WorldLookup } from './worldDef.ts';
import { createWorldSource, defaultWorldSource, type WorldLoaders } from './worldSource.ts';
import { getWorld, lookupWorld, worlds } from './worlds.ts';

const def = () => getWorld('okehazama_world')!;
const loaders = (okehazama: () => Promise<WorldDef>): WorldLoaders =>
  ({ okehazama_world: okehazama, owari_1552: okehazama, national_1560: okehazama, national_1560_institutions: okehazama, national_1560_local_autonomy: okehazama, national_1560_local_command: okehazama });

describe('世界の読み込み', () => {
  it('同じ世界の同時要求を1回にまとめ、読み込み後は get で引ける', async () => {
    let calls = 0;
    const source = createWorldSource(loaders(async () => { calls += 1; return def(); }));
    expect(source.get('okehazama_world')).toBeUndefined();
    const [a, b] = await Promise.all([source.load('okehazama_world'), source.load('okehazama_world')]);
    expect([a === b, calls]).toEqual([true, 1]);
    expect(source.get('okehazama_world')).toBe(a);
    await source.load('okehazama_world');
    expect(calls).toBe(1);
  });

  it('失敗は保持せず、次の要求で読み直す', async () => {
    let calls = 0;
    const source = createWorldSource(loaders(async () => {
      calls += 1;
      if (calls === 1) throw new Error('offline');
      return def();
    }));
    await expect(source.load('okehazama_world')).rejects.toThrow('offline');
    expect(source.get('okehazama_world')).toBeUndefined();
    await expect(source.load('okehazama_world')).resolves.toBe(def());
  });

  it('未知の id は拒否する', async () => {
    await expect(defaultWorldSource.load('toString')).rejects.toThrow('未知の世界');
  });

  it('動的 import の経路と getWorld が同じ定義を返し、id と表示名がカタログに一致する', async () => {
    expect(worldIds()).toEqual(Object.keys(worlds()));
    for (const id of worldIds()) {
      const loaded = await defaultWorldSource.load(id);
      expect(loaded).toBe(getWorld(id));
      expect([loaded.id, loaded.label]).toEqual([id, WORLD_LABELS[id]]);
    }
  });

  it('既定の制度仮説と従来全国版の明示リンクを別の世界として共有・再演できる', async () => {
    const source = defaultWorldSource;
    const modeled = await source.load(source.initialId(''));
    const baseline = await source.load(source.initialId('?world=national_1560'));
    expect(modeled.id).toBe('national_1560_institutions');
    expect(baseline.id).toBe('national_1560');
    expect(baseline.world.institutional_case).toBeUndefined();
    const settings = {worldSeed:0,amplitude:0,interventions:[]};
    for(const def of [shortWorld(modeled,3),shortWorld(baseline,3)]) {
      const run = runWithNaming(def.world,{...settings,registry:def.registry,createDriver:def.createDriver});
      const link = makeShareLink('https://example.org/',def,settings,run);
      const shortSource = {...source,load:async (id:string)=>id===def.id?def:source.load(id)};
      const restored = await openShareLink(link,shortSource);
      expect(restored.def.id).toBe(def.id);
      restored.start.verify(runWithNaming(restored.def.world,{...restored.start.settings,registry:restored.def.registry,createDriver:restored.def.createDriver}));
    }
  });
  it('標本の版ずれは ready・unavailable・unknown で別の結果になる', () => {
    const world = shortWorld(def(), 1);
    const run = runWithNaming(world.world, { worldSeed: 0, amplitude: 0, registry: world.registry });
    const specimen = makeIncidentSpecimen(run, { worldSeed: 0, amplitude: 0, interventions: [] }, world.registry);
    const old = { ...specimen, replay: { ...specimen.replay, registryVersion: 'old' } };
    const unavailable: WorldLookup = () => ({ status: 'unavailable', label: '桶狭間' });
    const unknown: WorldLookup = () => ({ status: 'unknown' });
    expect(staleVersions(old, lookupWorld)).toEqual([expect.stringContaining('命名パターンの版が違います')]);
    expect(staleVersions(old, unavailable)).toEqual(['世界「桶狭間」のデータを読み込めず、命名パターンの版を確認できません']);
    expect(staleVersions(old, unknown)).toEqual([expect.stringContaining('未知の世界')]);
  });
});
