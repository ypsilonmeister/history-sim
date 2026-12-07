import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { applyGenericEffect, Engine, IsolationError, keyedRoll } from './core';
import { EVENTS, EVENT_BY_ID, INITIAL_STATE, TEMPLATES } from './pack';
import { diffRuns, previewStats, STAT_REFS } from './preview';
import { sha256 } from './sha256';
import {
  baselineRun, baselineStateAt, DEFAULT_CONFIG, divergenceAt, eventResults, runSimulation, START_INDEX, yearMonth,
} from './timeline';
import {
  actionPoints, addIntervention, canApplyTool, candidates, earned, isLedgerValid, relationViolations,
} from './tools';
import type { Effect, Intervention, ToolKind, WorldConfig } from './types';

const iv = (effect: Effect, monthPos = 0, tool: ToolKind = 'water'): Intervention =>
  ({ id: `${monthPos}-${JSON.stringify(effect)}`, monthPos, tool, effect, label: effect.type });
const cfg = (patch: Partial<WorldConfig> = {}): WorldConfig => ({ ...DEFAULT_CONFIG, ...patch });
const outcomes = (c: WorldConfig) =>
  Object.fromEntries(Object.values(eventResults(runSimulation(c))).map((r) => [r.eventId, r.outcome]));
const final = (c: WorldConfig) => runSimulation(c).months[31].state;

const PEACE: Effect = { type: 'relation_add', between: ['oda', 'matsudaira'], kind: 'peace' };
const CUT_WAR: Effect = { type: 'relation_remove', between: ['imagawa', 'oda'], kind: 'war' };
const BASE_FLAG: Effect = { type: 'flag', flag: 'motoyasu_independent_base', value: true };
const OKE = 'evt-1560-okehazama';

describe('sha256 / keyedRoll', () => {
  it('node:crypto と一致する（複数ブロック・日本語を含む）', () => {
    for (const s of ['', 'abc', '0:evt-1560-okehazama:0', '織田'.repeat(40), 'x'.repeat(55), 'x'.repeat(64)]) {
      expect(Buffer.from(sha256(s)).toString('hex')).toBe(createHash('sha256').update(s).digest('hex'));
    }
    expect(keyedRoll(7, 'blank:18725', 0)).toBeLessThan(1000);
  });
});

describe('Python 参照実装とのパリティ（年代記 + 全32か月の月末状態）', () => {
  const cases: [string, WorldConfig][] = [
    ['無介入', cfg()],
    ['揺らぎ', cfg({ amplitude: 500, worldSeed: 7 })],
    ['能力値変更', cfg({ amplitude: 300, worldSeed: 2, statOverrides: { 'oda-nobunaga': { intellect: 60 } } })],
    ['代替発火', cfg({ interventions: [iv({ type: 'control', region: 'suruga', faction: 'matsudaira' })] })],
    ['剪定と種まき', cfg({ interventions: [iv(CUT_WAR), iv(BASE_FLAG, 7)] })],
    ['rng_seed と引き戻し0', cfg({ rngSeed: 11, pullbackRate: 0 })],
    ['rng_seed 別系列', cfg({ rngSeed: 99, amplitude: 1000, worldSeed: 5 })],
    ['当主交代と人質', cfg({ interventions: [iv({ type: 'succession', faction: 'oda', new_head: 'sakuma-morishige' }), iv(PEACE, 3)] })],
  ];
  const payload = cases.map(([, c]) => ({
    ...c,
    interventions: c.interventions.map((i) => {
      const { year, month } = yearMonth(START_INDEX + i.monthPos);
      return { at: [year, month], effect: i.effect };
    }),
  }));
  const oracle = JSON.parse(execFileSync(
    'python3', [fileURLToPath(new URL('../../scripts/python_oracle.py', import.meta.url))],
    { input: JSON.stringify(payload), encoding: 'utf-8', maxBuffer: 64 * 1024 * 1024 },
  ));

  cases.forEach(([name, c], i) => {
    it(name, () => {
      const run = runSimulation(c);
      expect(run.chronicle).toEqual(oracle[i].chronicle);
      expect(run.months).toHaveLength(32);
      run.months.forEach((m, p) => {
        expect(m.state, `month ${p}`).toEqual(oracle[i].months[p].state);
        expect(m.taintedEntities).toEqual(oracle[i].months[p].taintedEntities);
        expect(m.taintedQuantities).toEqual(oracle[i].months[p].taintedQuantities);
      });
    });
  });
});

