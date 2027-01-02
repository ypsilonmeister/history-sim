/** アプリ用の世界の窓口。世界ごとのデータ、全国の国の面、中部の地形は、必要になったときに読み込む（Issue #156）。 */
import type { GeoSet } from './geography.ts';
import { initialWorldId, worldIds, worldLabel, type WorldId } from './worldCatalog.ts';
import type { WorldDef, WorldSource } from './worldDef.ts';

export type WorldLoaders = Record<WorldId, () => Promise<WorldDef>>;

const LOADERS: WorldLoaders = {
  okehazama_world: () => import('./worlds/okehazama.ts').then((m) => m.okehazamaWorld()),
  owari_1552: () => import('./worlds/owari.ts').then((m) => m.owariWorld()),
  national_1560_local_command: () => import('./worlds/localAutonomy.tsx').then(m=>m.localCommandWorld()),
  national_1560_local_autonomy: () => import('./worlds/localAutonomy.tsx').then(m=>m.localAutonomyWorld()),
  national_1560_institutions: () => import('./worlds/institutional.tsx').then(m=>m.institutionalWorld()),
  national_1560: () => {
    // 国の面は世界と並行して取りに行くが、待たない（失敗の通知はビューアが出す）。
    void loadNationalGeo().catch(() => {});
    return import('./worlds/national.ts').then((m) => m.nationalWorld());
  },
};

export function createWorldSource(loaders: WorldLoaders): WorldSource {
  const loaded = new Map<string, WorldDef>();
  const pending = new Map<string, Promise<WorldDef>>();
  return {
    ids: worldIds,
    label: worldLabel,
    initialId: initialWorldId,
    get: (id) => loaded.get(id),
    load: (id) => {
      const done = loaded.get(id);
      if (done) return Promise.resolve(done);
      let request = pending.get(id);
      if (!request) {
        if (!worldLabel(id)) return Promise.reject(new Error(`未知の世界: ${id}`));
        request = loaders[id as WorldId]()
          .then((def) => { loaded.set(id, def); return def; })
          .finally(() => pending.delete(id));
        pending.set(id, request);
      }
      return request;
    },
  };
}

export const defaultWorldSource: WorldSource = createWorldSource(LOADERS);

export const loadNationalGeo = (): Promise<GeoSet> => import('./geography.regions.ts').then((m) => m.NATIONAL_GEO);

export const loadChubuGeo = (): Promise<GeoSet> => import('./geography.chubu.ts').then((m) => m.CHUBU_GEO);
