/** 両側の見積もり（Issue #71、DESIGN_11 §11-81）。人工世界のみ。 */
import { describe, expect, it } from 'vitest';
import { person, START, twoSides } from '../../test-fixtures/twoSides.ts';
import { IncidentConfig, IncidentValueError, PurposeRNG, type ConfigValues, type Region, type State } from './index.ts';
import type { InvasionEvaluation, StrategyProbeEvent } from './probes.ts';
import { estimateInvasion, evaluateDecisions } from './processes.ts';
import { floorDiv } from './pycompat.ts';

const ODDS: Partial<ConfigValues> = { INVASION_ODDS_ENABLED: 1 };
/** 指揮官の補正が 180（攻撃側）と 285（守備側）になる能力値。 */
const ATTACKER = { leadership: 40, valor: 40, intellect: 40 };
const DEFENDER = { leadership: 95, valor: 90, intellect: 90 };

function front(target: Partial<Region> = {}): State {
  const state = twoSides({
    r1: { mobilizable_troops: 1200, supply_stock: 400 },
    r2: { garrison: 700, mobilizable_troops: 200, supply_stock: 200, ...target },
  });
  Object.assign(state.persons.head_a.stats, ATTACKER);
  Object.assign(state.persons.head_b.stats, DEFENDER);
  state.factions.a.maintainable_troops = 4000;
  return state;
}

const estimate = (state: State, overrides: Partial<ConfigValues> = ODDS, troops = 1185, commander: string | undefined = 'head_a') =>
  estimateInvasion(state, new IncidentConfig({ REGION_SCALE_INCOME: 0, ...overrides }), START, 'a', 'r1', 'r2', troops, 400, commander);

function occupy(state: State, troops: number) {
  Object.assign(state.regions.r2, { occupier: 'b', occupying_campaign_id: 'army' });
  state.campaigns.army = {
    attacker: 'b', commander: 'head_b', origin: 'r2', target: 'r2', troops_active: troops, supply_carried: 0,
    supply_line_ok: true, phase: 'occupying', contested: false, objective_outcome: null, launch_month: START,
  };
  state.persons.head_b.active_campaign_id = 'army';
}

function decide(state: State, overrides: Partial<ConfigValues>) {
  const evaluations: InvasionEvaluation[] = [];
  const events: StrategyProbeEvent[] = [];
  const [intents] = evaluateDecisions(state, new IncidentConfig(overrides), new PurposeRNG(0), 0, START, undefined,
    (e) => evaluations.push(e), undefined, undefined, undefined, undefined, undefined, (e) => events.push(e));
  return { intents, evaluation: evaluations.find((e) => e.attacker === 'a')!, event: events.find((e) => e.faction === 'a')! };
}

const sum = (terms: InvasionEvaluation['terms']) => Object.values(terms).reduce((a, b) => a + b, 0);

describe('設定', () => {
  it('既定は無効で、不正な値を拒否する', () => {
    expect(new IncidentConfig()).toMatchObject({ INVASION_ODDS_ENABLED: 0, INVASION_ODDS_LEVEL: 0 });
    for (const INVASION_ODDS_ENABLED of [-1, 2, 0.5]) {
      expect(() => new IncidentConfig({ INVASION_ODDS_ENABLED })).toThrow(IncidentValueError);
    }
    for (const INVASION_ODDS_LEVEL of [-1, 0.5, Number.MAX_SAFE_INTEGER + 1]) {
      expect(() => new IncidentConfig({ INVASION_ODDS_LEVEL })).toThrow(IncidentValueError);
    }
  });
});

