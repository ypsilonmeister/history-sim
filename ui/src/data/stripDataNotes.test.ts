import nationalWorld from '@data/national/world_1560.json';
import { describe, expect, it } from 'vitest';
import { isNoteKey, stripNotes } from '../../scripts/strip-data-notes.ts';
import { IncidentEngine, type State } from '../engine/incident/index.ts';

const run = (world: State) => {
  const engine = new IncidentEngine(world);
  const { meta: _meta, ...state } = engine.run();
  return { state, chronicle: engine.chronicle, decisionLog: engine.decisionLog };
};

describe('配布物から外す調査メモ（#314）', () => {
  const full = nationalWorld as unknown as State;
  const stripped = stripNotes(full);

  it('meta のメモだけを外し、ほかは変えない', () => {
    const meta = stripped.meta as Record<string, unknown>;
    expect(Object.keys(meta).filter(isNoteKey)).toEqual([]);
    expect(meta.artificial).toBe(true);
    expect({ ...stripped, meta: full.meta }).toEqual(full);
    expect(Object.keys(full.meta as object).some(isNoteKey)).toBe(true);
  });

  it('外しても全国版の結果は同じ', () => {
    expect(run(stripped)).toEqual(run(full));
  }, 120_000);
});
