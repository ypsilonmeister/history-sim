/** E1/E3/E4 インシデントエンジン（正本。凍結した engine/incident/ からの移植）。 */
export { IncidentConfig, IncidentEngine, type EngineOptions } from './engine.ts';
export type { ContextRngRollHook } from './context.ts';
export { applyGenealogy, monthIndex, type GenealogyDoc } from './lineage.ts';
export { IncidentValueError, MissingKeyError } from './pycompat.ts';
export { PurposeRNG, RNG_SALT, RULE_VERSION, type RngRollHook } from './rng.ts';
export { canonicalStateHash, InvariantViolationError, isCollapsed, isNominalHouse, isStub, loyaltyOf, validateInvariants, vitalityOf } from './state.ts';
export { corpsOfCommander, corpsOfRegion, corpsRegionsOfFaction, corpsTroopShare } from './theaterCorps.ts';
export type * from './types.ts';
