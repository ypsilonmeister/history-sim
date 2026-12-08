/** 命名層（E2a、engine/naming/ の移植。正本は Python）。生成器（../incident）の意味には依存しない読み取り専用の観測層。 */
export { buildRegistry, defaultRegistry, PatternValidationError } from './loader.ts';
export { classify, Namer, ratio4 } from './matcher.ts';
export { FRIENDLY_RELATION_KINDS } from './predicates.ts';
export type * from './schema.ts';
