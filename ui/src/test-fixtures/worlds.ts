/**
 * L3（ブラウザ / UI）用の fixture 世界。実データの初期状態・地図・命名器を使い、期間だけを縮める。
 * 実データの全期間を走らせない（世界の結果は L4 node が見る）ための仕組み。
 */
import type { When } from '../engine/incident/index.ts';
import type { State } from '../engine/incident/index.ts';
import { toIndex } from '../engine/integration/runner.ts';
import { WORLD_ID } from '../engine/integration/world.ts';
import type { WorldDef, WorldSource } from '../data/worldDef.ts';
import { getWorld } from '../data/worlds.ts';

/** L3 で走らせる世界の最大月数。これを超える fixture は作れない。 */
export const MAX_FIXTURE_MONTHS = 3;

const startOf = (when: When): [number, number] => {
  if (Array.isArray(when)) return [when[0], when[1]];
  throw new Error('fixture の元になる世界の period は [年, 月] 形式であること');
};

/** `def` の期間末だけを `start + months - 1` に縮めた世界（初期状態・地図・命名器は同じ）。 */
export function shortWorld(def: WorldDef, months: number): WorldDef {
  if (!Number.isInteger(months) || months < 1 || months > MAX_FIXTURE_MONTHS) {
    throw new Error(`fixture の期間は 1〜${MAX_FIXTURE_MONTHS} か月まで（${months} か月は指定できない）`);
  }
  const [y, m] = startOf(def.world.period.start);
  const total = y * 12 + (m - 1) + months - 1;
  const world = structuredClone(def.world) as State;
  world.period = { start: def.world.period.start, end: [Math.floor(total / 12), (total % 12) + 1] };
  return { ...def, world };
}

const real = (id: string): WorldDef => {
  const def = getWorld(id);
  if (!def) throw new Error(`世界 ${id} が無い`);
  return def;
};

export const OKEHAZAMA_SHORT = (): WorldDef => shortWorld(real(WORLD_ID), 3);
export const NATIONAL_SHORT = (): WorldDef => shortWorld(real('national_1560'), 2);

/**
 * 全国版の初期状態で、指定した家の生前譲渡を限度の直前に置いた世界。最初の月に発火する。
 * 浅井には本来ない家の先例を足す（先例の無い家は限度に届かないため）。
 */
export function abdicationWorld(months: number, factions: ('kitabatake' | 'azai')[] = ['kitabatake']): WorldDef {
  const base = shortWorld(real('national_1560'), months);
  const world = structuredClone(base.world) as State;
  const heirs = { kitabatake: 'kitabatake-tomofusa', azai: 'azai-nagamasa' };
  for (const fid of factions) {
    const f = world.factions[fid];
    world.lineage!.houses![f.house!].prior_split_authority = world.lineage!.houses!['kitabatake-house'].prior_split_authority;
    f.abdication_progress = { head: f.head!, successor: heirs[fid], load: 9999, limit: 10000 };
  }
  return { ...base, world };
}

/** 桶狭間版の初期状態に、駿河を支配する独立勢力（氏真が当主）を足した 1 か月の世界。 */
export function independentSnapshot(): WorldDef {
  const base = shortWorld(real(WORLD_ID), 1);
  const world = structuredClone(base.world) as State;
  const fid = 'fac_ind_imagawa-ujizane';
  const house = 'house_ind_imagawa-ujizane';
  world.factions.imagawa.heirs = [];
  world.factions.imagawa.heir_status = 'none';
  world.factions[fid] = {
    exists: true, status: 'active', head: 'imagawa-ujizane', house, heir_status: 'none', heirs: [],
    treasury_supply: 60, maintainable_troops: 0, exhaustion: 0,
  };
  world.regions.suruga.controller = fid;
  world.persons['imagawa-ujizane'].faction = fid;
  world.persons['imagawa-ujizane'].role = 'head';
  for (const ms of world.lineage?.memberships ?? []) {
    if (ms.person === 'imagawa-ujizane' && ms.to === null) ms.to = toIndex(world.period.start);
  }
  world.lineage?.memberships?.push({
    person: 'imagawa-ujizane', house, kind: 'founded', from: toIndex(world.period.start), to: null,
  });
  return { ...base, world, id: 'independent_snapshot', label: '独立勢力あり（fixture）', defaultFocus: fid };
}

/** 先頭を既定の世界にする WorldSource。 */
export function fixtureSource(...defs: WorldDef[]): WorldSource {
  if (!defs.length) throw new Error('世界を 1 つ以上渡すこと');
  const byId = new Map(defs.map((d) => [d.id, d]));
  return {
    ids: () => [...byId.keys()],
    label: (id) => byId.get(id)?.label,
    get: (id) => byId.get(id),
    load: (id) => (byId.has(id) ? Promise.resolve(byId.get(id)!) : Promise.reject(new Error(`未知の世界: ${id}`))),
    initialId: () => defs[0].id,
  };
}

