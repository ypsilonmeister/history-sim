import { describe, expect, it } from 'vitest';
import nationalWorld from '@data/national/world_1560.json';
import caseData from '@data/national/sensitivity_cases.json';
import { IncidentConfig, IncidentEngine, monthIndex, type Incident, type State } from '../incident/index.ts';
import { chronicleMargins, marginCollector, type MarginRecord } from './margins.ts';
import { runWithNaming } from './runner.ts';
import {
  comparePoints, pointSetup, runPoint, validateCaseFile, type CaseFile, type PointRun,
} from './sensitivity.ts';
import { WORLD } from './world.ts';

const START: [number, number] = [1560, 5];
const END: [number, number] = [1562, 12];
const national = nationalWorld as unknown as State;
const cases = caseData as unknown as CaseFile;

describe('margin の収集は世界を変えない', () => {
  for (const amplitude of [0, 20]) {
    it(`年代記・状態・乱数・判断ログが一致する（振幅${amplitude}）`, () => {
      const options = { amplitude, worldSeed: 3, enableNaming: false, end: END };
      const plain = runWithNaming(WORLD, options);
      const collector = marginCollector();
      const probed = runWithNaming(WORLD, { ...options, configureEngine: collector.attach });
      expect(probed.chronicle).toEqual(plain.chronicle);
      expect(probed.stateHashes).toEqual(plain.stateHashes);
      expect(probed.rngCounters).toEqual(plain.rngCounters);
      expect(probed.decisionLog).toEqual(plain.decisionLog);
      expect(collector.records().length).toBeGreaterThan(0);
    });
  }
});

/** 記録の符号と、実際に起きたことの照合。食い違う記録を返す。 */
function mismatches(run: PointRun): MarginRecord[] {
  const events = (r: MarginRecord) => run.chronicle.filter((e) => e.month_index === r.month);
  const battle = (r: MarginRecord) => events(r).find((e) => e.kind === 'battle' && e.campaign_id === r.campaign)!;
  return run.margins.filter((r) => {
    if (r.value === null) return false;
    const holds = r.value >= 0;
    switch (r.kind) {
      case 'battle_attacker':
        return holds !== (battle(r).outcome.battle_outcome === 'attacker_victory');
      case 'battle_defender':
        return holds !== (battle(r).outcome.battle_outcome === 'defender_victory');
      case 'commander_death':
        return holds !== events(r).some((e) => e.kind === 'person_died' && e.roles.person === r.person
          && e.outcome.reason === 'battle');
      case 'occupation': {
        const objective = battle(r).outcome.objective_outcome as string;
        const garrisonHeld = objective === 'failed_garrison_held' || objective === 'besieged';
        if (r.item === 'residual_garrison') return holds === garrisonHeld;
        // 兵と兵糧は、残存守備兵の条件を通った場合にだけ結果へ現れる
        if (garrisonHeld) return false;
        return !holds && objective !== 'failed_insufficient_force_or_supply';
      }
      case 'alliance_accept':
        return r.reason === undefined && holds !== events(r).some((e) => e.kind === 'alliance_formed'
          && (e.roles.factions as string[]).join('+') === r.faction);
      case 'invade': {
        // 同じ目標でも別の起点からは出陣しうる
        const launched = events(r).some((e) => e.kind === 'invasion_launched' && e.roles.attacker === r.faction
          && e.region_id === r.target && e.pre_state_ref.origin === r.origin);
        return !holds && launched;
      }
      case 'launch_gate': {
        if (holds) return false;
        // 門で落ちた起点・経路は、その月の侵攻候補にならない
        return r.item !== 'launch_troops' && r.item !== 'launch_supply' && run.margins.some((c) => c.kind === 'invade'
          && c.month === r.month && c.faction === r.faction && (r.origin === undefined || c.origin === r.origin)
          && (r.target === undefined || c.target === r.target));
      }
      default:
        return false;
    }
  });
}

describe('margin の符号と実際の結果', () => {
  it('縦切り（振幅0・20）と全国版（振幅0）で一致する', () => {
    const runs = [runPoint(WORLD, {}, START, END), runPoint(WORLD, {}, START, END, 3, 20), runPoint(national, {}, START, END)];
    for (const run of runs) expect(mismatches(run)).toEqual([]);
    const kinds = new Set(runs.flatMap((r) => r.margins.map((m) => m.kind)));
    for (const kind of ['invade', 'invade_rank', 'battle_attacker', 'battle_defender', 'commander_death', 'occupation',
      'launch_gate', 'alliance', 'intrigue', 'infiltration']) expect(kinds).toContain(kind);
  }, 60_000);
});

