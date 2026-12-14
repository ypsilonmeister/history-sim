/** §11-41（Issue #63）家中の実権と同意の項の統合検査（E4・E11・全国版の匿名/年号シフト対照）。 */
import { describe, expect, it } from 'vitest';
import worldData from '@data/national/world_1560.json';
import {
  IncidentConfig, IncidentEngine, PurposeRNG, canonicalStateHash, monthIndex, type State,
} from '../engine/incident/index.ts';
import { evaluateDecisions, type InvasionEvaluation } from '../engine/incident/processes.ts';
import {
  anonymizedWorld, restoreIds, restoreMonths, stripDisplay, timeShiftedWorld,
} from '../engine/integration/transforms.ts';

const national = worldData as unknown as State;

describe('§11-41 家中の実権と同意の項の統合対照（Issue #63）', () => {
  it('E4: 拠点の記録を空にすると、有効時でも基準（無効）と年代記・状態が完全に一致する', () => {
    const emptyBases = structuredClone(national);
    delete emptyBases.regions.mino.resource_bases;

    const base = new IncidentEngine(emptyBases, {
      amplitude: 0, worldSeed: 0, config: new IncidentConfig({ HOUSE_CONSENT_ENABLED: 0 }),
    });
    base.run();

    for (const p of [10, 15, 20]) {
      const enabled = new IncidentEngine(emptyBases, {
        amplitude: 0, worldSeed: 0,
        config: new IncidentConfig({ HOUSE_CONSENT_ENABLED: 1, ATTESTED_BASE_PERCENT: p }),
      });
      enabled.run();
      expect(enabled.chronicle, `P=${p}`).toStrictEqual(base.chronicle);
      expect(canonicalStateHash(enabled.state), `P=${p}`).toBe(canonicalStateHash(base.state));
    }
  });

  it('E11: 帰属が全量既知の合成対照では両端が一致し、掌握の差だけで同じ判断月の採否が分かれる', () => {
    // 力量もある龍興の世界を 1563-02 の月初判断直前まで進める
    const w = structuredClone(national);
    Object.assign(w.persons['saito-tatsuoki'].stats, {
      ambition: 90, leadership: 95, valor: 90, intellect: 90, politics: 80,
    });
    const cfg = new IncidentConfig({ HOUSE_CONSENT_ENABLED: 1, ATTESTED_BASE_PERCENT: 20 });
    const engine = new IncidentEngine(w, { amplitude: 0, worldSeed: 0, config: cfg });
    const targetMonth = monthIndex(1563, 2);
    engine.run(null, targetMonth - 1);

    // 1563-02 の月初（経済・忠誠更新後）と同じ条件で、斎藤の全兵を resource_holder で全量既知（本人600・家臣2人各200）にする
    const baseState = structuredClone(engine.state);
    delete baseState.regions.mino.resource_bases;
    baseState.regions.mino.resource_holder = { kind: 'head' };
    // mino の出撃可能兵は維持して尾張候補の勝算・当主の項を固定しつつ、合計を600兵に揃える
    const minoMobile = baseState.regions.mino.mobilizable_troops;
    baseState.regions.mino.garrison = 600 - minoMobile;
    // 斎藤の他地域（尾張の隣接・評価に影響しない2地域）を家臣2人の私領 200 兵ずつにする
    const vassals = [
      ['hida', 'ando-morinari'],
      ['dewa', 'inaba-yoshimichi'],
    ] as const;
    for (const [rid, pid] of vassals) {
      baseState.regions[rid].controller = 'saito';
      baseState.regions[rid].occupier = null;
      baseState.regions[rid].occupying_campaign_id = null;
      baseState.regions[rid].occupation_months = 0;
      baseState.regions[rid].garrison = 200;
      baseState.regions[rid].mobilizable_troops = 0;
      baseState.regions[rid].resource_holder = { kind: 'person', person: pid };
      delete baseState.regions[rid].resource_bases;
    }
    baseState.factions.saito.maintainable_troops = 2000;

    // まず無効で減点前の点と当主の項を確認する
    const preEvals: InvasionEvaluation[] = [];
    evaluateDecisions(
      structuredClone(baseState), new IncidentConfig({ HOUSE_CONSENT_ENABLED: 0 }),
      new PurposeRNG(0), 0, targetMonth, undefined, (ev) => {
        if (ev.attacker === 'saito' && ev.target === 'owari') preEvals.push(ev);
      },
    );
    expect(preEvals).toHaveLength(1);
    const preScore = preEvals[0].score;
    const leaderScore = preEvals[0].terms.leader;
    expect(leaderScore).toBe(91);

    const headGrip = Math.floor((95 + 80) / 2); // 87 -> factor 187
    const results: { grip: number; share: number; score: number; reason: string }[] = [];
    for (const gripVal of [0, 40, 80, 100]) {
      const s = structuredClone(baseState);
      for (const [, pid] of vassals) {
        s.persons[pid].stats.leadership = gripVal;
        s.persons[pid].stats.politics = gripVal;
      }
      const evals: InvasionEvaluation[] = [];
      const [, trace] = evaluateDecisions(s, cfg, new PurposeRNG(0), 0, targetMonth, undefined, (ev) => {
        if (ev.attacker === 'saito' && ev.target === 'owari') evals.push(ev);
      });
      const entry = trace.find((t) => t.faction === 'saito')!;
      const expectedShare = Math.floor((100 * 600 * (100 + headGrip)) / (600 * (100 + headGrip) + 400 * (100 + gripVal)));
      const expectedConsent = -Math.floor((leaderScore * (100 - expectedShare)) / 100);
      expect(entry.authority, `grip=${gripVal}`).toEqual({ lower: expectedShare, upper: expectedShare });
      expect(entry.authority_undetermined, `grip=${gripVal}`).toBeUndefined();
      expect(evals[0].terms.consent, `grip=${gripVal}`).toBe(expectedConsent);
      expect(evals[0].score, `grip=${gripVal}`).toBe(preScore + expectedConsent);
      results.push({ grip: gripVal, share: expectedShare, score: evals[0].score, reason: entry.reason! });
    }
    expect(results[0].score).toBeGreaterThanOrEqual(cfg.INVASION_THRESHOLD);
    expect(results[0].reason).toBe('invade');
    expect(results.at(-1)!.score).toBeLessThan(cfg.INVASION_THRESHOLD);
    expect(results.at(-1)!.reason).toBe('below_threshold');
  });

  it('全国版で有効時も匿名化と100年移動の結果が一致する（U8 統合）', () => {
    const truncated = structuredClone(national);
    truncated.period.end = [1563, 12];
    const cfg = new IncidentConfig({ HOUSE_CONSENT_ENABLED: 1, ATTESTED_BASE_PERCENT: 15 });
    const run = (w: State) => {
      const e = new IncidentEngine(w, { amplitude: 0, worldSeed: 0, config: cfg });
      return { state: e.run(), events: e.chronicle, log: e.decisionLog };
    };
    const orig = run(truncated);

    const anon = anonymizedWorld(truncated);
    const restoredAnon = restoreIds(run(anon.world), anon.maps);
    expect(stripDisplay(restoredAnon.events)).toStrictEqual(stripDisplay(orig.events));
    expect(restoredAnon.log).toStrictEqual(orig.log);
    const { meta: _a, ...actualState } = stripDisplay(restoredAnon.state);
    const { meta: _b, ...expectedState } = stripDisplay(orig.state);
    expect(actualState).toStrictEqual(expectedState);

    const shifted = timeShiftedWorld(truncated, 100);
    const restoredTime = restoreMonths(run(shifted.world), 100);
    expect(restoredTime).toStrictEqual(orig);
  });
});
