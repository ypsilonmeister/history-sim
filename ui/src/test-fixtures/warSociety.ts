import type { State } from '../engine/incident/index.ts';
import { START, twoSides } from './twoSides.ts';

export const FORAGE_REGRESSION = { FORAGE_ENABLED: 1, FORAGE_LOSS_PERCENT: 30, FORAGE_DEVASTATION: 10 };

export function recoveryWorld(launchMonths: number[], endOffset: number, devastation = 0): State {
  const state = twoSides({
    r1: { garrison: 100, mobilizable_troops: 800, supply_stock: 200, population: 20000 },
    r2: { population: 1000, garrison: 100, supply_stock: 50, devastation },
  });
  state.period = { start: START, end: START + endOffset };
  state.factions.a.stub = {
    replace_with: 'x',
    schedule: launchMonths.map(month_index => ({
      id: `i${month_index}`, month_index, action: 'invade', origin: 'r1', target: 'r2',
    })),
  };
  state.factions.b.stub = { replace_with: 'x', schedule: [] };
  return state;
}

export const REPEATED_DAMAGE_RESET = {
  r1: { mobilizable_troops: 800, supply_stock: 200 },
  r2: { controller: 'b', occupier: null, occupying_campaign_id: null,
    occupation_months: 0, garrison: 100, supply_stock: 50, mobilizable_troops: 0 },
};

/** 外から与える2回目の出陣の初期条件。年代記や兵糧収支には加算しない。 */
export function resetRecoveryFront(state: State): void {
  for (const [rid, values] of Object.entries(REPEATED_DAMAGE_RESET)) Object.assign(state.regions[rid], values);
}