describe('見積もり', () => {
  it('無効なら常備の守備隊と既定の守将だけを見て、指揮官を渡しても変わらない', () => {
    const expected = {
      attack: 1185, visible: 700, effVisible: 700, strength: 148,
      observation: undefined, levyPercent: 0, commanderDelta: 0, terrain: 0,
    };
    expect(estimate(front(), {})).toStrictEqual(expected);
    expect(estimate(front(), {}, 1185, undefined)).toStrictEqual(expected);
  });

  it('有効なら守備側の動員と守将、攻撃側の指揮官を入れる（桶狭間と同じ入力）', () => {
    expect(estimate(front())).toStrictEqual({
      attack: 1333, visible: 800, effVisible: 1425, strength: 87,
      observation: undefined, levyPercent: 100, commanderDelta: 125, terrain: 0, attackerModifier: 180,
    });
  });

  it('兵糧か動員可能兵が無い地域と無主の地域では、動員を足さない', () => {
    for (const target of [{ supply_stock: 0 }, { mobilizable_troops: 0 }, { controller: null }]) {
      expect(estimate(front(target)).visible).toBe(700);
    }
    expect(estimate(front({ controller: null })).commanderDelta).toBe(0);
  });

  it('合戦の即時動員の割合に従う', () => {
    expect(estimate(front(), { ...ODDS, DEFENDER_IMMEDIATE_LEVY_PERCENT: 50 })).toMatchObject({ visible: 750, levyPercent: 50 });
  });

  it('守備兵が50未満か、空いている指揮官がいなければ既定の守将を使う', () => {
    expect(estimate(front({ garrison: 49, mobilizable_troops: 0 }))).toMatchObject({ commanderDelta: 0, effVisible: 49 });
    expect(estimate(front({ garrison: 50, mobilizable_troops: 0 })).commanderDelta).toBe(125);
    const busy = front();
    busy.persons.head_b.active_campaign_id = 'elsewhere';
    expect(estimate(busy)).toMatchObject({ commanderDelta: 0, effVisible: 800 });
  });

  it('占領された地域では占領軍の兵と指揮官を使い、動員を足さない', () => {
    const state = front();
    occupy(state, 320);
    expect(estimate(state)).toMatchObject({ visible: 320, commanderDelta: 125, effVisible: 570 });
  });

  it('掌握限度を超える兵でも、攻撃の値は兵数に比例する', () => {
    const state = front();
    const limit = ATTACKER.leadership * new IncidentConfig().COMMAND_TROOPS_PER_LEADERSHIP;
    for (const troops of [160, limit * 2, limit * 10]) {
      expect(estimate(state, ODDS, troops).attack).toBe(floorDiv(troops * 180, 160));
    }
  });

  it('守備の観測と初接触の割引は、見積もりに使わない', () => {
    const state = front();
    state.defense_observations = [{
      attacker: 'a', target: 'r2', defender: 'b', month_index: START, commander: 'head_b',
      modifier: 285, deployed: 10, levyAvailable: 100,
    }];
    const observing = { INVASION_MEMORY_MONTHS: 12, INVASION_FIRST_CONTACT_PERCENT: 25 };
    expect(estimate(state, observing).observation).toBeDefined();
    expect(estimate(state, { ...ODDS, ...observing })).toStrictEqual(estimate(front()));
  });

  it('兵糧切れの補正と地形は、指揮官を入れた値に続けて掛ける', () => {
    const hungry = { ...ODDS, INVASION_ATTACK_SUPPLY_EVAL: true };
    const cfg = new IncidentConfig(hungry);
    expect(estimateInvasion(front(), cfg, START, 'a', 'r1', 'r2', 1185, 0, 'head_a').attack)
      .toBe(floorDiv(1333 * cfg.NO_SUPPLY_POWER_PERCENT, 100));
    const hill = front({ terrain: 'hill' });
    expect(estimate(hill)).toMatchObject({ terrain: 0, effVisible: 1425 });
    expect(estimate(hill, { ...ODDS, TERRAIN_EVAL_PERCENT: 100 })).toMatchObject({ terrain: 15, effVisible: 1500 });
  });

  it('有効なのに指揮官を渡さない呼び出しは拒否する', () => {
    const cfg = new IncidentConfig(ODDS);
    expect(() => estimateInvasion(front(), cfg, START, 'a', 'r1', 'r2', 1185, 400)).toThrow(IncidentValueError);
  });
});

describe('侵攻の判断', () => {
  it('既定では新しい項目が現れず、無効のまま水準だけを変えても判断は同じ', () => {
    const base = decide(front(), {});
    expect(base.evaluation.terms).not.toHaveProperty('level');
    expect(base.evaluation.estimate).not.toHaveProperty('attackerModifier');
    expect(decide(front(), { INVASION_ODDS_LEVEL: 14 })).toStrictEqual(base);
  });

  it('水準の補正は有効かつ0でないときだけ内訳に現れ、内訳の和は合計に一致する', () => {
    const plain = decide(front(), ODDS).evaluation;
    expect(plain.terms).not.toHaveProperty('level');
    expect(sum(plain.terms)).toBe(plain.score);
    const leveled = decide(front(), { ...ODDS, INVASION_ODDS_LEVEL: 14 }).evaluation;
    expect(leveled.terms).toStrictEqual({ ...plain.terms, level: 14 });
    expect(leveled.score).toBe(plain.score + 14);
    expect(sum(leveled.terms)).toBe(leveled.score);
  });

  it('当主が塞がっていれば、代わりに出る指揮官の補正を使う', () => {
    const state = front();
    state.persons.general = { ...person('a'), role: 'retainer' };
    Object.assign(state.persons.general.stats, { leadership: 60, valor: 60, intellect: 60 });
    expect(decide(state, ODDS).evaluation.estimate.attackerModifier).toBe(180);
    state.persons.head_a.active_campaign_id = 'elsewhere';
    const { intents, evaluation } = decide(state, { ...ODDS, INVASION_THRESHOLD: -999 });
    expect(evaluation.estimate.attackerModifier).toBe(220);
    expect(intents).toContainEqual(expect.objectContaining({ attacker_id: 'a', commander_id: 'general' }));
  });

  it('手段の比較は、採点と同じ攻撃と守備を受け取る', () => {
    const overrides = { ...ODDS, MEANS_COMPARISON_ENABLED: 1, INVASION_THRESHOLD: -999 };
    const { evaluation, event } = decide(front(), overrides);
    const { attack, effVisible } = evaluation.estimate;
    const defense = floorDiv(effVisible * new IncidentConfig().BATTLE_DECISIVE_RATIO_PERCENT, 100);
    expect(event.means.invasion.comparison!.prospect).toBe(floorDiv(attack * 100, attack + defense));
    expect(event.means.invasion.comparison!.prospect)
      .not.toBe(decide(front(), { ...overrides, INVASION_ODDS_ENABLED: 0 }).event.means.invasion.comparison!.prospect);
  });
});
