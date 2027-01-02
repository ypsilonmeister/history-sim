/**
 * Issue #235: 4場面の世界の「成立条件」と「基準の記録」を固定する。区別と段階3の期待は docs/STRATEGY_SCENES_235.md。
 * 点の値は固定しない。振幅0は乱数を引かないので、世界と設定の組ごとの走行は1回にする（Issue #162）。
 */
import { describe, expect, it } from 'vitest';
import {
  canonicalStateHash, IncidentConfig, IncidentEngine, validateInvariants,
  type ConfigValues, type Snapshot,
} from '../engine/incident/index.ts';
import type { DecisionProbeEvent, InvasionEvaluation } from '../engine/incident/probes.ts';
import { invasionDecisionMaker } from '../engine/incident/state.ts';
import { goalEndScene, repulseScene, successionScene, waitScene, type StrategyScene } from './strategyScenes.ts';
import { START } from './twoSides.ts';

const SCENES = {
  repulseIntrigue: () => repulseScene('intrigue'),
  repulseAlliance: () => repulseScene('alliance'),
  conquered: () => goalEndScene('conquered'),
  friendly: () => goalEndScene('friendly'),
  cutOff: () => goalEndScene('cut_off'),
  succession: successionScene,
  wait: waitScene,
} satisfies Record<string, () => StrategyScene>;
type SceneName = keyof typeof SCENES;

const OBSERVE: Partial<ConfigValues> = { INVASION_MEMORY_MONTHS: 12 };

/** 1か月ぶんの a の判断と、月末の盤面。 */
function stepRecorded(engine: IncidentEngine, month: number) {
  const invasions: InvasionEvaluation[] = [];
  const means: DecisionProbeEvent[] = [];
  engine.ctx.invasionDecisionProbe = (c) => { if (c.attacker === 'a') invasions.push(c); };
  engine.ctx.decisionProbe = (e) => { if (e.actor === 'a') means.push(e); };
  const before = engine.chronicle.length;
  engine.stepMonth(START + month);
  validateInvariants(engine.state);
  return {
    invasions,
    means,
    selected: means.filter((e) => e.selected),
    events: engine.chronicle.slice(before),
    state: structuredClone(engine.state),
    maker: invasionDecisionMaker(engine.state, 'a'), // 翌月の侵攻を判断する当主
    saved: JSON.stringify(engine.toSnapshot()),
  };
}

function start(name: SceneName, config: Partial<ConfigValues>) {
  const { state, interventions } = SCENES[name]();
  // 場面は守る側の援軍（§11-99）・地域規模伸縮（#430）・余り兵帰還（#448）の無い盤面で組んである。目標維持だけを見るため切る
  return new IncidentEngine(state, { interventions, config: new IncidentConfig({ DEFENSE_RELIEF_ENABLED: 0, REGION_SCALE_INCOME: 0, CONQUEST_RETURN_EXCESS: 0, ...config }) });
}

function play(name: SceneName, config: Partial<ConfigValues> = {}) {
  const engine = start(name, config);
  const { start: from, end } = engine.state.period;
  const months = [];
  for (let m = 0; m <= (end as number) - (from as number); m++) months.push(stepRecorded(engine, m));
  return { engine, months };
}

const cache = new Map<string, ReturnType<typeof play>>();
function baseRun(name: SceneName, config: Partial<ConfigValues> = {}) {
  const key = `${name}:${JSON.stringify(config)}`;
  if (!cache.has(key)) cache.set(key, play(name, config));
  return cache.get(key)!;
}

type Month = ReturnType<typeof stepRecorded>;
const invasion = (month: Month, target: string) => month.invasions.find((c) => c.target === target);
const repulsed = (month: Month, attacker: string) => month.events.some(
  (e) => e.kind === 'retreat' && e.roles.attacker === attacker && e.outcome.objective_outcome === 'repulsed');
const chosenKinds = (month: Month) => month.selected.map((e) => e.kind);

const RUNS: [SceneName, Partial<ConfigValues>][] = [
  ...(Object.keys(SCENES) as SceneName[]).map((name): [SceneName, Partial<ConfigValues>] => [name, {}]),
  ['repulseIntrigue', OBSERVE], ['repulseAlliance', OBSERVE], ['succession', OBSERVE],
];

describe('共通: 不変条件と再開', () => {
  it.each(RUNS)('%s %j はどの月末の保存から再開しても同じ結果になる', (name, config) => {
    const { engine, months } = baseRun(name, config);
    const hash = canonicalStateHash(engine.state);
    for (const month of months) {
      const resumed = IncidentEngine.fromSnapshot(JSON.parse(month.saved) as Snapshot);
      if (resumed.currentMonth !== engine.currentMonth) resumed.run();
      expect(canonicalStateHash(resumed.state)).toBe(hash);
      expect(resumed.chronicle).toEqual(engine.chronicle);
    }
  });
});

