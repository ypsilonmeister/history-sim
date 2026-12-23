import owariPatterns from '@data/owari/patterns.json';
import owariReference from '@data/owari/reference.json';
import owariTargets from '@data/owari/trace_targets.json';
import owariWorldData from '@data/owari/world_1552.json';
import patternBase from '@data/patterns/s0_patterns.json';
import type { State } from '../../engine/incident/index.ts';
import { validateReference, type Reference } from '../../engine/integration/referenceFacts.ts';
import { parseTraceTargets } from '../../engine/integration/trace.ts';
import { buildRegistry, mergePatternData } from '../../engine/naming/index.ts';
import { OWARI_GEO } from '../geography.owari.ts';
import { WORLD_LABELS } from '../worldCatalog.ts';
import type { WorldDef } from '../worldDef.ts';

let cache: WorldDef | null = null;

/** 初回に1度だけ組み立てる（レジストリ構築を import 時に走らせない）。 */
export const owariWorld = (): WorldDef => (cache ??= (() => {
  const registry = buildRegistry(mergePatternData(patternBase, owariPatterns));
  return {
    id: 'owari_1552', label: WORLD_LABELS.owari_1552, world: owariWorldData as unknown as State,
    reference: validateReference(owariReference as unknown as Reference), traceTargets: parseTraceTargets(owariTargets),
    registry, registryVersion: registry.registry_version, geo: OWARI_GEO, defaultFocus: 'oda',
    factLabels: { kiyosu: '清洲攻略が評価期間に起きなかった', iwakura: '岩倉攻略が評価期間に起きなかった' },
  };
})());
