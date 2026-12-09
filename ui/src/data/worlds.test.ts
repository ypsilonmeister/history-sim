import { describe, expect, it } from 'vitest';
import { validateInvariants } from '../engine/incident/index.ts';
import { factionFullLabel, factionLabel } from '../engine/integration/text.ts';
import { runWithNaming } from '../engine/integration/runner.ts';
import { makeIncidentSpecimen, compareWorlds } from '../state/specimens.ts';
import { staleVersions } from '../components/WorldCompareModal';
import { NATIONAL_GEO } from './geography.national.ts';
import { FACTIONS } from './metadata.ts';
import { DEFAULT_WORLD_ID, getWorld, initialWorldId, localizeDeviation, worldIds, worlds } from './worlds.ts';

const national = () => getWorld('national_1560')!;
const dist = (a: string, b: string) => {
  const [p, q] = [NATIONAL_GEO.sites[a].display, NATIONAL_GEO.sites[b].display];
  return Math.hypot(p[0] - q[0], p[1] - q[1]);
};

describe('世界の選択', () => {
  it('既定は全国版で、未知の ID・継承プロパティは既定に落ちる', () => {
    expect(DEFAULT_WORLD_ID).toBe('national_1560');
    expect(initialWorldId('')).toBe('national_1560');
    expect(initialWorldId('?world=okehazama_world')).toBe('okehazama_world');
    expect(initialWorldId('?world=nowhere')).toBe('national_1560');
    expect(initialWorldId('?world=constructor')).toBe('national_1560');
    expect(getWorld('toString')).toBeUndefined();
  });

  it.each(['okehazama_world', 'national_1560'])('%s は不変条件を満たし、その世界の命名器で最後まで走る', (id) => {
    const def = getWorld(id)!;
    expect(() => validateInvariants(structuredClone(def.world))).not.toThrow();
    const run = runWithNaming(def.world, { registry: def.registry });
    expect(run.last).toBeGreaterThan(run.first);
    expect(def.registryVersion).toBe(def.registry.registry_version);
    if (id === 'national_1560') {
      const names = (run.namingReport?.matches ?? []).filter((m) => m.resolution_state === 'accepted')
        .map((m) => m.pattern_id);
      expect(names).toContain('pat-1561-kawanakajima4');
    }
  });
});

describe('全国版の地図', () => {
  it('全地域に拠点があり、全 campaign の起点・目標が拠点に解決できる', () => {
    const { world } = national();
    for (const id of Object.keys(world.regions)) expect(NATIONAL_GEO.sites[id], id).toBeDefined();
    for (const id of Object.keys(world.regions)) expect(NATIONAL_GEO.shapes[id], id).toBeDefined();
    const run = runWithNaming(world, { registry: national().registry });
    const campaigns = run.chronicle.filter((i) => i.kind === 'invasion_launched' || i.kind === 'retreat')
      .map((i) => run.state.campaigns[i.campaign_id!]).filter(Boolean);
    for (const c of campaigns) {
      expect(NATIONAL_GEO.sites[c.origin], c.origin).toBeDefined();
      expect(NATIONAL_GEO.sites[c.target], c.target).toBeDefined();
    }
    expect(NATIONAL_GEO.sites.kawanakajima.kind).toBe('field');
  });

  it('拠点の表示位置は全ペア48以上離れ、地図の範囲内', () => {
    const ids = Object.keys(NATIONAL_GEO.sites);
    ids.forEach((a, i) => ids.slice(i + 1).forEach((b) => expect(dist(a, b), `${a}-${b}`).toBeGreaterThanOrEqual(48)));
    for (const id of ids) {
      const [x, y] = NATIONAL_GEO.sites[id].display;
      expect(x > 0 && x < 1000 && y > 0 && y < 720, id).toBe(true);
    }
  });

  it('全勢力が色・略称を持ち、代表点がある（代替色に落ちない）', () => {
    for (const id of Object.keys(national().world.factions)) {
      expect(FACTIONS[id], id).toBeDefined();
      expect(NATIONAL_GEO.anchors[id], id).toBeDefined();
    }
    const mains = Object.keys(national().world.factions).map((id) => FACTIONS[id].main);
    expect(new Set(mains).size).toBe(mains.length);
  });
});

describe('仮勢力の表示と参照事実', () => {
  const { world } = national();
  it('上杉・北条は「（仮）」付き、武田は付かない', () => {
    expect(factionLabel('uesugi', world)).toBe('上杉（仮）');
    expect(factionFullLabel('hojo', world)).toBe('北条家（仮）');
    expect(factionLabel('takeda', world)).toBe('武田');
  });

  it('全国版の参照事実はすべて日本語ラベルを持つ', () => {
    for (const f of national().reference.reference_facts) expect(national().factLabels[f.id], f.id).toBeTruthy();
    const d = { rank: [1, 0, 18740, 'uesugi_attacked_takeda_at_kawanakajima'], title: '参照事実が未達: uesugi_attacked_takeda_at_kawanakajima', detail: '' };
    expect(localizeDeviation(d, national().factLabels).title).not.toMatch(/[a-z_]{8,}/);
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