describe('閾値ちょうどと±1', () => {
  it('戦死判定（>=）: 危険度が閾値ちょうどなら margin 0 で死に、閾値が1上なら -1 で生きる', () => {
    const death = (run: PointRun) => run.margins.find((r) => r.kind === 'commander_death' && r.value !== null)!;
    const base = death(runPoint(WORLD, {}, START, END));
    const risk = base.value! + new IncidentConfig().COMMANDER_DEATH_RISK;
    for (const [threshold, margin] of [[risk - 1, 1], [risk, 0], [risk + 1, -1]]) {
      const run = runPoint(WORLD, { COMMANDER_DEATH_RISK: threshold }, START, END);
      expect(death(run).value).toBe(margin);
      expect(mismatches(run)).toEqual([]);
    }
  });

  it('決定比（>）: 閾値を1超えた値が margin 0', () => {
    const collector = marginCollector();
    const engine = new IncidentEngine(WORLD, {});
    collector.attach(engine);
    const record = { month_index: 1, region_id: 'r', campaign_id: 'c', roles: { attacker: 'a', defender: 'd' } };
    for (const atkEff of [1100, 1101, 1102]) {
      engine.ctx.invasionProbe!({ kind: 'battle_power', record: record as unknown as Incident, atkPower: atkEff,
        defEff: 1000, atkEff, unvariedOutcome: '', deployed: 0, levyAvailable: 0 }, engine.state);
    }
    expect(collector.records().filter((r) => r.kind === 'battle_attacker').map((r) => r.value)).toEqual([-1, 0, 1]);
  });

  it('年代記の点（>=）: 閾値との差をそのまま取り、点が無ければ値なし', () => {
    const cfg = new IncidentConfig();
    const event = (kind: string, outcome: Record<string, unknown>) => ({ kind, month_index: 1, outcome, region_id: null,
      roles: { factions: ['a', 'b'], actor: 'a', target: 'p' } }) as unknown as Incident;
    const out = chronicleMargins([
      event('alliance_rejected', { accept_score: cfg.ALLIANCE_ACCEPT_THRESHOLD - 1, reason: 'target_refused' }),
      event('alliance_rejected', { accept_score: null, reason: 'at_war' }),
      event('intrigue_failed', { margin: cfg.INTRIGUE_EXPOSE_MARGIN }),
    ], cfg);
    expect(out.map((r) => [r.item, r.value, r.reason])).toEqual([
      ['accept', -1, undefined], ['accept', null, 'at_war'],
      ['success', cfg.INTRIGUE_EXPOSE_MARGIN - cfg.INTRIGUE_SUCCESS_MARGIN, undefined], ['not_exposed', 0, undefined],
    ]);
  });
});

describe('5点の作り方', () => {
  const input = { type: 'stat' as const, person: 'oda-nobunaga', stat: 'leadership' };

  it('0未満・100超は丸めずに範囲外', () => {
    expect(pointSetup(national, {}, input, 5, 2)).toEqual({ value: 105, world: null });
    expect(pointSetup(national, {}, { type: 'config', key: 'INVASION_THRESHOLD' }, 100, -2))
      .toEqual({ value: -80, world: null });
  });

  it('元の世界と設定を書き換えず、1項目だけを変える', () => {
    const before = structuredClone(national);
    const changed = pointSetup(national, {}, input, 5, -1);
    const expected = structuredClone(before);
    expected.persons['oda-nobunaga'].stats.leadership -= 5;
    expect(changed).toEqual({ value: expected.persons['oda-nobunaga'].stats.leadership, world: expected, config: {} });
    expect(national).toEqual(before);
    const config = {};
    const moved = pointSetup(national, config, { type: 'config', key: 'BASE_LOSS_PERMILLE' }, 10, 1);
    expect(moved).toEqual({ value: 210, world: national, config: { BASE_LOSS_PERMILLE: 210 } });
    expect(config).toEqual({});
  });

  it('ケース定義は通り、重複ID・未知の人物や設定キー・整数でない幅は拒否する', () => {
    expect(() => validateCaseFile(cases, national)).not.toThrow();
    const broken = (change: (file: CaseFile) => void) => {
      const file = structuredClone(cases);
      change(file);
      return () => validateCaseFile(file, national);
    };
    expect(broken((f) => { f.cases[1].id = f.cases[0].id; })).toThrow('duplicate');
    expect(broken((f) => { f.cases[0].input = { type: 'stat', person: 'nobody', stat: 'valor' }; })).toThrow('unknown person');
    expect(broken((f) => { f.cases[0].input = { type: 'config', key: 'NOPE' }; })).toThrow('config key');
    expect(broken((f) => { f.cases[0].step = 1.5; })).toThrow('integer');
  });
});

