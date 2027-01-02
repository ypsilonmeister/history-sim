import { describe, expect, it } from 'vitest';
import type { Incident, State, TheaterCorps } from '../engine/incident/index.ts';
import { corpsArea, corpsChanges, corpsChronicle, corpsDetail, corpsOfFaction } from './corpsView.ts';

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

describe('年代記に足す方面軍の変化', () => {
  const person = (name: string) => ({ name, alive: true });
  const state = {
    factions: {}, persons: { a: person('甲'), b: person('乙') },
  } as unknown as State;
  const of = (faction: string, commander: string, ...regions: string[]) =>
    corps({ id: `corps-${faction}-${regions[0]}`, faction, commander, hq: regions[0], regions });
  const logOf = (...months: TheaterCorps[][]) => new Map(months.map((list, i) => [i + 1, Object.fromEntries(list.map((c) => [c.id, c]))]));
  const incident = (kind: string, month: number, over: Partial<Incident> = {}) => ({
    incident_id: `${kind}-${month}`, kind, month_index: month, region_id: null, roles: {}, outcome: {}, state_diffs: [], ...over,
  }) as unknown as Incident;
  const control = (month: number, region: string) => incident('control_changed', month, {
    region_id: region, state_diffs: [{ path: `regions.${region}.controller`, before: 'oda', after: 'miyoshi' }] as never,
  });
  const chronicleOf = (corpsLog: ReturnType<typeof logOf>, chronicle: Incident[] = []) => corpsChronicle({ corpsLog, chronicle, state });

  it('最初の月の編成・続投・受け持ちの広さだけの変化は数えない', () => {
    expect(corpsChanges(logOf(
      [of('oda', 'a', 'omi_south')], [of('oda', 'a', 'omi_south')],
      [of('oda', 'a', 'omi_south', 'omi_north')], [of('oda', 'a', 'omi_north')],
    ))).toStrictEqual([]);
  });

  it('取り合いで家ごと替わった月は、支配変化の行へ1件にまとめて添える', () => {
    const log = logOf([of('oda', 'a', 'omi_south')], [of('miyoshi', 'b', 'omi_south')]);
    const { notes, rows } = chronicleOf(log, [incident('battle', 2), control(2, 'omi_south'), control(2, 'awa')]);
    expect(rows).toStrictEqual([]);
    expect([...notes]).toStrictEqual([['control_changed-2', ['南近江の方面軍の軍団長が替わる: 甲（織田） → 乙（三好）']]]);
  });

  it('前の軍団長が同じ月に死んでいれば、その出来事に添える', () => {
    const log = logOf([of('takeda', 'a', 'mino')], [of('takeda', 'b', 'mino')]);
    const died = incident('person_died', 2, { roles: { person: 'a' } });
    expect([...chronicleOf(log, [died, incident('battle', 2, { roles: { attacker: 'a' } })]).notes])
      .toStrictEqual([['person_died-2', ['美濃の方面軍の軍団長が替わる: 甲（武田） → 乙（武田）']]]);
  });

  it('添える出来事がなければ1行にし、編成・解消だけならログ詳細へ回す。理由は書かない', () => {
    const log = logOf([of('takeda', 'a', 'mino')], [of('takeda', 'b', 'mino')], [], [of('takeda', 'b', 'mino')]);
    const { notes, rows } = chronicleOf(log, [incident('person_died', 1, { roles: { person: 'a' } }), control(2, 'awa')]);
    expect(notes.size).toBe(0);
    expect(rows).toStrictEqual([
      { month: 2, text: '美濃の方面軍の軍団長が替わる: 甲（武田） → 乙（武田）', detail: false },
      { month: 3, text: '美濃の方面軍がなくなる: 軍団長だった乙（武田）', detail: true },
      { month: 4, text: '美濃に方面軍ができる: 軍団長 乙（武田）', detail: true },
    ]);
  });

  it('1つの方面軍が2つに分かれたら、残った側は続投、分かれた側は編成になる', () => {
    const log = logOf([of('oda', 'a', 'omi_south', 'awa')], [of('oda', 'a', 'omi_south'), of('oda', 'b', 'awa')]);
    expect(chronicleOf(log).rows.map((r) => r.text)).toStrictEqual(['阿波に方面軍ができる: 軍団長 乙（織田）']);
  });

  it('控えのない実行では何も足さない', () => {
    expect(corpsChronicle({ chronicle: [control(1, 'awa')], state })).toStrictEqual({ notes: new Map(), rows: [] });
  });
});
