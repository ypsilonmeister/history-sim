import nationalPatterns from '@data/national/patterns.json';
import nationalReference from '@data/national/reference.json';
import nationalTargets from '@data/national/trace_targets.json';
import nationalWorldData from '@data/national/world_1560.json';
import patternBase from '@data/patterns/s0_patterns.json';
import type { State } from '../../engine/incident/index.ts';
import { validateReference, type Reference } from '../../engine/integration/referenceFacts.ts';
import { parseTraceTargets } from '../../engine/integration/trace.ts';
import { buildRegistry, mergePatternData } from '../../engine/naming/index.ts';
import { NATIONAL_BASE } from '../geography.national.ts';
import { WORLD_LABELS } from '../worldCatalog.ts';
import { BASE_FACT_LABELS, type WorldDef } from '../worldDef.ts';

let cache: WorldDef | null = null;

/** 初回に1度だけ組み立てる（レジストリ構築を import 時に走らせない）。 */
export const nationalWorld = (): WorldDef => (cache ??= (() => {
  const registry = buildRegistry(mergePatternData(patternBase, nationalPatterns));
  return {
    id: 'national_1560', label: WORLD_LABELS.national_1560, world: nationalWorldData as unknown as State,
    reference: validateReference(structuredClone(nationalReference) as unknown as Reference),
    registry, traceTargets: parseTraceTargets(nationalTargets),
    registryVersion: registry.registry_version, geo: NATIONAL_BASE, defaultFocus: 'takeda',
    factLabels: { ...BASE_FACT_LABELS, kitabatake_tomofusa_abdication_with_authority_in_1562: '1562年に具房への家督譲渡と具教の実権維持がそろわなかった',
      ujizane_received_imagawa_authority: '義元の戦死に続く今川氏真への実権移行が起きなかった',
      uesugi_attacked_takeda_at_kawanakajima: '1561年8〜10月に上杉が川中島で武田を攻めなかった' },
  };
})());
