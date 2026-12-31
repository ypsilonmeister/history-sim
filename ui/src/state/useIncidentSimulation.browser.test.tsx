/** 実行回数とベースラインの共有（L3）。世界の結果は見ず、呼び出し回数・オプション・参照だけを検証する。 */
import { flushSync } from 'react-dom';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { toIndex } from '../engine/integration/runner.ts';
import { OKEHAZAMA_SHORT } from '../test-fixtures/worlds.ts';
import { useIncidentSimulation, type IncidentSimulation } from './useIncidentSimulation.ts';
import type { IncidentSettings } from './specimens.ts';

const spy = vi.hoisted(() => ({ calls: [] as { interventions: number; captureStateHashes?: boolean }[] }));
vi.mock('../engine/integration/runner.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../engine/integration/runner.ts')>();
  return {
    ...actual,
    // 画面の実行はすべて startRun を通る（一括も分割も）
    startRun: (...args: Parameters<typeof actual.startRun>) => {
      spy.calls.push({ interventions: args[1]?.interventions?.length ?? 0, captureStateHashes: args[1]?.captureStateHashes });
      return actual.startRun(...args);
    },
  };
});

const def = OKEHAZAMA_SHORT();
const FIRST = toIndex(def.world.period.start);
const kill = (person_id: string) => ({ kind: 'kill_person' as const, person_id });

let root: Root;
let host: HTMLElement;
let sim: IncidentSimulation;

function Probe({ start }: { start?: { settings: IncidentSettings; notice: string } }) {
  sim = useIncidentSimulation(def, start);
  return null;
}
const mount = (start?: { settings: IncidentSettings; notice: string }) => flushSync(() => root.render(<Probe start={start} />));
/** 分割計算が終わるまで待つ。条件を指定して始めたときは一括なので、すぐ返る。 */
const mounted = async (start?: { settings: IncidentSettings; notice: string }) => {
  mount(start);
  await expect.poll(() => sim.computing, { timeout: 10_000 }).toBe(false);
};
/** 直前の呼び出しからの実行回数を数える。 */
const count = (act: () => void) => {
  const before = spy.calls.length;
  flushSync(act);
  return spy.calls.slice(before);
};

beforeEach(() => {
  spy.calls = [];
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});
afterEach(() => {
  root.unmount();
  host.remove();
});

describe('useIncidentSimulation の実行回数', () => {
  it('介入 0 件の初期表示は 1 回だけ実行し、baseline を共有する。状態ハッシュは取らない', () => {
    mount();
    expect(spy.calls).toStrictEqual([{ interventions: 0, captureStateHashes: false }]);
    expect(sim.baseline).toBe(sim.run);
  });

  it('介入ありで始めると 2 回実行し、baseline は別の結果になる', () => {
    mount({ settings: { worldSeed: 0, amplitude: 0, interventions: [{ month_index: FIRST, ...kill('imagawa-ujizane') }] }, notice: '' });
    expect(spy.calls).toStrictEqual([
      { interventions: 1, captureStateHashes: false },
      { interventions: 0, captureStateHashes: false },
    ]);
    expect(sim.baseline).not.toBe(sim.run);
  });

  it('手入れの追加・増減では baseline を再実行しない', async () => {
    await mounted();
    const initial = sim.run;
    flushSync(() => sim.goTo(FIRST - 1));
    expect(count(() => sim.intervene(kill('imagawa-ujizane')))).toStrictEqual([{ interventions: 1, captureStateHashes: false }]);
    expect(sim.baseline).toBe(initial);
    expect(sim.baseline).not.toBe(sim.run);
    flushSync(() => sim.goTo(FIRST - 1));
    expect(count(() => sim.intervene(kill('oda-nobunaga')))).toHaveLength(1);
    expect(sim.settings.interventions).toHaveLength(2);
    expect(sim.baseline).toBe(initial);
    expect(count(() => sim.removeIntervention(0))).toHaveLength(1);
    expect(sim.baseline).toBe(initial);
  });

  it('手入れを全部消すと 1 回の実行で baseline が current と同じになる', async () => {
    await mounted();
    flushSync(() => sim.goTo(FIRST - 1));
    flushSync(() => sim.intervene(kill('imagawa-ujizane')));
    expect(count(() => sim.removeIntervention(null))).toStrictEqual([{ interventions: 0, captureStateHashes: false }]);
    expect(sim.baseline).toBe(sim.run);
  });

  it('別シードで手入れなしに再開すると 1 回だけ実行し、baseline を共有する', async () => {
    await mounted();
    expect(count(() => sim.restart({ worldSeed: 1, amplitude: 0, interventions: [] }, ''))).toStrictEqual([{ interventions: 0, captureStateHashes: false }]);
    expect(sim.baseline).toBe(sim.run);
  });

  it('再実行できない場合は false を返し、元の設定・再生位置・世界線を保つ', async () => {
    await mounted();
    flushSync(() => sim.goTo(FIRST + 1));
    const oldSettings = sim.settings;
    const oldRun = sim.run;
    flushSync(() => {
      expect(sim.restart({ ...oldSettings, interventions: [
        { month_index: FIRST, ...kill('unknown-person') },
      ] }, '成功', FIRST)).toBe(false);
    });
    expect(sim.settings).toBe(oldSettings);
    expect(sim.run).toBe(oldRun);
    expect(sim.viewMonth).toBe(FIRST + 1);
    expect(sim.notice?.error).toBe(true);
  });

  it('別シードで手入れありに再開すると 2 回実行し、baseline を新条件で更新する', async () => {
    await mounted();
    const initial = sim.baseline;
    const calls = count(() => sim.restart({ worldSeed: 1, amplitude: 0, interventions: [{ month_index: FIRST, ...kill('imagawa-ujizane') }] }, ''));
    expect(calls).toStrictEqual([
      { interventions: 1, captureStateHashes: false },
      { interventions: 0, captureStateHashes: false },
    ]);
    expect(sim.baseline).not.toBe(initial);
    expect(sim.baseline).not.toBe(sim.run);
  });
});

describe('開始前の地図を先に出す分割計算', () => {
  it('計算中は開始前に留まり手入れできず、終わると先の月へ進める', async () => {
    mount();
    expect(sim.computing).toBe(true);
    expect(sim.reach).toBe(FIRST - 1);
    expect(sim.targetMonth).toBeNull();
    flushSync(() => sim.goTo(FIRST + 1));
    expect(sim.viewMonth).toBe(FIRST - 1);
    expect(sim.intervene(kill('imagawa-ujizane'))).toBe(false);
    await expect.poll(() => sim.computing, { timeout: 10_000 }).toBe(false);
    expect(spy.calls).toHaveLength(1);
    flushSync(() => sim.goTo(FIRST + 1));
    expect(sim.viewMonth).toBe(FIRST + 1);
    expect(sim.targetMonth).toBe(FIRST + 2);
    expect(sim.run.namingReport).not.toBeNull();
  });
});