describe.each([
  { name: 'repulseIntrigue', other: 'intrigue', raised: { INTRIGUE_THRESHOLD: 91 } },
  { name: 'repulseAlliance', other: 'alliance', raised: { ALLIANCE_PROPOSE_THRESHOLD: 121 } },
] as const)('場面1: 撃退 → 手段の切り替え（$name）', ({ name, other, raised }) => {
  it('成立条件: M0 は r2 へ侵攻して撃退される', () => {
    const [m0] = baseRun(name).months;
    expect(invasion(m0, 'r2')?.reason).toBe('selected');
    expect(repulsed(m0, 'a')).toBe(true);
  });

  it('基準の記録: M0 は侵攻と同じ月に別の手段も選ぶ（排他でない）', () => {
    expect(chosenKinds(baseRun(name).months[0])).toContain(other);
  });

  it('成立条件: 守備の観測更新があると M1 の侵攻点が下がり、閾値を割る', () => {
    const before = invasion(baseRun(name).months[1], 'r2')!;
    const after = invasion(baseRun(name, OBSERVE).months[1], 'r2')!;
    expect(after.reason).toBe('below_threshold');
    expect(after.score).toBeLessThan(before.score);
  });

  it('成立条件: M0 の手段が侵攻だけでも、撃退の翌月に別の手段が残る（対照走行）', () => {
    const first = start(name, { ...OBSERVE, ...raised });
    const m0 = stepRecorded(first, 0);
    expect(invasion(m0, 'r2')?.reason).toBe('selected');
    expect(repulsed(m0, 'a')).toBe(true);
    expect(m0.selected).toEqual([]);

    const snapshot = JSON.parse(m0.saved) as Snapshot;
    snapshot.config = { ...new IncidentConfig(OBSERVE) };
    const m1 = stepRecorded(IncidentEngine.fromSnapshot(snapshot), 1);
    expect(invasion(m1, 'r2')?.reason).toBe('below_threshold');
    expect(chosenKinds(m1)).toContain(other);
    if (other === 'alliance') expect(m1.selected.find((e) => e.kind === other)?.target).toBe('d');
  });
});

describe('場面2: 目標の達成と解除', () => {
  it('成立条件: 自領化 — M1 末に r2 が a の領地になり、M4 に r3 が選ばれる', () => {
    const { months } = baseRun('conquered');
    expect(months[0].state.regions.r2.occupier).toBe('a');
    expect(months[1].state.regions.r2).toMatchObject({ controller: 'a', occupier: null });
    expect(invasion(months[4], 'r3')?.reason).toBe('selected');
  });

  it('基準の記録: 自領化の後、M2・M3 は r3 が隣接していても評価に出ない', () => {
    const { months } = baseRun('conquered');
    for (const month of months.slice(2, 4)) {
      expect(month.state.regions.r2.neighbors).toContain('r3');
      expect(month.invasions).toEqual([]);
    }
  });

  it('成立条件: 友好化 — M1 の介入で同盟し、M2 以降 r2 は評価されない', () => {
    const { months } = baseRun('friendly');
    for (const month of months.slice(0, 2)) expect(invasion(month, 'r2')?.reason).toBe('below_threshold');
    expect(months[1].state.relations).toContainEqual(expect.objectContaining({ between: ['a', 'b'], kind: 'alliance' }));
    for (const month of months.slice(2)) expect(invasion(month, 'r2')).toBeUndefined();
  });

  it('成立条件: 隣接喪失 — M1 末に r1 が占領され、M2 の月初に r2 は隣接しない', () => {
    const { months } = baseRun('cutOff');
    const { regions } = months[1].state;
    expect(regions.r1).toMatchObject({ controller: 'a', occupier: 'b' });
    const adjacent = Object.values(regions)
      .filter((r) => r.controller === 'a' && r.occupier === null).flatMap((r) => r.neighbors);
    expect(adjacent).not.toContain('r2');
    expect(months[2].state.regions.r1).toMatchObject({ controller: 'b', occupier: null });
    for (const month of months.slice(2)) expect(month.invasions.map((c) => c.target)).toEqual(['r1']);
  });
});

describe('場面3: 当主交替', () => {
  it('成立条件: 継承の前後で守備の観測と地域の支配は変わらない', () => {
    const { months } = baseRun('succession', OBSERVE);
    expect([months[1].maker, months[2].maker]).toEqual(['head_a', 'heir_a']);
    expect(months[1].state.defense_observations).toHaveLength(1);
    expect(months[2].state.defense_observations).toEqual(months[1].state.defense_observations);
    const holders = (m: Month) => Object.values(m.state.regions).map((r) => [r.controller, r.occupier]);
    expect(holders(months[2])).toEqual(holders(months[1]));
  });

  it('成立条件: M3 は後継が判断し、当主の項が M2 より下がる', () => {
    const { months } = baseRun('succession', OBSERVE);
    expect(months[2].maker).toBe('heir_a');
    expect(invasion(months[3], 'r2')!.terms.leader).toBeLessThan(invasion(months[2], 'r2')!.terms.leader);
  });
});

describe('場面4: 待機', () => {
  it('成立条件: a が何も選ばなくても、占領の定着・守備戦・継承が進む', () => {
    const { months } = baseRun('wait');
    for (const month of months) {
      expect(month.selected).toEqual([]);
      expect(invasion(month, 'r2')?.reason).toBe('below_threshold');
    }
    expect(months[0].state.regions.r3).toMatchObject({ controller: 'a', occupier: null });
    expect(repulsed(months[2], 'b')).toBe(true);
    expect(months[3].state.factions.a.head).toBe('heir_a');
    const { regions } = months[5].state;
    expect(regions.r2.controller).toBe('b');
    expect(regions.r1.neighbors).toContain('r2');
  });
});
