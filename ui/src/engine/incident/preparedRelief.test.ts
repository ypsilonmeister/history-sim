/** 野戦に敗れて新領を守り切った後の援軍（Issue #366）。 */
import { describe, expect, it } from 'vitest';
import { region, START, twoSides } from '../../test-fixtures/twoSides.ts';
import { restoreMonths, timeShiftedWorld } from '../integration/transforms.ts';
import { IncidentConfig, IncidentEngine, IncidentValueError, validateInvariants, type Region } from './index.ts';
import { defenseRelief, rearLevy, resolveCampaignsAndBattles } from './processes.ts';

const on = { PREPARED_RELIEF_ENABLED: 1, SIEGE_MONTHS: 0 };

/** b の r2 を a が攻める。援軍元 r3 は峠を挟んで敵と接する山地、r2 との間には川がある。 */
function world() {
  const s = twoSides({
    r1: { neighbors: ['r2', 'r3'], crossings: { r3: 'pass' } },
    r2: { neighbors: ['r1', 'r3'], garrison: 500, crossings: { r3: 'river' } },
  });
  s.regions.r3 = region('b', ['r1', 'r2'], {
    terrain: 'mountain', mobilizable_troops: 400, crossings: { r1: 'pass', r2: 'river' },
  });
  s.regions.r2.relief_preparation = { phase: 'acquired', since_month: START - 1 };
  s.persons.head_a.stats.leadership = 100;
  return s;
}

function attack(e: IncidentEngine, month: number) {
  const cid = `cmp-${month}-a-r2`;
  e.ctx.month_index = month;
  e.state.campaigns[cid] = {
    attacker: 'a', commander: 'head_a', origin: 'r1', target: 'r2', troops_active: 1200, supply_carried: 500,
    supply_line_ok: true, phase: 'marching', contested: false, objective_outcome: null, launch_month: month,
  };
  e.state.persons.head_a.active_campaign_id = cid;
  resolveCampaignsAndBattles(e.ctx);
  validateInvariants(e.state);
  return e.chronicle.find(i => i.campaign_id === cid && i.kind === 'battle')!;
}

