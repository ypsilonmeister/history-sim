import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { worlds } from '../data/worlds.ts';
import frozenWorldText from '../test-fixtures/issue380/national_1560_fa4b83ae.json?raw';
import { canonicalStateHash, IncidentConfig } from '../engine/incident/index.ts';
import {
  compareDecisionAudit,
  createDecisionRngAuditHook,
  type DecisionRngAuditMode,
} from '../engine/integration/decisionRngAudit.ts';
import { runWithNaming } from '../engine/integration/runner.ts';

describe('decisionRngAudit integration (Issue #380)', () => {
  const { world, registry } = worlds().national_1560;
  const regionIds = Object.keys(world.regions);

  function runAudit(
    initialWorld: typeof world,
    mode: DecisionRngAuditMode,
    worldSeed: number,
    amplitude: number,
    layerC: boolean,
    baselineValues?: ReadonlyMap<string, number>,
    extraConfig: Partial<ConstructorParameters<typeof IncidentConfig>[0]> = {},
  ) {
    const audit = createDecisionRngAuditHook(mode, worldSeed, baselineValues);
    const run = runWithNaming(initialWorld, {
      registry,
      worldSeed,
      amplitude,
      captureEveryMonth: true,
      config: new IncidentConfig({
        PROVISIONAL_VACANCY_CLOSED: layerC ? 1 : 0,
        ROUTE_PASSAGE_ENABLED: 0,
        ...extraConfig,
      }),
      configureEngine: (engine) => {
        engine.ctx.rngRollHook = audit.hook;
      },
    });
    return { run, audit };
  }

  it('振幅0では current / month-fixed / baseline-replay が未設定実行と完全一致する', () => {
    const plain = runWithNaming(world, {
      registry,
      worldSeed: 0,
      amplitude: 0,
      captureEveryMonth: true,
      config: new IncidentConfig({ PROVISIONAL_VACANCY_CLOSED: 1, ROUTE_PASSAGE_ENABLED: 0 }),
    });
    const plainHash = canonicalStateHash(plain.state);

    const cur = runAudit(world, 'current', 0, 0, true);
    const fix = runAudit(world, 'month-fixed', 0, 0, true);
    const rep = runAudit(world, 'baseline-replay', 0, 0, true, cur.audit.values);

    expect(canonicalStateHash(cur.run.state)).toBe(plainHash);
    expect(canonicalStateHash(fix.run.state)).toBe(plainHash);
    expect(canonicalStateHash(rep.run.state)).toBe(plainHash);
    expect(cur.audit.totalDecisionRolls).toBe(0);
  });

  it('固定盤面・旧既定0で尾崎局除去（amp=20, seed=7, 層C OFF）の53地域月差が基準実抽選再生では0になる', () => {
    // 実験を追加した fa4b83ae の入力。抽選の列は、地域IDだけでなく盤面の記録順にも依存し得る。
    const text = frozenWorldText.replace(/\r\n/g, '\n');
    expect(createHash('sha256').update(text).digest('hex')).toBe(
      '832bfa5de529238f869e53e39d0cf726e72f6df4aa54418f75c2b4a25b8c0486',
    );
    const frozenWorld = JSON.parse(text) as typeof world;
    const frozenRegionIds = Object.keys(frozenWorld.regions);
    const withoutOzaki = structuredClone(frozenWorld);
    expect(withoutOzaki.persons['ozaki-no-tsubone']).toBeDefined();
    delete withoutOzaki.persons['ozaki-no-tsubone'];

    const legacy = { SIEGE_MONTHS: 0, SIEGE_GARRISON_RATIO: 0, NON_COMBATANT_WIFE_ENABLED: 0, THEATER_CORPS_ENABLED: 0,
      INFILTRATION_WAR_YEAR_BONUS: 0,
      CONQUEST_RETURN_EXCESS: 0, SIEGE_INFILTRATION_GARRISON: 0,
      PASSAGE_REQUEST_DESTINATION: 0, PASSAGE_REQUEST_INFILTRATION: 0 };
    const baseCur = runAudit(frozenWorld, 'current', 7, 20, false, undefined, legacy);
    const targetCur = runAudit(withoutOzaki, 'current', 7, 20, false, undefined, legacy);
    const diffCur = compareDecisionAudit(baseCur.run, targetCur.run, baseCur.audit, targetCur.audit, frozenRegionIds);

    expect(diffCur.regionMonthDiffs).toBe(53);
    expect(diffCur.diffsByRegion).toEqual({ iwami: 50, bitchu: 3 });
    expect(diffCur.commonKeyMismatches).toBe(90);

    const targetReplay = runAudit(withoutOzaki, 'baseline-replay', 7, 20, false, baseCur.audit.values, legacy);
    const diffReplay = compareDecisionAudit(baseCur.run, targetReplay.run, baseCur.audit, targetReplay.audit, frozenRegionIds);

    expect(diffReplay.replayedKeys).toBeGreaterThan(0);
    expect(diffReplay.fallbackKeys).toBe(0);
    expect(diffReplay.commonKeyMismatches).toBe(0);
    expect(diffReplay.regionMonthDiffs).toBe(0);
    expect(diffReplay.endMonthDiffs).toBe(0);
  });

  it('最新の全国盤面・e4-0.46以降の既定では尾崎局除去（amp=20, seed=7, 層C OFF）の地域月差が0になる', () => {
    const withoutOzaki = structuredClone(world);
    expect(withoutOzaki.persons['ozaki-no-tsubone']).toBeDefined();
    delete withoutOzaki.persons['ozaki-no-tsubone'];

    const baseCur = runAudit(world, 'current', 7, 20, false);
    const targetCur = runAudit(withoutOzaki, 'current', 7, 20, false);
    const diffCur = compareDecisionAudit(baseCur.run, targetCur.run, baseCur.audit, targetCur.audit, regionIds);

    expect(diffCur.commonDecisionKeys).toBeGreaterThan(0);
    expect(diffCur.regionMonthDiffs).toBe(0);
    expect(diffCur.endMonthDiffs).toBe(0);

    const targetReplay = runAudit(withoutOzaki, 'baseline-replay', 7, 20, false, baseCur.audit.values);
    const replay = compareDecisionAudit(baseCur.run, targetReplay.run, baseCur.audit, targetReplay.audit, regionIds);
    expect(replay.replayedKeys).toBeGreaterThan(0);
    expect(replay.commonKeyMismatches).toBe(0);
    expect(replay.regionMonthDiffs).toBe(0);
    expect(replay.endMonthDiffs).toBe(0);
  });
});
