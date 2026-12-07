/** 非破壊の世界線履歴。確定操作のたびに直前の世界を退避する。 */
import type { WorldConfig } from '../engine/types';

export interface WorldBranch { id: number; config: WorldConfig; stepIndex: number; monthPos: number; label: string }
export interface WorldHistory { config: WorldConfig; branches: WorldBranch[]; nextId: number }

export const createHistory = (config: WorldConfig): WorldHistory => ({ config, branches: [], nextId: 1 });

export function commitWorld(
  h: WorldHistory, next: WorldConfig, stepIndex: number, monthPos: number, label: string,
): WorldHistory {
  return {
    config: next,
    branches: [...h.branches, { id: h.nextId, config: h.config, stepIndex, monthPos, label }],
    nextId: h.nextId + 1,
  };
}

export function undoWorld(h: WorldHistory): { history: WorldHistory; stepIndex: number } | null {
  const last = h.branches[h.branches.length - 1];
  if (!last) return null;
  return {
    history: { ...h, config: last.config, branches: h.branches.slice(0, -1) },
    stepIndex: last.stepIndex,
  };
}
