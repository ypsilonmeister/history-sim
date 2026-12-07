/** data/pilot の正本 JSON を読み込む唯一の場所。 */
import eventsJson from '@pilot-data/events.json';
import templatesJson from '@pilot-data/generic_templates.json';
import stateJson from '@pilot-data/initial_state.json';
import type { GenericTemplate, HistoricalEvent, SimState } from './types';

export const INITIAL_STATE = stateJson as unknown as SimState;
export const EVENTS = (eventsJson as unknown as { events: HistoricalEvent[] }).events
  .slice()
  .sort((a, b) => a.order - b.order);
export const TEMPLATES = (templatesJson as unknown as { templates: GenericTemplate[] }).templates;
export const EVENT_BY_ID: Record<string, HistoricalEvent> = Object.fromEntries(EVENTS.map((e) => [e.id, e]));