// ---------------------------------------------------------------- 判別（手で作った記録）

const event = (id: string, month: number, kind: string, extra: Partial<Incident> = {}): Incident => ({
  incident_id: `inc-${month}-${id}`, kind, month_index: month, campaign_id: null, region_id: null, roles: {},
  causal_links: [], pre_state_ref: {}, outcome: {}, state_diffs: [], rng_traces: [], ...extra,
});
const M = monthIndex(1560, 5);
const gate = (value: number): MarginRecord =>
  ({ kind: 'launch_gate', item: 'origin_troops', month: M, faction: 'a', origin: 'o', value });
const owns = (holder: string) => [{ path: 'regions.r.controller', before: 'b', after: holder }];
const launch = event('0001', M, 'invasion_launched', { region_id: 'r', campaign_id: 'c', roles: { attacker: 'a' } });
const run = (margin: number, chronicle: Incident[], holder: string): PointRun =>
  ({ margins: [gate(margin)], chronicle, control: { [M + 1]: { r: holder } }, gone: [], headDeaths: [] });
const quiet = run(-1, [], 'b');
const taken = (extra: Partial<Incident>) =>
  run(0, [launch, event('0002', M + 1, 'control_changed', { state_diffs: owns('a'), ...extra })], 'a');

describe('組の判別', () => {
  it('大変化が無ければ no_major_change', () => {
    expect(comparePoints(quiet, run(0, [launch], 'b')).verdict).toBe('no_major_change');
  });

  it('作戦IDと causal_links で閾値越えに届けば explained、越えが無ければ cliff_candidate', () => {
    for (const extra of [{ campaign_id: 'c' }, { causal_links: [launch.incident_id] }]) {
      const result = comparePoints(quiet, taken(extra));
      expect(result.verdict).toBe('explained');
      expect(result.major).toEqual([{ type: 'controller', id: 'r', a: 'b', b: 'a', reached: 'causal' }]);
      expect(result.control_region_months).toBe(1);
      const without = { ...taken(extra), margins: [gate(-1)] };
      expect(comparePoints(quiet, without).verdict).toBe('cliff_candidate');
    }
  });

  it('state_diffs と役割を介してだけ届けば explained_via_state', () => {
    const marched = { ...launch, state_diffs: [{ path: 'factions.a.exhaustion', before: 0, after: 1 }] };
    const later = event('0002', M + 1, 'control_changed', { roles: { attacker: 'a' }, state_diffs: owns('a') });
    expect(comparePoints(quiet, run(0, [marched, later], 'a')).verdict).toBe('explained_via_state');
  });

  it('領地の喪失による勢力の崩壊は、支配を書いた出来事から遡る', () => {
    const lost = { ...taken({ campaign_id: 'c' }), gone: ['b'] };
    expect(comparePoints(quiet, lost).major.map((m) => [m.type, m.reached]))
      .toEqual([['controller', 'causal'], ['gone', 'causal']]);
  });

  it('閾値越えに届く辺が無ければ cliff_candidate', () => {
    expect(comparePoints(quiet, taken({})).verdict).toBe('cliff_candidate');
  });
});

describe('実世界での計測の網羅', () => {
  it('同じ入力の2回は差が無い', () => {
    const result = comparePoints(runPoint(WORLD, {}, START, END), runPoint(WORLD, {}, START, END));
    expect(result).toMatchObject({ divergence: null, crossings: [], major: [], verdict: 'no_major_change' });
    expect(result.margins).toMatchObject({ changed: 0, one_sided: 0, confounded: 0 });
    expect(result.control_region_months).toBe(0);
  });

  it('侵攻候補の門の開閉が分岐月までに拾われる（縦切り、義元の統率 -5 と -10）', () => {
    const input = { type: 'stat' as const, person: 'imagawa-yoshimoto', stat: 'leadership' };
    const [low, high] = [-2, -1].map((k) => {
      const setup = pointSetup(WORLD, {}, input, 5, k);
      return runPoint(setup.world!, {}, START, END);
    });
    const result = comparePoints(low, high);
    expect(result.divergence).not.toBeNull();
    expect(result.crossings.some((c) => c.kind === 'launch_gate' && c.month <= result.divergence!)).toBe(true);
  });
});
