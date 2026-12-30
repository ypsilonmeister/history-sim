/** 発生型ビューアの再生・手入れ・無介入との差分。 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { cutInsFor, type CutInCard } from '../adapter/incidentView.ts';
import { successionCutInsFor, type SuccessionCutIn } from '../adapter/successionView.ts';
import { IncidentConfig, type Intervention } from '../engine/incident/index.ts';
import type { ConfigValues } from '../engine/incident/types.ts';
import { diffChronicles, diffSummaries, highlightIncidents, summarizeState } from '../engine/integration/compare.ts';
import { runWithNaming, type IntegrationResult } from '../engine/integration/runner.ts';
import { monthLabel } from '../engine/integration/text.ts';
import type { WorldDef } from '../data/worldDef.ts';
import { describeInterventions, sameOverrides, type IncidentSettings } from './specimens.ts';
import { upsertIntervention } from './interventions.ts';

export const SPEEDS = { ゆっくり: 1400, 標準: 700, 速い: 250, 超速い: 100 } as const;
export type Speed = keyof typeof SPEEDS;

/** カットインを出さない条件（#246）: 手動の無効化、または超速い（割り込みで止めない）。 */
export const cutInsSuppressed = (speed: Speed, muted: boolean): boolean => muted || speed === '超速い';

export const runIn = (def: WorldDef, s: IncidentSettings): IntegrationResult =>
  runWithNaming(def.world, { worldSeed: s.worldSeed, amplitude: s.amplitude, interventions: s.interventions, registry: def.registry,
    // 実験機構の上書き（#242）。無いときは既定の IncidentConfig のまま
    config: s.configOverrides ? new IncidentConfig(s.configOverrides as Partial<ConfigValues>) : undefined,
    // UI は状態ハッシュを読まない。毎月の SHA-256 を省く
    captureStateHashes: false });

interface WorldState {
  settings: IncidentSettings;
  run: IntegrationResult;
  /** 無介入の結果。手入れが 0 件なら run と同一参照。 */
  baseline: IntegrationResult;
}

/** 無介入の結果を、再実行せずに済むなら再利用して返す。 */
const baselineFor = (
  prev: WorldState | null,
  next: IncidentSettings,
  result: IntegrationResult,
  run: (s: IncidentSettings) => IntegrationResult,
): IntegrationResult => {
  if (next.interventions.length === 0) return result;
  if (prev && prev.settings.worldSeed === next.worldSeed && prev.settings.amplitude === next.amplitude
    && sameOverrides(prev.settings.configOverrides, next.configOverrides)) return prev.baseline;
  return run({ worldSeed: next.worldSeed, amplitude: next.amplitude, interventions: [], configOverrides: next.configOverrides });
};

/** 開くときの条件。result は、切り替える前に計算できたときの結果。 */
export interface SimulationStart {
  settings: IncidentSettings;
  notice: string;
  verify?: (run: IntegrationResult) => void;
  result?: IntegrationResult;
}

