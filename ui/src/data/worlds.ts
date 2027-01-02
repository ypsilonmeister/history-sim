/**
 * テストと CLI 用の同期の窓口。全世界を静的に束ねる。
 * main.tsx から届くモジュールはここを import しない（分割が無効になる。npm run bundle:check が検査する）。
 */
import { isWorldId } from './worldCatalog.ts';
import type { WorldDef, WorldLookup } from './worldDef.ts';
import { localAutonomyWorld, localCommandWorld } from './worlds/localAutonomy.tsx';
import { institutionalWorld } from './worlds/institutional.tsx';
import { nationalWorld } from './worlds/national.ts';
import { okehazamaWorld } from './worlds/okehazama.ts';
import { owariWorld } from './worlds/owari.ts';

export { DEFAULT_WORLD_ID, initialWorldId, worldIds } from './worldCatalog.ts';
export { localizeDeviation, type WorldDef, type WorldLookup, type WorldSource } from './worldDef.ts';

let cache: Record<string, WorldDef> | null = null;

export const worlds = (): Record<string, WorldDef> => (cache ??= Object.fromEntries(
  [okehazamaWorld(), owariWorld(), nationalWorld(), institutionalWorld(), localAutonomyWorld(), localCommandWorld()].map((def) => [def.id, def]),
));

export const getWorld = (id: string): WorldDef | undefined => (isWorldId(id) ? worlds()[id] : undefined);

export const lookupWorld: WorldLookup = (id) => {
  const def = getWorld(id);
  return def ? { status: 'ready', def } : { status: 'unknown' };
};