describe('エンジンとタイムライン', () => {
  it('T1 無介入は全15件が order 順に発火し、開始前と 1560-05 のステップが分かれる', () => {
    const run = runSimulation(cfg());
    const fired = run.chronicle.filter((e) => e.outcome === 'fired').map((e) => e.event_id);
    expect(fired).toEqual(EVENTS.map((e) => e.id));
    const s0 = run.steps[0].state;
    expect(s0.persons['imagawa-yoshimoto'].alive).toBe(true);
    expect(['marune', 'washizu', 'otaka', 'narumi', 'okazaki'].map((r) => s0.regions[r].controller))
      .toEqual(['oda', 'oda', 'imagawa', 'imagawa', 'imagawa']);
    expect(run.steps.filter((s) => s.monthPos === 0 && s.stepKind === 'event')).toHaveLength(5);
  });

  it('月の最終ステップは引き戻し後の月末状態', () => {
    const run = runSimulation(cfg({ amplitude: 500, worldSeed: 7 }));
    run.monthEndStepIndex.forEach((i, p) => expect(run.steps[i].state).toBe(run.months[p].state));
  });

  it('T2 決定性と反転', () => {
    const c = cfg({ amplitude: 500, worldSeed: 42 });
    expect(runSimulation(c).chronicle).toEqual(runSimulation(c).chronicle);
    const any = Array.from({ length: 30 }, (_, s) => runSimulation(cfg({ amplitude: 1000, worldSeed: s })))
      .some((r) => r.chronicle.some((e) => e.outcome === 'reversed'));
    expect(any).toBe(true);
  });

  it('factor は妨げず hard は妨げる', () => {
    const ev = structuredClone(EVENT_BY_ID['evt-1560-marune-washizu']);
    expect(new Engine(INITIAL_STATE, [ev]).fire(ev, 0)).toBe('fired');
    ev.preconditions.forEach((c) => { if (c.type === 'flag') c.hard = true; });
    expect(new Engine(INITIAL_STATE, [ev]).fire(ev, 0)).toBe('vanished');
  });

  it('期間外は out_of_range、汎用イベントの隔離違反は例外', () => {
    const late = { ...EVENT_BY_ID[OKE], id: 'late', order: 999, date: { year: 1563, month: 3, precision: 'month' } };
    expect(new Engine(INITIAL_STATE, [late]).run()).toContainEqual(expect.objectContaining({ kind: 'out_of_range' }));
    const bad = [{ ...TEMPLATES[0], effects: [{ type: 'control' }] }];
    expect(() => new Engine(INITIAL_STATE, EVENTS, { genericTemplates: bad })).toThrow(IsolationError);
    expect(() => applyGenericEffect(structuredClone(INITIAL_STATE), { type: 'death' })).toThrow(IsolationError);
  });

  it('同月内の史実ゴーストは未到来の事件を含まない', () => {
    const run = runSimulation(cfg());
    const base = baselineRun();
    const supply = run.steps.find((s) => s.entry?.event_id === 'evt-1560-otaka-supply')!;
    expect(baselineStateAt(run, base, supply.stepIndex).persons['imagawa-yoshimoto'].alive).toBe(true);
    expect(baselineStateAt(run, base, 0)).toBe(base.initialState);
    for (const s of run.steps) {
      const b = baselineStateAt(run, base, s.stepIndex);
      expect([b.persons, b.regions, b.relations, b.flags]).toEqual([s.state.persons, s.state.regions, s.state.relations, s.state.flags]);
    }
  });

  it('層別乖離', () => {
    const base = baselineRun();
    expect(divergenceAt(base, base, base.steps.length - 1).every((d) => d.diverged.length === 0)).toBe(true);
    const run = runSimulation(cfg({ interventions: [iv(CUT_WAR)] }));
    expect(divergenceAt(run, base, 0).every((d) => d.diverged.length === 0)).toBe(true);
    const end = divergenceAt(run, base, run.steps.length - 1);
    const diverged = Object.values(eventResults(run)).filter((r) => r.outcome !== 'fired');
    expect(end.reduce((n, d) => n + d.diverged.length, 0)).toBe(diverged.length);
    expect(end.find((d) => d.layer === 'L3')!.diverged.map((r) => r.eventId)).toContain(OKE);
  });
});

