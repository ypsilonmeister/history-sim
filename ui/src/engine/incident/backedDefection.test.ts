import { describe, expect, it } from 'vitest';
import { faction, person, region, twoSides } from '../../test-fixtures/twoSides.ts';
import { IncidentConfig, IncidentEngine } from './index.ts';
import { evaluateIntents, resolveDefections, returnSplitSeats } from './repertoire.ts';

/** a の国 base に拠点を置く家臣2人が、隣の敵 b を後ろ盾にする。priority は処理順を決める野望。 */
function play(split: number, home: string, ambition: [number, number], overrides = {}, border = 'base') {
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
    cap: region('a', border === 'cap' ? ['base', 'e1'] : ['base'], { garrison: 200 }),
    base: region('a', border === 'base' ? ['cap', 'e1'] : ['cap'],
      { garrison: 1000, mobilizable_troops: 200, resource_bases: ['v0', 'v1'] }),
    e1: region('b', [border], { garrison: 3000 }),
  };
  const config = new IncidentConfig({ BACKED_DEFECTION_ENABLED: 1, BACKED_DEFECTION_SPLIT_SEAT: split, ...overrides });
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

/** v0 の翌月に v1 が離れる。retake は、間に元の主が v0 の城を取り返す。 */
function playMonths(split: number, home: string, total: number, retake = false, seatGarrison?: number) {
  const s = twoSides();
  s.period.end = [20, 12];
  s.factions = { a: { ...faction('head_a'), home_region: home }, b: { ...faction('head_b'), home_region: 'e1' } };
  const vassal = () => ({
    ...person('a'), role: 'retainer', loyalty_baseline: { faction: 'a', value: 80 },
    stats: { ...person('a').stats, loyalty: 30, ambition: 60 },
  });
  s.persons.v0 = vassal();
  s.persons.v1 = vassal();
  s.regions = {
    cap: region('a', ['base'], { garrison: 200 }),
    base: region('a', ['cap', 'e1'], { garrison: total, mobilizable_troops: 200, resource_bases: ['v0', 'v1'] }),
    e1: region('b', ['base'], { garrison: 3000 }),
  };
  const config = new IncidentConfig({ BACKED_DEFECTION_ENABLED: 1, BACKED_DEFECTION_SPLIT_SEAT: split });
  const engine = new IncidentEngine(s, { config, amplitude: 0 });
  const taken: number[] = [];
  ['v0', 'v1'].forEach((id, k) => {
    engine.ctx.month_index = 12 + k;
    if (retake && k === 1) {
      if (seatGarrison !== undefined) engine.state.regions.seat_v0.garrison = seatGarrison;
      engine.ctx.takeControl([], 'seat_v0', 'a');
      returnSplitSeats(engine.ctx);
    }
    const before = engine.state.regions.base.garrison;
    const intents = evaluateIntents(engine.state, config, engine.ctx.rng, 0, 12 + k)
      .filter((i) => i.kind === 'defection')
      .filter((i) => i.person_id === id);
    resolveDefections(engine.ctx, intents);
    taken.push(before - engine.state.regions.base.garrison);
  });
  return { engine, taken };
}

describe('後ろ盾のある離反の持ち分（月をまたぐ場合）', () => {
  for (const home of ['base', 'cap']) {
    for (const split of [0, 1]) {
      it(`後から離れても同じ量（本拠 ${home}、分割 ${split}）`, () => {
        for (const total of [1000, 1006]) {
          const { engine, taken } = playMonths(split, home, total);
          expect(taken).toEqual([150, 150]);
          expect(engine.state.regions.base.controller).toBe('a');
        }
      });
    }
  }

  it('城を取り返した後も、残った拠点持ちは国ごと持たない', () => {
    const { engine, taken } = playMonths(1, 'cap', 1000, true);
    expect(taken).toEqual([150, 150]);
    expect(engine.state.regions.base.controller).toBe('a');
    expect(engine.state.regions.base.garrison).toBe(850);
  });

  it('城の守備兵が増減しても、次の人の持ち分は同じ', () => {
    for (const garrison of [0, 400]) expect(playMonths(1, 'cap', 1000, true, garrison).taken[1]).toBe(
      Math.floor((850 + garrison) * 15 / 100));
  });

  it('支配者が替わると記録は消える', () => {
    const { engine } = playMonths(1, 'cap', 1000);
    engine.ctx.takeControl([], 'base', 'b');
    expect(engine.state.regions.base.base_split).toBe(null);
  });
});

describe('切り分け用のスイッチ', () => {
  // 通常の離反でも成否の判定を通るように、閾値を上げる
  const carryOnly = { BACKED_DEFECTION_MAX_BONUS: 0, BACKED_DEFECTION_REDIRECT: 0, DEFECTION_LOYALTY_THRESHOLD: 60 };

  it('移り先が通常どおりでも、地盤が移り先に隣れば持って出る', () => {
    const state = play(1, 'cap', [30, 30], carryOnly);
    expect([state.persons.v0.faction, state.persons.v1.faction]).toEqual(['b', 'b']);
    expect(state.regions.base.garrison).toBe(700);
    expect(state.regions.seat_v0.controller).toBe('b');
  });

  it('移り先の領に隣らない地盤は持ち出さない', () => {
    const state = play(1, 'cap', [30, 30], carryOnly, 'cap');
    expect([state.persons.v0.faction, state.persons.v1.faction]).toEqual(['b', 'b']);
    expect(state.regions.base.garrison).toBe(1000);
    expect(state.regions.seat_v0).toBe(undefined);
  });

  it('持ち出しを切ると、後ろ盾へ移っても地盤は残る', () => {
    const state = play(1, 'cap', [60, 60], { BACKED_DEFECTION_CARRY: 0 });
    expect([state.persons.v0.faction, state.persons.v1.faction]).toEqual(['b', 'b']);
    expect(state.regions.base.garrison).toBe(1000);
    expect(state.regions.seat_v0).toBe(undefined);
  });
});
