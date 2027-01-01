import { describe, expect, it } from 'vitest';
import { faction, person, region, twoSides } from '../../test-fixtures/twoSides.ts';
import { IncidentConfig, IncidentEngine } from './index.ts';
import { evaluateIntents, resolveDefections } from './repertoire.ts';

/** a の国 base に拠点を置く家臣2人が、隣の敵 b を後ろ盾にする。priority は処理順を決める野望。 */
function play(split: number, home: string, ambition: [number, number]) {
  const s = twoSides();
  s.period.end = [20, 12];
  s.factions = { a: { ...faction('head_a'), home_region: home }, b: { ...faction('head_b'), home_region: 'e1' } };
  const vassal = (value: number) => ({
    ...person('a'), role: 'retainer', loyalty_baseline: { faction: 'a', value: 80 },
    stats: { ...person('a').stats, loyalty: 30, ambition: value },
  });
  s.persons.v0 = vassal(ambition[0]);
  s.persons.v1 = vassal(ambition[1]);
  s.regions = {
    cap: region('a', ['base'], { garrison: 200 }),
    base: region('a', ['cap', 'e1'], { garrison: 1000, mobilizable_troops: 200, resource_bases: ['v0', 'v1'] }),
    e1: region('b', ['base'], { garrison: 3000 }),
  };
  const config = new IncidentConfig({ BACKED_DEFECTION_ENABLED: 1, BACKED_DEFECTION_SPLIT_SEAT: split });
  const engine = new IncidentEngine(s, { config, amplitude: 0 });
  engine.ctx.month_index = 12;
  const intents = evaluateIntents(engine.state, config, engine.ctx.rng, 0, 12)
    .filter((i) => i.kind === 'defection');
  resolveDefections(engine.ctx, intents);
  return engine.state;
}

describe('後ろ盾のある離反の持ち分', () => {
  for (const home of ['base', 'cap']) {
    for (const split of [0, 1]) {
      it(`処理順で変わらない（本拠 ${home}、分割 ${split}）`, () => {
        const first = play(split, home, [50, 60]);
        const second = play(split, home, [60, 50]);
        expect([first.persons.v0.faction, first.persons.v1.faction]).toEqual(['b', 'b']);
        expect(second.regions).toEqual(first.regions);
        expect(first.regions.base.controller).toBe('a');
        expect(first.regions.base.garrison).toBe(700);
        if (split) expect([first.regions.seat_v0.garrison, first.regions.seat_v1.garrison]).toEqual([150, 150]);
      });
    }
  }
});