describe('手入れ道具', () => {
  const run = (patch: Partial<WorldConfig> = {}) => runSimulation(cfg(patch));
  const pick = (c: WorldConfig, tool: ToolKind, effect: Effect, pos = 0) =>
    candidates(runSimulation(c), tool, pos).find((x) => JSON.stringify(x.effect) === JSON.stringify(effect));

  it('水やり', () => {
    const otaka: Effect = { type: 'control', region: 'otaka', faction: 'oda' };
    expect(pick(cfg(), 'water', otaka)).toBeTruthy();
    expect(outcomes(cfg({ interventions: [iv(otaka)] }))['evt-1560-otaka-supply']).toBe('vanished');
    const o = outcomes(cfg({ interventions: [iv({ type: 'control', region: 'suruga', faction: 'matsudaira' })] }));
    expect(o[OKE]).toBe('fallback');
    expect(o['evt-1560-motoyasu-okazaki']).toBe('vanished');
  });

  it('剪定', () => {
    const c = cfg({ interventions: [iv(CUT_WAR)] });
    expect(outcomes(c)[OKE]).toBe('vanished');
    expect(final(c).persons['imagawa-yoshimoto'].alive).toBe(true);
    const mino = cfg({ interventions: [iv({ type: 'relation_remove', between: ['oda', 'saito'], kind: 'war' }, 12)] });
    expect(outcomes(mino)['evt-1561-moribe']).toBe('vanished');
    expect(outcomes(mino)['evt-1562-moribe-withdrawal']).toBe('vanished');
  });

  it('種まきで西三河平定が復活する', () => {
    const pruned = cfg({ interventions: [iv(CUT_WAR)] });
    expect(outcomes(pruned)['evt-1560-motoyasu-mikawa']).toBe('vanished');
    expect(pick(pruned, 'seed', BASE_FLAG, 7)).toBeTruthy();
    expect(outcomes(addIntervention(pruned, iv(BASE_FLAG, 7, 'seed')))['evt-1560-motoyasu-mikawa']).toBe('fired');
  });

  it('種まきは重複と war/peace 併存を除外し、後の史実と衝突する候補を選べなくする', () => {
    const seeds = candidates(run(), 'seed', 0);
    const keys = seeds.map((c) => JSON.stringify(c.effect));
    expect(keys).not.toContain(JSON.stringify({ type: 'relation_add', between: ['imagawa', 'oda'], kind: 'war' }));
    expect(keys).not.toContain(JSON.stringify({ type: 'relation_add', between: ['imagawa', 'oda'], kind: 'peace' }));
    for (const kind of ['peace', 'war']) {
      const c = seeds.find((s) => s.effect?.type === 'relation_add' && s.effect.kind === kind
        && s.effect.between.includes('oda') && s.effect.between.includes('matsudaira'))!;
      expect(c.blocked, kind).toBeTruthy();
    }
    expect(relationViolations(runSimulation(cfg({ interventions: [iv(PEACE)] })))[0].problem).toBe('duplicate');
  });

  it('和睦を剪定した後は種まきでき、清洲訪問の前提を満たす', () => {
    const cut: Effect = { type: 'relation_remove', between: ['oda', 'matsudaira'], kind: 'peace' };
    const pruned = cfg({ interventions: [iv(cut, 17, 'prune')] });
    expect(outcomes(pruned)['evt-1562-kiyosu-visit']).toBe('vanished');
    const c = pick(pruned, 'seed', { ...PEACE, between: ['matsudaira', 'oda'] } as Effect, 18)!;
    expect(c.blocked).toBeUndefined();
    const seeded = addIntervention(pruned, iv(PEACE, 18, 'seed'));
    expect(outcomes(seeded)['evt-1562-kiyosu-visit']).toBe('fired');
    expect(relationViolations(runSimulation(seeded))).toEqual([]);
  });

  it('支柱: 保護プリセットで対象が生存し、防げない人物は明示する', () => {
    const list = candidates(run(), 'support', 0);
    for (const person of ['imagawa-yoshimoto', 'sakuma-morishige', 'oda-hidetoshi', 'hibino-kiyozane', 'nagai-michiyasu', 'udono-nagateru']) {
      const presets = list.filter((c) => c.target === person && c.effect && c.effect.type !== 'succession');
      expect(presets.length, person).toBeGreaterThan(0);
      for (const p of presets) {
        expect(final(cfg({ interventions: [iv(p.effect!, 0, 'support')] })).persons[person].alive, p.label).toBe(true);
      }
    }
    for (const person of ['saito-yoshitatsu', 'endo-morikazu']) {
      expect(list.some((c) => c.target === person && c.blocked)).toBe(true);
    }
    const succ = list.find((c) => c.effect?.type === 'succession' && c.target === 'imagawa-yoshimoto')!;
    expect(final(cfg({ interventions: [iv(succ.effect!)] })).factions.imagawa.head).toBe('imagawa-yoshimoto');
  });

  it('行動力: 予約分も消費し、どの月でも負にならず、未来の予約は破棄される', () => {
    expect([0, 5, 6, 11, 12, 31].map(earned)).toEqual([4, 4, 5, 5, 6, 6]);
    let c = cfg();
    for (let n = 0; n < 4; n++) c = addIntervention(c, iv({ type: 'flag', flag: `f${n}`, value: true }, 3));
    expect(actionPoints(c.interventions, 2)).toMatchObject({ applyPos: 3, available: 0, usable: false });
    expect(() => addIntervention(c, iv(BASE_FLAG, 3))).toThrow();
    expect(canApplyTool(c.interventions, 6)).toBe(true);
    c = addIntervention(addIntervention(c, iv(BASE_FLAG, 6)), iv(PEACE, 12));
    expect(isLedgerValid(c.interventions)).toBe(true);
    expect(actionPoints(c.interventions, 20).note).toContain('上限');
    const trimmed = addIntervention(c, iv(CUT_WAR, 1));
    expect(trimmed.interventions.map((i) => i.monthPos)).toEqual([1]);
    expect(actionPoints([], 31)).toMatchObject({ applyPos: null, usable: false });
  });
});

