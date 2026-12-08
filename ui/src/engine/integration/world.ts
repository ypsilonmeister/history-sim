/** 発生型ビューアが使う正本データ（data/integration/）。 */
import referenceData from '@data/integration/okehazama_reference.json';
import worldData from '@data/integration/okehazama_world.json';
import type { State } from '../incident/index.ts';
import type { Reference } from './referenceFacts.ts';

export const WORLD_ID = 'okehazama_world';
export const WORLD = worldData as unknown as State;
export const REFERENCE = referenceData as unknown as Reference;
