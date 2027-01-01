/** 家督交替カットインの表示モデルを全国版の実走行で確かめる（Issue #100）。 */
import { describe, expect, it } from 'vitest';
import { successionCardsFor } from '../adapter/successionView.ts';
import { getWorld } from '../data/worlds.ts';
import { isStub, type Intervention } from '../engine/incident/index.ts';
import { toIndex } from '../engine/integration/runner.ts';
import { runWithNaming } from './realRuns.ts';

const def = getWorld('national_1560')!;
const run = (worldSeed = 0, interventions: Intervention[] = []) =>
  runWithNaming(def.world, { worldSeed, amplitude: 0, interventions, registry: def.registry });
const kill = (person: string, month: number): Intervention =>
  ({ month_index: month, kind: 'kill_person', person_id: person }) as Intervention;
const allCards = (result: ReturnType<typeof run>) => Array.from(
  { length: result.last - result.first + 1 }, (_, i) => successionCardsFor(result, def, result.first + i)).flat();

describe('家督交替カットイン（全国版）', () => {
  // 振幅0はシードに依らない（src/core/national.core.test.ts）ので1 run で見る（Issue #162）
  it('I1: 1562-06 の北畠の生前譲渡が参照事実との一致つきで出る', () => {
    const found = successionCardsFor(run(0), def, 18750).filter((c) => c.faction === 'kitabatake');
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({
      kind: 'abdication', predecessor: 'kitabatake-tomonori', successor: 'kitabatake-tomofusa',
      authority: { atChange: 'kitabatake-tomonori' }, context: { precedent: true },
      history: { event: { type: 'reference', basis: { type: 'window' } }, monthEnd: null },
    });
  });

  it('I2: 照合項目のある勢力の史実にない死去継承は、月末の不一致と根拠を持つ', () => {
    const month = toIndex([1561, 3]);
    const result = run(0, [kill('oda-nobunaga', month)]);
    const card = successionCardsFor(result, def, month).find((c) => c.faction === 'oda')!;
    expect(card.kind).toBe('death');
    expect(card.history.event.type).toBe('unrecorded');
    expect(card.history.monthEnd).toMatchObject({
      expectedHead: 'oda-nobunaga', window: [18725, 18756],
      monthEndHead: result.timeline.getStateAtMonth(month).factions.oda.head,
    });
    expect(card.history.monthEnd!.sourceNote).not.toBe('');
  });

  it('I2: 照合項目の無い浅井の継承は判定できない', () => {
    const month = toIndex([1561, 3]);
    const result = run(0, [kill(def.world.factions.azai.head!, month)]);
    const card = successionCardsFor(result, def, month).find((c) => c.faction === 'azai')!;
    expect(card.history).toStrictEqual({ event: { type: 'unrecorded' }, monthEnd: null });
  });

  it('I2: 手入れの無い斎藤の継承は命名と一致する', () => {
    const named = run(0);
    expect(named.namingReport!.matches.some((m) =>
      m.pattern_id === 'pat-1561-yoshitatsu-death' && m.resolution_state === 'accepted')).toBe(true);
    const card = allCards(named).find((c) => c.faction === 'saito')!;
    expect(card.history.event.type).toBe('named');
  });

  it('I3: 仮勢力と自立勢力を含まず、対象の事件と件数が一致する', () => {
    const result = run(0);
    const cards = allCards(result);
    const byId = new Map(result.chronicle.map((i) => [i.incident_id, i]));
    const expected = result.chronicle.filter((i) => {
      const fid = i.roles.faction as string;
      const target = Object.hasOwn(def.world.factions, fid) && !isStub(result.timeline.getStateAtMonth(i.month_index), fid);
      const died = byId.get(i.causal_links[0] as string);
      return target && (i.kind === 'abdication' || (i.kind === 'succession' && i.roles.predecessor !== null
        && died?.kind === 'person_died' && died.roles.person === i.roles.predecessor));
    });
    expect(cards.map((c) => c.key)).toStrictEqual(expected.map((i) => i.incident_id));
    expect(cards.length).toBeGreaterThan(0);
    for (const c of cards) {
      expect(c.faction).not.toMatch(/^fac_ind_/);
      expect(isStub(result.timeline.getStateAtMonth(c.month), c.faction)).toBe(false);
    }
  });
});
