/** E1/E3/E4 インシデントエンジン（engine/incident/ の移植。正本は Python）。台本型の ../core.ts とは独立。 */
export { IncidentConfig, IncidentEngine, type EngineOptions } from './engine.ts';
export { applyGenealogy, monthIndex, type GenealogyDoc } from './lineage.ts';
export { IncidentValueError, MissingKeyError } from './pycompat.ts';
export { PurposeRNG, RNG_SALT, RULE_VERSION } from './rng.ts';
export { canonicalStateHash, InvariantViolationError, validateInvariants } from './state.ts';
export type * from './types.ts';
