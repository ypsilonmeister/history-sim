import { describe, expect, it } from 'vitest';
import type { State, TheaterCorps } from '../engine/incident/index.ts';
import { corpsArea, corpsDetail, corpsOfFaction } from './corpsView.ts';

const corps = (over: Partial<TheaterCorps> = {}): TheaterCorps => ({
  id: 'corps-takeda-shinano_north', faction: 'takeda', commander: 'obu-toramasa', hq: 'shinano_north',
  regions: ['shinano_north'], formed_month: 18725, commander_since: 18725, ...over,
});
const region = (garrison: number) => ({ controller: 'takeda', garrison, mobilizable_troops: 0 });
const STATE = {
  regions: { shinano_north: region(20), kai: region(80) }, campaigns: {}, factions: { takeda: {} },
  theater_corps: { a: corps(), b: corps({ id: 'b', faction: 'oda' }) },
} as unknown as State;

describe('方面軍の表示', () => {
  it('地域が1つなら名前だけ、2つ以上なら本拠を先に出す', () => {
    expect(corpsArea(corps())).toBe('北信濃');
    expect(corpsArea(corps({ regions: ['kozuke_north', 'shinano_north'] }))).toBe('北信濃（本拠）、北上野');
  });

  it('世界の最初の月からの軍団長は年月でなく「開始時から」、途中の就任は年月を出す', () => {
    expect(corpsDetail(STATE, corps(), 18725)).toBe('開始時から、家の兵の20%');
    expect(corpsDetail(STATE, corps({ commander_since: 18933 }), 18725)).toBe('1577-09から、家の兵の20%');
  });

  it('その家の方面軍だけを返し、機構が無効の世界では空', () => {
    expect(corpsOfFaction(STATE, 'takeda').map((c) => c.faction)).toStrictEqual(['takeda']);
    expect(corpsOfFaction({ ...STATE, theater_corps: undefined }, 'takeda')).toStrictEqual([]);
  });
});
