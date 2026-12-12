/** 用途別の決定的乱数（§11-5）。(purpose, scope_id) ごとに独立の通し番号を持つ。 */
import { IncidentValueError, sha256Strict } from './pycompat.ts';
import type { RngTrace } from './types.ts';

export const RULE_VERSION = 'e4-0.17';
export const RNG_SALT = 'e1-0.1';

export class PurposeRNG {
  readonly worldSeed: number;
  counters: Record<string, number>;

  constructor(worldSeed: number, counters?: Record<string, number>) {
    if (!Number.isSafeInteger(worldSeed)) throw new IncidentValueError('worldSeed must be a safe integer');
    this.worldSeed = worldSeed;
    this.counters = { ...counters };
  }

  /** 0..999 の整数と、追跡用の記録を返す。 */
  roll(purpose: string, scopeId: string): [number, RngTrace] {
    const key = `${purpose}:${scopeId}`;
    const seq = Object.hasOwn(this.counters, key) ? this.counters[key] : 0;
    this.counters[key] = seq + 1;
    const digest = sha256Strict(`${RNG_SALT}:${this.worldSeed}:${purpose}:${scopeId}:${seq}`);
    const value = Number(new DataView(digest.buffer).getBigUint64(0) % 1000n);
    return [value, { purpose, scope_id: scopeId, seq, value }];
  }
}