/** def が変わる場合は呼び出し側で key を変えて作り直す（世界ごとに状態を持ち越さない）。 */
export function useIncidentSimulation(def: WorldDef, start?: SimulationStart, suspendPlayback = false) {
  const run = useCallback((s: IncidentSettings) => runIn(def, s), [def]);
  const [world, setWorld] = useState<WorldState>(() => {
    const settings: IncidentSettings = start?.settings ?? { worldSeed: 0, amplitude: 0, interventions: [] };
    const result = start?.result ?? run(settings);
    start?.verify?.(result);
    return { settings, run: result, baseline: baselineFor(null, settings, result, run) };
  });
  const { settings, baseline } = world;
  const current = world.run;
  const { first, last } = current;
  /** first - 1 は開始前。 */
  const [viewMonth, setViewMonth] = useState(first - 1);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState<Speed>('標準');
  const [cutInsMuted, setCutInsMuted] = useState(false);
  const suppressCutIns = cutInsSuppressed(speed, cutInsMuted);
  const [ending, setEnding] = useState(false);
  const [notice, setNotice] = useState<{ text: string; error?: boolean } | null>(start ? { text: start.notice } : null);
  /** 表示待ちのカットイン。空になるまで再生も結末も待つ。 */
  const [cutIns, setCutIns] = useState<(CutInCard | SuccessionCutIn)[]>([]);

  const cardsOf = useCallback((result: IntegrationResult, month: number) =>
    [...cutInsFor(result, month), ...successionCutInsFor(result, def, month)], [def]);

  const goTo = useCallback((month: number) => {
    const next = Math.max(first - 1, Math.min(last, month));
    setViewMonth(next);
    if (next === last) setPlaying(false);
    setEnding(next === last);
  }, [first, last]);

  /** 月を1つ進め、その月のカットインを出す（再生と「次の月」）。抑制中は出さない。 */
  const advance = useCallback(() => {
    if (viewMonth >= last) return;
    setCutIns(suppressCutIns ? [] : cardsOf(current, viewMonth + 1));
    goTo(viewMonth + 1);
  }, [current, viewMonth, last, goTo, cardsOf, suppressCutIns]);

  // 抑制が有効になったら、表示待ちのカットインも消して再生を止めない（#246）
  useEffect(() => {
    if (suppressCutIns && cutIns.length) setCutIns([]);
  }, [suppressCutIns, cutIns.length]);

  const waiting = cutIns.length > 0;
  useEffect(() => {
    if (!playing || waiting || suspendPlayback) return;
    const timer = setTimeout(advance, SPEEDS[speed]);
    return () => clearTimeout(timer);
  }, [playing, waiting, suspendPlayback, speed, advance]);

  const togglePlay = () => {
    if (!playing && viewMonth === last) {
      setViewMonth(first - 1);
      setCutIns([]);
    }
    setEnding(false);
    setPlaying(!playing);
  };

  /** 再計算に失敗したら（対象の作戦が消えた等）、世界は変えずに理由を出す。 */
  const apply = (next: IncidentSettings): IntegrationResult | null => {
    try {
      const result = run(next);
      setWorld({ settings: next, run: result, baseline: baselineFor(world, next, result, run) });
      setPlaying(false);
      setEnding(false);
      setCutIns([]);
      return result;
    } catch (error) {
      setNotice({ text: `再計算できないため変更を取り消しました: ${(error as Error).message}`, error: true });
      return null;
    }
  };

  /** 過去は書き換えないので、表示している月の翌月へ投入する。 */
  const targetMonth = viewMonth < last ? viewMonth + 1 : null;

  const intervene = (draft: Omit<Intervention, 'month_index'>): boolean => {
    if (targetMonth === null) return false;
    const iv = { ...draft, month_index: targetMonth } as Intervention;
    const interventions = upsertIntervention(settings.interventions, iv);
    const result = apply({ ...settings, interventions });
    if (!result) return false;
    setViewMonth(targetMonth);
    setCutIns(cardsOf(result, targetMonth));
    const [{ label }] = describeInterventions(result.chronicle, result.state, [iv]);
    const diff = diffChronicles(baseline, result);
    const kept = interventions.filter((x) => x.month_index > targetMonth).length;
    setNotice({
      text: [
        label,
        iv.kind === 'kill_person' ? '' : '当月の合戦および翌月以降の判断に反映',
        `無介入との差: 新規 ${diff.added.length}・消滅 ${diff.removed.length}・結果変化 ${diff.changed.length}`,
        kept ? `今後の手入れ ${kept} 件を保持したまま再計算しました` : '',
      ].filter(Boolean).join('｜'),
    });
    return true;
  };

  const removeIntervention = (index: number | null) => {
    const interventions = index === null ? [] : settings.interventions.filter((_, i) => i !== index);
    if (apply({ ...settings, interventions })) setNotice({ text: index === null ? '手入れをすべて消しました' : '手入れを削除しました' });
  };

  const restart = (next: IncidentSettings, text: string, month = first - 1) => {
    if (!apply(next)) return false;
    setViewMonth(month);
    setNotice({ text });
    return true;
  };

  // 勢力名の切替（名跡継承、§11-33）に表示月が要る。State は月を持たないので、表示用に足す（エンジンの State は変えない）
  const state = useMemo(() => ({ ...current.timeline.getStateAtMonth(viewMonth), current_month: viewMonth }), [current, viewMonth]);
  const baselineState = useMemo(() => ({ ...baseline.timeline.getStateAtMonth(viewMonth), current_month: viewMonth }), [baseline, viewMonth]);
  const diff = useMemo(() => diffChronicles(baseline, current), [baseline, current]);
  const marks = useMemo(() => (settings.interventions.length ? highlightIncidents(current.chronicle, diff) : new Map()),
    [current, diff, settings.interventions]);
  const changed = useMemo(() => diffSummaries(summarizeState(baselineState), summarizeState(state)), [state, baselineState]);

  return {
    settings, run: current, baseline, state, viewMonth, targetMonth, playing, speed, setSpeed,
    cutInsMuted, setCutInsMuted,
    ending: ending && !waiting,
    cutIn: cutIns[0] ?? null,
    dismissCutIn: useCallback(() => setCutIns((q) => q.slice(1)), []),
    stepForward: () => { setPlaying(false); advance(); },
    closeEnding: useCallback(() => setEnding(false), []), notice, diff, marks, changed, baselineState,
    dateLabel: viewMonth < first ? `${monthLabel(first)} 開始前` : monthLabel(viewMonth),
    goTo: (month: number) => {
      setPlaying(false);
      setCutIns([]);
      goTo(month);
    },
    def, notify: (text: string, error?: boolean) => setNotice({ text, error }), togglePlay, intervene, removeIntervention, restart,
  };
}

export type IncidentSimulation = ReturnType<typeof useIncidentSimulation>;
