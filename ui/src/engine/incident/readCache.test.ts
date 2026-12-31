/** 判断の評価の間だけ使う読み取りの控えと、文字列比較の速い経路が、元の計算と同じ値を返すことを固定する。 */
import { describe, expect, it } from 'vitest';
import nationalWorld from '@data/national/world_1560.json';
import { twoSides } from '../../test-fixtures/twoSides.ts';
import { IncidentEngine, type State } from './index.ts';
import { compareStr } from './pycompat.ts';
import { adjacentToOwn } from './reconcile.ts';
import { relationKind } from './relations.ts';
import {
  activeCampaigns, activeInfiltrations, factionTotalTroops, heldByStubFront, isCollapsed, isFactionHead, isFriendly,
  withReadCache,
} from './state.ts';

/** 控えの対象になる読み取りを全部の組で行う。 */
function readAll(state: State) {
  const fids = Object.keys(state.factions);
  const rids = Object.keys(state.regions);
  return structuredClone({
    active: activeCampaigns(state), infiltrations: activeInfiltrations(state),
    heads: Object.keys(state.persons).filter((pid) => isFactionHead(state, pid)),
    factions: fids.map((a) => [a, factionTotalTroops(state, a), isCollapsed(state, a)]),
    adjacent: fids.flatMap((a) => rids.map((r) => [a, r, adjacentToOwn(state, a, r)])),
    pairs: fids.flatMap((a) => [null, ...fids].map((b) => [a, b, b !== null && isFriendly(state, a, b),
      heldByStubFront(state, a, b), heldByStubFront(state, a, b, true), heldByStubFront(state, a, b, true, 50),
      b !== null ? relationKind(state, a, b) : null])),
  });
}

describe('読み取りの控え', () => {
  it('全国版を進めた盤面で、控えなしの計算と同じ値を返す', () => {
    const engine = new IncidentEngine(structuredClone(nationalWorld as unknown as State));
    const [year, month] = engine.state.period.start as [number, number];
    engine.run(null, [year + 2, month]);
    const state = structuredClone(engine.state);
    // 月末に残る作戦や浸透は少ないので、終わった記録の一部を進行中に戻す
    Object.values(state.campaigns).filter((_, i) => i % 3 === 0)
      .forEach((c, i) => Object.assign(c, { phase: 'marching', troops_active: 100 + i }));
    Object.values(state.infiltrations ?? {}).forEach((i) => { i.phase = 'active'; });
    const plain = readAll(state);
    expect(plain.active.length).toBeGreaterThan(0);
    expect(plain.infiltrations.length).toBeGreaterThan(0);
    expect(plain.pairs.some((row) => row[4])).toBe(true);
    withReadCache(state, () => {
      expect(readAll(state)).toEqual(plain);
      // 2回目は控えから読む
      expect(readAll(state)).toEqual(plain);
    });
  }, 60_000);

  const change = (state: State) => {
    state.regions.r1.garrison += 100;
    state.relations = [{ between: ['a', 'b'], kind: 'alliance' }];
  };
  const read = (state: State) => [factionTotalTroops(state, 'a'), isFriendly(state, 'a', 'b')] as const;

  it('区間を抜けた後の変更は、すぐ読める', () => {
    const state = twoSides();
    state.relations = [];
    const [troops] = withReadCache(state, () => read(state));
    change(state);
    expect(read(state)).toEqual([troops + 100, true]);
    expect(withReadCache(state, () => read(state))).toEqual([troops + 100, true]);
  });

  it('例外で抜けても控えを残さない', () => {
    const state = twoSides();
    state.relations = [];
    const [troops] = read(state);
    expect(() => withReadCache(state, () => { read(state); throw new Error('stop'); })).toThrow('stop');
    change(state);
    expect(read(state)).toEqual([troops + 100, true]);
  });

  it('区間の中でも、別の状態には使わない', () => {
    const state = twoSides();
    state.relations = [];
    const other = structuredClone(state);
    change(other);
    withReadCache(state, () => {
      const [troops] = read(state);
      expect(read(other)).toEqual([troops + 100, true]);
      expect(withReadCache(other, () => read(other))).toEqual([troops + 100, true]);
      expect(read(state)).toEqual([troops, false]);
    });
  });
});

describe('compareStr', () => {
  it('コードポイント順（サロゲートと U+E000 以上を含む）', () => {
    const parts = ['', 'a', 'b', '織', '\ud7ff', '\ue000', '\uffff', '\u{10000}', '\u{10001}', '\u{20000}', '\ud800', '\udc00'];
    const words = parts.flatMap((x) => parts.map((y) => x + y));
    const points = (s: string) => Array.from(s, (c) => c.codePointAt(0)!);
    const expected = (a: string, b: string) => {
      const [x, y] = [points(a), points(b)];
      const at = x.findIndex((v, i) => v !== y[i]);
      return at < 0 ? Math.sign(x.length - y.length) : at >= y.length || x[at] > y[at] ? 1 : -1;
    };
    const wrong = words.flatMap((a) => words.filter((b) => Math.sign(compareStr(a, b)) !== expected(a, b)).map((b) => [a, b]));
    expect(wrong).toEqual([]);
  });
});

it('前線抑制の直近窓と評価月を同じ読み取り区間で切り替えられる', () => {
  const s = twoSides();
  s.campaigns.old = { attacker: 'b', commander: 'head_b', origin: 'r2', target: 'r1', phase: 'completed',
    troops_active: 0, supply_carried: 0, supply_line_ok: false, contested: false, objective_outcome: null,
    launch_month: 10, last_incident_id: null };
  withReadCache(s, () => {
    const pinned = (window: number, month: number) => heldByStubFront(s, 'a', 'c', true, 0, window, month);
    expect(pinned(12, 22)).toBe(true);
    expect(pinned(11, 22)).toBe(false);
    expect(pinned(12, 23)).toBe(false);
    expect(pinned(0, 23)).toBe(true);
  });
  s.campaigns.old.phase = 'marching';
  expect(heldByStubFront(s, 'a', 'c', true, 0, 12, 23)).toBe(true);
});
