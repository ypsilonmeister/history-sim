/** ビューアが選べる世界。エンジン側（engine/・data/）は読むだけで、ここは表示層の組み立て。 */
import owariPatterns from '@data/owari/patterns.json';
import owariReference from '@data/owari/reference.json';
import owariTargets from '@data/owari/trace_targets.json';
import owariWorld from '@data/owari/world_1552.json';
import { OWARI_GEO } from './geography.owari.ts';
import nationalPatterns from '@data/national/patterns.json';
import nationalReference from '@data/national/reference.json';
import nationalTargets from '@data/national/trace_targets.json';
import nationalWorld from '@data/national/world_1560.json';
import patternBase from '@data/patterns/s0_patterns.json';
import type { State } from '../engine/incident/index.ts';
import type { Deviation } from '../engine/integration/digest.ts';
import { validateReference, type Reference } from '../engine/integration/referenceFacts.ts';
import { defaultTraceTargets, parseTraceTargets, type TraceTargets } from '../engine/integration/trace.ts';
import { REFERENCE, WORLD, WORLD_ID } from '../engine/integration/world.ts';
import { buildRegistry, defaultRegistry, mergePatternData, type PatternRegistry } from '../engine/naming/index.ts';
import { NATIONAL_GEO } from './geography.national.ts';
import { OKEHAZAMA_GEO, type GeoSet } from './geography.ts';

export interface WorldDef {
  id: string;
  label: string;
  world: State;
  reference: Reference;
  registry: PatternRegistry;
  traceTargets: TraceTargets;
  registryVersion: string;
  geo: GeoSet;
  /** 世界を開いたときに注目する勢力 */
  defaultFocus: string;
  /** 参照事実の日本語（結末モーダルの「ずれ」の表示用） */
  factLabels: Record<string, string>;
}

const BASE_FACT_LABELS: Record<string, string> = {
  imagawa_invaded_owari_in_window: '今川の尾張侵攻の合戦が起きなかった',
  oda_won_owari_battle: '尾張の合戦で織田が勝たなかった',
  yoshimoto_died_in_owari_battle: '今川義元が尾張の合戦で戦死しなかった',
};

let cache: Record<string, WorldDef> | null = null;

/** 初回に1度だけ組み立てる（レジストリ構築を import 時に走らせない）。 */
export const worlds = (): Record<string, WorldDef> => (cache ??= (() => {
  const owariRegistry = buildRegistry(mergePatternData(patternBase, owariPatterns));
  const nationalRegistry = buildRegistry(mergePatternData(patternBase, nationalPatterns));
  return {
    [WORLD_ID]: {
      id: WORLD_ID, label: '桶狭間（縦切り）', world: WORLD, reference: REFERENCE,
      registry: defaultRegistry(), traceTargets: defaultTraceTargets(), registryVersion: defaultRegistry().registry_version,
      geo: OKEHAZAMA_GEO, defaultFocus: 'oda', factLabels: { ...BASE_FACT_LABELS, ujizane_succeeded_imagawa: '義元の戦死に続く今川氏真の継承が起きなかった' },
    },
    owari_1552: {
      id: 'owari_1552', label: '尾張掌握（1552–1560）', world: owariWorld as unknown as State,
      reference: validateReference(owariReference as unknown as Reference), traceTargets: parseTraceTargets(owariTargets),
      registry: owariRegistry, registryVersion: owariRegistry.registry_version, geo: OWARI_GEO, defaultFocus: 'oda',
      factLabels: {kiyosu: '清洲攻略が評価期間に起きなかった', iwakura: '岩倉攻略が評価期間に起きなかった'},
    },
    national_1560: {
      id: 'national_1560', label: '全国版（1560–1573）', world: nationalWorld as unknown as State,
      reference: validateReference(structuredClone(nationalReference) as unknown as Reference),
      registry: nationalRegistry, traceTargets: parseTraceTargets(nationalTargets),
      registryVersion: nationalRegistry.registry_version, geo: NATIONAL_GEO, defaultFocus: 'takeda',
      factLabels: { ...BASE_FACT_LABELS, kitabatake_tomofusa_abdication_with_authority_in_1562: '1562年に具房への家督譲渡と具教の実権維持がそろわなかった',
        ujizane_received_imagawa_authority: '義元の戦死に続く今川氏真への実権移行が起きなかった',
        uesugi_attacked_takeda_at_kawanakajima: '上杉が川中島で武田を攻めなかった' },
    },
  };
})());

export const DEFAULT_WORLD_ID = 'national_1560';
export const worldIds = () => Object.keys(worlds());
export const getWorld = (id: string): WorldDef | undefined => (Object.hasOwn(worlds(), id) ? worlds()[id] : undefined);

/** `?world=<id>` の初期値。未知の ID は既定へ。 */
export const initialWorldId = (search: string = typeof location === 'undefined' ? '' : location.search) => {
  const id = new URLSearchParams(search).get('world');
  return id && getWorld(id) ? id : DEFAULT_WORLD_ID;
};

/** ビューアが世界を引く窓口。本番は既定（worlds.ts の実データ）で、テストは小さな fixture 世界を渡せる。 */
export interface WorldSource {
  ids(): string[];
  get(id: string): WorldDef | undefined;
  initialId(search?: string): string;
}
export const defaultWorldSource: WorldSource = { ids: worldIds, get: getWorld, initialId: initialWorldId };

/** engine の digest が持たない参照事実の日本語を補う（未達の事実 ID を英語のまま出さない）。 */
export const localizeDeviation = (d: Deviation, factLabels: Record<string, string>): Deviation => {
  const id = d.rank[0] === 1 ? d.rank[3] : null;
  return typeof id === 'string' && factLabels[id] ? { ...d, title: factLabels[id] } : d;
};
