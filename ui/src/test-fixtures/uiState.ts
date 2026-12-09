/** L3（UI 部品）用の状態 fixture。世界を走らせず、初期状態と手で組んだ最小の結果だけを渡す。 */
import type { IntegrationResult } from '../engine/integration/runner.ts';
import { WORLD } from '../engine/integration/world.ts';
import type { State } from '../engine/incident/index.ts';

export const INITIAL_STATE = WORLD as unknown as State;

/** 年代記も命名もない最小の結果（標本の保存・復元の検査用。最終状態は初期状態そのもの）。 */
export const EMPTY_RESULT = {
  state: INITIAL_STATE, chronicle: [], namingReport: null, first: 18725, last: 18725, stateHashes: [],
} as unknown as IntegrationResult;