describe('新領を守り切った後の援軍', () => {
  it('既定は有効。準備か通常の援軍を切れば準備しない', () => {
    expect(new IncidentConfig().PREPARED_RELIEF_ENABLED).toBe(1);
    expect(() => new IncidentConfig({ PREPARED_RELIEF_ENABLED: 2 })).toThrow(IncidentValueError);
    for (const options of [{ PREPARED_RELIEF_ENABLED: 0, SIEGE_MONTHS: 0 }, { ...on, DEFENSE_RELIEF_ENABLED: 0 }]) {
      const s = world();
      delete s.regions.r2.relief_preparation;
      const e = new IncidentEngine(s, { config: new IncidentConfig(options) });
      e.ctx.month_index = START - 1;
      e.ctx.set(null, 'regions', 'r2', 'controller', 'a');
      e.ctx.takeControl([], 'r2', 'b');
      expect(attack(e, START).outcome.objective_outcome).toBe('failed_garrison_held');
      expect(e.state.regions.r2.relief_preparation).toBeUndefined();
    }
  });

  it('初期領・取得当月は準備しない。浸透の冷却を切っても新領の取得は記録する', () => {
    const s = world();
    delete s.regions.r2.relief_preparation;
    const e = new IncidentEngine(s, { config: new IncidentConfig({ ...on, INFILTRATION_CONTROL_COOLDOWN_MONTHS: 0 }) });
    const initial = new IncidentEngine(s, { config: e.config });
    expect(attack(initial, START).outcome.objective_outcome).toBe('failed_garrison_held');
    expect(initial.state.regions.r2.relief_preparation).toBeUndefined();
    e.ctx.month_index = START;
    e.ctx.set(null, 'regions', 'r2', 'controller', 'a');
    e.ctx.takeControl([], 'r2', 'b');
    expect(e.state.regions.r2.last_control_change_month).toBeUndefined();
    expect(attack(e, START).outcome.objective_outcome).toBe('failed_garrison_held');
    expect(e.state.regions.r2.relief_preparation).toEqual({ phase: 'acquired', since_month: START });
  });

  it('準備の開始月が不正なら検出する', () => {
    const s = world();
    s.regions.r2.relief_preparation!.since_month = -1;
    expect(() => validateInvariants(s)).toThrow(/relief_preparation/);
  });

  it('同月は届かず、翌月は川の制約を受けて到着する。履歴なしの再開でも同じ', () => {
    const e = new IncidentEngine(world(), { config: new IncidentConfig(on) });
    const first = attack(e, START);
    expect(first.outcome).toMatchObject({ battle_outcome: 'attacker_victory', objective_outcome: 'failed_garrison_held' });
    expect(first.pre_state_ref.defense_relief).toBeUndefined();
    expect(e.state.regions.r2.relief_preparation).toEqual({ phase: 'prepared', since_month: START });
    expect(defenseRelief(e.state, e.config, 'b', 'r2', START)).toEqual([]);
    const resumed = IncidentEngine.fromSnapshot(e.toSnapshot(false));
    const second = attack(e, START + 1);
    expect(second.pre_state_ref.defense_relief).toEqual([['r3', 225]]); // 400 × 75% × 川75%
    expect(attack(resumed, START + 1)).toEqual(second);
    expect(resumed.state).toEqual(e.state);
    expect(e.state.regions.r2.relief_preparation).toEqual({ phase: 'prepared', since_month: START });
  });

  it('別の敵との国境が開けていれば山地でも兵を残す。峠を挟んだ側からは送れる', () => {
    const s = world(), cfg = new IncidentConfig(on);
    s.regions.r2.relief_preparation = { phase: 'prepared', since_month: START };
    for (const obstacle of ['none', 'river', 'pass'] as const) {
      s.regions.r1.crossings!.r3 = obstacle;
      s.regions.r3.crossings!.r1 = obstacle;
      const help = defenseRelief(s, cfg, 'b', 'r2', START + 1);
      expect(help).toEqual(obstacle === 'pass' ? [['r3', 225]] : []);
    }
  });

  it('準備した山地は丘陵と同じ水準まで動ける。川の制約が厳しければ川に従う', () => {
    const s = world(), cfg = new IncidentConfig(on);
    s.regions.r2.relief_preparation = { phase: 'prepared', since_month: START };
    const help = () => defenseRelief(s, cfg, 'b', 'r2', START + 1);
    cfg.REAR_LEVY_EASE_PERCENT = { ...cfg.REAR_LEVY_EASE_PERCENT, river: 50 };
    expect(help()).toEqual([['r3', 150]]);
    delete s.regions.r2.crossings;
    delete s.regions.r3.crossings!.r2;
    expect(help()).toEqual([['r3', 225]]);
    s.regions.r3.terrain = 'hill';
    expect(help()).toEqual([['r3', 225]]);
  });

  it('支配が移れば準備は失効し、元の支配者が奪い返しても戻らない', () => {
    const e = new IncidentEngine(world(), { config: new IncidentConfig(on) });
    attack(e, START);
    e.ctx.set(null, 'regions', 'r2', 'controller', 'a');
    expect(e.state.regions.r2.relief_preparation).toBeNull();
    e.ctx.set(null, 'regions', 'r2', 'controller', 'b');
    expect(defenseRelief(e.state, e.config, 'b', 'r2', START + 1)).toEqual([]);
  });

  it('攻囲に移った戦いは準備に数えない', () => {
    const e = new IncidentEngine(world(), { config: new IncidentConfig({ ...on, SIEGE_MONTHS: 2 }) });
    expect(attack(e, START).outcome.objective_outcome).toBe('besieged');
    expect(e.state.regions.r2.relief_preparation).toEqual({ phase: 'acquired', since_month: START - 1 });
  });

  it('準備しても攻めの合力、受け手の山地、峠、他家・占領地・家臣の兵の扱いは変えない', () => {
    const s = world(), cfg = new IncidentConfig(on);
    s.regions.r2.relief_preparation = { phase: 'prepared', since_month: START };
    expect(rearLevy(s, cfg, 'b', 'r2', 'r1', 'head_b', 100, START + 1)).toEqual([]);
    const cases: { r2?: Partial<Region>; r3?: Partial<Region> }[] = [
      { r2: { terrain: 'mountain' } }, { r3: { crossings: { r2: 'pass' } } },
      { r3: { controller: 'a' } }, { r3: { occupier: 'a' } },
      { r3: { resource_holder: { kind: 'person', person: 'retainer' } } },
    ];
    for (const change of cases) {
      const state = structuredClone(s);
      Object.assign(state.regions.r2, change.r2);
      Object.assign(state.regions.r3, change.r3);
      expect(defenseRelief(state, cfg, 'b', 'r2', START + 1)).toEqual([]);
    }
  });

  it('時期を動かすと準備済みの月も動き、合戦の差分を元へ戻せる', () => {
    const config = new IncidentConfig(on);
    const e = new IncidentEngine(world(), { config });
    const moved = new IncidentEngine(timeShiftedWorld(world()).world, { config });
    const first = attack(e, START);
    expect(restoreMonths(attack(moved, START + 1200))).toEqual(first);
    expect(timeShiftedWorld(e.state).world.regions.r2.relief_preparation?.since_month).toBe(START + 1200);
  });
});
