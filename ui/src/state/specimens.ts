/** 標本カード: 世界を作り直せる条件と要約を localStorage に残す。 */
import { EVENT_BY_ID } from '../engine/pack';
import { eventResults } from '../engine/timeline';
import type { SimulationRun, WorldConfig } from '../engine/types';
import { OUTCOME_LABELS } from '../data/metadata';

export interface Specimen {
  id: string;
  savedAt: string;
  title: string;
  config: WorldConfig;
  highlights: string[];
  deaths: string[];
  tools: string[];
}

const KEY = 'history-sim.specimens';

export function topDivergences(run: SimulationRun, limit = 3) {
  return Object.values(eventResults(run))
    .filter((r) => r.outcome !== 'fired')
    .sort((a, b) => EVENT_BY_ID[a.eventId].layer.localeCompare(EVENT_BY_ID[b.eventId].layer)
      || EVENT_BY_ID[a.eventId].order - EVENT_BY_ID[b.eventId].order)
    .slice(0, limit);
}

export function makeSpecimen(run: SimulationRun, now = new Date()): Specimen {
  const top = topDivergences(run);
  const end = run.months[run.months.length - 1].state.persons;
  return {
    id: `${now.getTime()}`,
    savedAt: now.toISOString(),
    title: top.length ? `${EVENT_BY_ID[top[0].eventId].title}が${OUTCOME_LABELS[top[0].outcome]}した世界` : '史実の世界',
    config: structuredClone(run.config),
    highlights: top.map((r) => `${EVENT_BY_ID[r.eventId].title}: ${OUTCOME_LABELS[r.outcome]}`),
    deaths: Object.values(end).filter((p) => !p.alive).map((p) => p.name),
    tools: run.config.interventions.map((iv) => iv.label),
  };
}

export function loadSpecimens(): Specimen[] {
  try {
    const list = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return Array.isArray(list) ? list.filter((s) => s?.config?.interventions) : [];
  } catch {
    return [];
  }
}

/** 保存できたら新しい一覧、容量超過や保存禁止なら null */
export function storeSpecimens(list: Specimen[]): Specimen[] | null {
  try {
    localStorage.setItem(KEY, JSON.stringify(list));
    return list;
  } catch {
    return null;
  }
}
