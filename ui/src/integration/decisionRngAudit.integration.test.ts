import { describe, expect, it } from 'vitest';
import { worlds } from '../data/worlds.ts';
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

  it('旧既定0で尾崎局除去（amp=20, seed=7, 層C OFF）の53地域月差が基準実抽選再生では0になる', () => {
    const withoutOzaki = structuredClone(world);
    expect(withoutOzaki.persons['ozaki-no-tsubone']).toBeDefined();
    delete withoutOzaki.persons['ozaki-no-tsubone'];

    const legacy = { SIEGE_MONTHS: 0, SIEGE_GARRISON_RATIO: 0, NON_COMBATANT_WIFE_ENABLED: 0 };
    const baseCur = runAudit(world, 'current', 7, 20, false, undefined, legacy);
    const targetCur = runAudit(withoutOzaki, 'current', 7, 20, false, undefined, legacy);
    const diffCur = compareDecisionAudit(baseCur.run, targetCur.run, baseCur.audit, targetCur.audit, regionIds);

    expect(diffCur.regionMonthDiffs).toBe(53);
    expect(diffCur.diffsByRegion).toEqual({ iwami: 50, bitchu: 3 });
    expect(diffCur.commonKeyMismatches).toBeGreaterThan(0);

    const targetReplay = runAudit(withoutOzaki, 'baseline-replay', 7, 20, false, baseCur.audit.values, legacy);
    const diffReplay = compareDecisionAudit(baseCur.run, targetReplay.run, baseCur.audit, targetReplay.audit, regionIds);

    expect(diffReplay.commonKeyMismatches).toBe(0);
    expect(diffReplay.regionMonthDiffs).toBe(0);
    expect(diffReplay.endMonthDiffs).toBe(0);
  });

  it('新既定（e4-0.46）では尾崎局除去（amp=20, seed=7, 層C OFF）の地域月差が0になる', () => {
    const withoutOzaki = structuredClone(world);
    expect(withoutOzaki.persons['ozaki-no-tsubone']).toBeDefined();
    delete withoutOzaki.persons['ozaki-no-tsubone'];

    const baseCur = runAudit(world, 'current', 7, 20, false);
    const targetCur = runAudit(withoutOzaki, 'current', 7, 20, false);
    const diffCur = compareDecisionAudit(baseCur.run, targetCur.run, baseCur.audit, targetCur.audit, regionIds);

    expect(diffCur.regionMonthDiffs).toBe(0);
    expect(diffCur.endMonthDiffs).toBe(0);
  });
});
