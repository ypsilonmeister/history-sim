import { describe, expect, it } from 'vitest';
import { runAmplitudeZeroSeeds } from '../../../scripts/worldline-record.ts';
import { spans, worldlineRecord, type WorldlineInput } from './worldline.ts';

describe('spans', () => {
  it('空と単一', () => {
    expect(spans([], 10)).toEqual([]);
    expect(spans(['a', 'a'], 10)).toEqual([{ from: 10, to: 11, value: 'a' }]);
  });

  it('交替と null', () => {
    expect(spans(['a', null, null, 'a'], 1)).toEqual([
      { from: 1, to: 1, value: 'a' }, { from: 2, to: 3, value: null }, { from: 4, to: 4, value: 'a' },
    ]);
  });

  it('途中から存在する対象は、無い月に区間を作らない', () => {
    expect(spans([undefined, undefined, 'a'], 1)).toEqual([{ from: 3, to: 3, value: 'a' }]);
  });
});

describe('worldlineRecord', () => {
  const faction = (head: string | null) => ({ exists: true, status: 'active', head });
  const first = 1560 * 12 + 1;
  const initial = { regions: { r1: { controller: 'zeta' } }, factions: { zeta: faction('p1') }, persons: {} };
  const end = {
    regions: { r1: { controller: 'fac_ind_p2' } },
    factions: { fac_ind_p2: faction('p2'), zeta: faction('p1') },
    persons: { p1: { name: '甲' }, p2: { name: '乙' } },
  };
  const run = {
    first, last: first + 1, state: end, chronicle: [], namingReport: null,
    timeline: { getStateAtMonth: () => end },
    seriesStates: {
      [first]: { regions: { r1: { controller: 'zeta' } }, factions: { zeta: { head: 'p1' } } },
      [first + 1]: {
        regions: { r1: { controller: 'fac_ind_p2' } },
        factions: { zeta: { head: 'p1' }, fac_ind_p2: { head: 'p2' } },
      },
    },
  };
  const fact = (id: string, winner: string) =>
    ({ id, check_type: 'battle', params: { region: 'r1', window: [first, first + 1], attacker: winner } });
  const battle = {
    incident_id: 'b', kind: 'battle', month_index: first, region_id: 'r1', roles: { attacker: 'zeta' }, causal_links: [],
  };
  const record = worldlineRecord({
    worldId: 'w', worldLabel: 'w', world: initial, registry: { registry_version: 'v' }, targets: { targets: [] },
    reference: { reference_facts: [fact('happened', 'zeta'), fact('missed', 'other')] },
    factLabels: { happened: '成立側が起きなかった', missed: '不成立側が起きなかった' },
    main: { ...run, chronicle: [battle] }, mainSeed: 0, deviations: [], seeds: [{ ...run, chronicle: [battle] }],
    seedIds: [0],
  } as unknown as WorldlineInput);

  it('追加勢力は定義順の勢力の後ろに、期末表と当主の推移の両方へ出る', () => {
    expect(record).toContain('| zeta | 甲 (p1) | 存続 |\n| 乙方 (fac_ind_p2) | 乙 (p2) | 存続 |');
    expect(record).toContain('- zeta: 1560-01〜1560-02 甲 (p1)\n- 乙方 (fac_ind_p2): 1560-02〜1560-02 乙 (p2)');
  });

  it('否定文のラベルは不成立の行の「ずれ」の列にだけ出る', () => {
    expect(record).toContain('| happened | 成立 |  |');
    expect(record).toContain('| missed | 不成立 | 不成立側が起きなかった |');
    expect(record.match(/起きなかった/g)).toHaveLength(1);
    expect(record).toContain('| happened | 1/1 |\n| missed | 0/1 |');
  });
});

describe('runAmplitudeZeroSeeds', () => {
  it('乱数消費 0 なら主シードを 1 回だけ実行し、全シードで共有する', () => {
    const called: number[] = [];
    const results = runAmplitudeZeroSeeds([0, 1, 2], 0, (seed) => {
      called.push(seed);
      return { seed, rngCounters: {} };
    });
    expect(called).toEqual([0]);
    expect(results).toHaveLength(3);
    expect(results.every((r) => r === results[0])).toBe(true);
  });

  it('乱数消費がある場合は全シードを 1 回ずつ実行する', () => {
    const called: number[] = [];
    const results = runAmplitudeZeroSeeds([0, 1, 2], 0, (seed) => {
      called.push(seed);
      return { seed, rngCounters: { battle: 1 } };
    });
    expect(called).toEqual([0, 1, 2]);
    expect(results.map((r) => r.seed)).toEqual([0, 1, 2]);
  });
});