describe('能力値編集と影響プレビュー', () => {
  const NOBUNAGA = INITIAL_STATE.persons['oda-nobunaga'].stats;

  it('S0 が参照する能力は3件', () => {
    expect(STAT_REFS.map((r) => `${r.person}.${r.stat}>=${r.gte}`)).toEqual([
      'matsudaira-motoyasu.leadership>=65', 'oda-nobunaga.intellect>=75', 'oda-nobunaga.leadership>=70',
    ]);
  });

  it('振幅0は結果不変と返す', () => {
    const p = previewStats(runSimulation(cfg()), 'oda-nobunaga', { ...NOBUNAGA, intellect: 60 });
    expect(p.zeroAmplitude).toBe(true);
    expect(p.diff.events).toEqual([]);
    expect(p.crossings[0].message).toContain('ゆらぎ 0');
  });

  it('振幅300 seed2 で桶狭間が反転する', () => {
    const p = previewStats(runSimulation(cfg({ amplitude: 300, worldSeed: 2 })), 'oda-nobunaga', { ...NOBUNAGA, intellect: 60 });
    expect(p.diff.events).toContainEqual(expect.objectContaining({ eventId: OKE, from: 'fired', to: 'reversed' }));
    expect(p.crossings[0].message).toContain('結果が変化する見込み');
  });

  it('振幅300 seed0 で攻め手（元康）の統率を下げると丸根・鷲津が反転し、守備側（佐久間）を下げても変わらない', () => {
    const base = runSimulation(cfg({ amplitude: 300 }));
    const attackerWeak = runSimulation(cfg({ amplitude: 300, statOverrides: { 'matsudaira-motoyasu': { leadership: 30 } } }));
    expect(diffRuns(base, attackerWeak).events).toContainEqual(
      expect.objectContaining({ eventId: 'evt-1560-marune-washizu', from: 'fired', to: 'reversed' }),
    );
    const defenderWeak = runSimulation(cfg({ amplitude: 300, statOverrides: { 'sakuma-morishige': { leadership: 30 } } }));
    expect(diffRuns(base, defenderWeak).events).not.toContainEqual(
      expect.objectContaining({ eventId: 'evt-1560-marune-washizu' }),
    );
  });
});
