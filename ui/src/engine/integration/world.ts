/** 発生型ビューアが使う正本データ（data/integration/）。 */
import worldData from '@data/integration/okehazama_world.json';
import type { State } from '../incident/index.ts';

export const WORLD_ID = 'okehazama_world';
export const WORLD = worldData as unknown as State;
