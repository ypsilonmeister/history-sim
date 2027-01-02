import { REFERENCE } from '../../engine/integration/okehazamaReference.ts';
import { WORLD, WORLD_ID } from '../../engine/integration/world.ts';
import { defaultTraceTargets } from '../../engine/integration/trace.ts';
import { defaultRegistry } from '../../engine/naming/index.ts';
import { OKEHAZAMA_GEO } from '../geography.ts';
import { WORLD_LABELS } from '../worldCatalog.ts';
import { BASE_FACT_LABELS, type WorldDef } from '../worldDef.ts';

let cache: WorldDef | null = null;

/** 初回に1度だけ組み立てる（レジストリ構築を import 時に走らせない）。 */
export const okehazamaWorld = (): WorldDef => (cache ??= {
  id: WORLD_ID, label: WORLD_LABELS.okehazama_world, world: WORLD, reference: REFERENCE,
  registry: defaultRegistry(), traceTargets: defaultTraceTargets(), registryVersion: defaultRegistry().registry_version,
  geo: OKEHAZAMA_GEO, defaultFocus: 'oda',
  factLabels: { ...BASE_FACT_LABELS, ujizane_succeeded_imagawa: '義元の戦死に続く今川氏真の継承が起きなかった' },
});
