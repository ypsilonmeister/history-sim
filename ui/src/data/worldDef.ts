/** 世界の定義の型と、データを持たない共通部分。ここからデータを import しない（入口の JS に入る）。 */
import type { ComponentType } from 'react';
import type { RunOptions } from '../engine/integration/runner.ts';
import type { State } from '../engine/incident/index.ts';
import type { Deviation } from '../engine/integration/digest.ts';
import type { Reference } from '../engine/integration/referenceFacts.ts';
import type { TraceTargets } from '../engine/integration/trace.ts';
import type { PatternRegistry } from '../engine/naming/index.ts';
import type { GeoSet } from './geography.ts';

export interface WorldDef {
  id: string;
  createDriver?: RunOptions['createDriver'];
  decorateGeo?: (geo: GeoSet) => GeoSet;
  ResearchPanel?: ComponentType<{state: State}>;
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

/** ビューアが世界を引く窓口。本番は worldSource.ts（動的 import）で、テストは小さな fixture 世界を渡せる。 */
export interface WorldSource {
  ids(): string[];
  label(id: string): string | undefined;
  initialId(search?: string): string;
  /** 読み込み済みのものだけ */
  get(id: string): WorldDef | undefined;
  /** 同じ id の同時要求は1つにまとめ、失敗は保持しない */
  load(id: string): Promise<WorldDef>;
}

/** 標本の世界を引いた結果。`unavailable` は ids() にあるが読み込めなかった世界。 */
export type WorldLookup = (id: string) =>
  | { status: 'ready'; def: WorldDef }
  | { status: 'unavailable'; label: string }
  | { status: 'unknown' };

export const BASE_FACT_LABELS: Record<string, string> = {
  imagawa_invaded_owari_in_window: '今川の尾張侵攻の合戦が起きなかった',
  oda_won_owari_battle: '尾張の合戦で織田が勝たなかった',
  yoshimoto_died_in_owari_battle: '今川義元が尾張の合戦で戦死しなかった',
};

/** engine の digest が持たない参照事実の日本語を補う（未達の事実 ID を英語のまま出さない）。 */
export const localizeDeviation = (d: Deviation, factLabels: Record<string, string>): Deviation => {
  const id = d.rank[0] === 1 ? d.rank[3] : null;
  return typeof id === 'string' && factLabels[id] ? { ...d, title: factLabels[id] } : d;
};
