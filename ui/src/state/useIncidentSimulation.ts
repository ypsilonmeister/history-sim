/** 発生型ビューアの再生・手入れ・無介入との差分。 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { cutInsFor, type CutInCard } from '../adapter/incidentView.ts';
import { successionCardsFor, type SuccessionCard } from '../adapter/successionView.ts';
import type { Intervention } from '../engine/incident/index.ts';
import { diffChronicles, diffSummaries, highlightIncidents, summarizeState } from '../engine/integration/compare.ts';
import { runWithNaming, type IntegrationResult } from '../engine/integration/runner.ts';
import { monthLabel } from '../engine/integration/text.ts';
import type { WorldDef } from '../data/worlds.ts';
import { describeInterventions, type IncidentSettings } from './specimens.ts';

export const SPEEDS = { ゆっくり: 1400, 標準: 700, 速い: 250 } as const;
export type Speed = keyof typeof SPEEDS;

const runIn = (def: WorldDef, s: IncidentSettings): IntegrationResult =>
  runWithNaming(def.world, { worldSeed: s.worldSeed, amplitude: s.amplitude, interventions: s.interventions, registry: def.registry });

/** 同じ月の同じ対象への手入れは最新の値で上書きする。 */
const slot = (iv: Intervention) =>
  [iv.month_index, iv.kind, iv.person_id, iv.stat, iv.target_type, iv.target_id, iv.field].join('|');

/** def が変わる場合は呼び出し側で key を変えて作り直す（世界ごとに状態を持ち越さない）。 */
export function useIncidentSimulation(def: WorldDef, start?: { settings: IncidentSettings; notice: string }) {
  const run = useCallback((s: IncidentSettings) => runIn(def, s), [def]);
  const [world, setWorld] = useState(() => {
    const settings: IncidentSettings = start?.settings ?? { worldSeed: 0, amplitude: 0, interventions: [] };
    return { settings, run: run(settings) };
  });
  const { settings } = world;
  const current = world.run;
  const { first, last } = current;
  const baseline = useMemo(() => run({ worldSeed: settings.worldSeed, amplitude: settings.amplitude, interventions: [] }),
    [run, settings.worldSeed, settings.amplitude]);
  /** first - 1 は開始前。 */
  const [viewMonth, setViewMonth] = useState(first - 1);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState<Speed>('標準');
  const [ending, setEnding] = useState(false);
  const [notice, setNotice] = useState<{ text: string; error?: boolean } | null>(start ? { text: start.notice } : null);
  /** 表示待ちのカットイン。空になるまで再生も結末も待つ。 */
  const [cutIns, setCutIns] = useState<CutInCard[]>([]);

  /** 表示待ちの家督交替。カットインと同じく、空になるまで再生も結末も待つ。 */
  const [successions, setSuccessions] = useState<SuccessionCard[]>([]);
  const [successionPause, setPause] = useState(true);
  const successionPending = successions.length > 0;
  const successionsOf = useCallback((result: IntegrationResult, month: number) =>
    (successionPause ? successionCardsFor(result, def, month) : []), [def, successionPause]);

  const goTo = useCallback((month: number) => {
    const next = Math.max(first - 1, Math.min(last, month));
    setViewMonth(next);
    if (next === last) setPlaying(false);
    setEnding(next === last);
  }, [first, last]);

  /** 月を1つ進め、その月のカットインを出す（再生と「次の月」）。 */
  const advance = useCallback(() => {
    // 待機中の家督交替を、次の月のカードで上書きしない
    if (viewMonth >= last || successionPending) return;
    setCutIns(cutInsFor(current, viewMonth + 1));
    setSuccessions(successionsOf(current, viewMonth + 1));
    goTo(viewMonth + 1);
  }, [current, viewMonth, last, goTo, successionPending, successionsOf]);

  const waiting = cutIns.length > 0 || successionPending;
  useEffect(() => {
    if (!playing || waiting) return;
    const timer = setTimeout(advance, SPEEDS[speed]);
    return () => clearTimeout(timer);
  }, [playing, waiting, speed, advance]);

  /** 最終月で家督交替が待機している間は、キューを捨てる操作（再生・最後まで）を受け付けない。 */
  const holdAtEnd = successionPending && viewMonth === last;

  const togglePlay = () => {
    if (holdAtEnd) return;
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
      setWorld({ settings: next, run: result });
      setPlaying(false);
      setEnding(false);
      setCutIns([]);
      setSuccessions([]);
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
    const interventions = [...settings.interventions.filter((x) => slot(x) !== slot(iv)), iv]
      .sort((a, b) => a.month_index - b.month_index);
    const pending = successions;
    const result = apply({ ...settings, interventions });
    if (!result) return false;
    // 待機中の月の事件は変わらないので、各カードを元の月から手入れ後の結果で作り直す
    setSuccessions([
      ...pending.flatMap((c) => successionsOf(result, c.month).filter((x) => x.key === c.key)),
      ...successionsOf(result, targetMonth),
    ]);
    setViewMonth(targetMonth);
    setCutIns(cutInsFor(result, targetMonth));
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

  const restart = (next: IncidentSettings, text: string) => {
    if (!apply(next)) return;
    setViewMonth(first - 1);
    setNotice({ text });
  };

  const head = successions[0];
  const successionCount = useMemo(() => {
    if (!head) return null;
    const total = successionCardsFor(current, def, head.month).length;
    const remaining = successions.filter((c) => c.month === head.month).length;
    return { index: total - remaining + 1, total, remaining };
  }, [current, def, head, successions]);

  const setSuccessionPause = useCallback((on: boolean) => {
    setPause(on);
    if (!on) setSuccessions([]);
  }, []);

  // 勢力名の切替（名跡継承、§11-33）に表示月が要る。State は月を持たないので、表示用に足す（エンジンの State は変えない）
  const state = useMemo(() => ({ ...current.timeline.getStateAtMonth(viewMonth), current_month: viewMonth }), [current, viewMonth]);
  const baselineState = useMemo(() => ({ ...baseline.timeline.getStateAtMonth(viewMonth), current_month: viewMonth }), [baseline, viewMonth]);
  const diff = useMemo(() => diffChronicles(baseline, current), [baseline, current]);
  const marks = useMemo(() => (settings.interventions.length ? highlightIncidents(current.chronicle, diff) : new Map()),
    [current, diff, settings.interventions]);
  const changed = useMemo(() => diffSummaries(summarizeState(baselineState), summarizeState(state)), [state, baselineState]);

  return {
    settings, run: current, baseline, state, viewMonth, targetMonth, playing, speed, setSpeed,
    ending: ending && !waiting,
    cutIn: cutIns[0] ?? null,
    dismissCutIn: useCallback(() => setCutIns((q) => q.slice(1)), []),
    succession: cutIns.length ? null : head ?? null,
    successionCount, successionPending, successionPause, setSuccessionPause,
    dismissSuccession: useCallback((key: string) => setSuccessions((q) => (q[0]?.key === key ? q.slice(1) : q)), []),
    dismissMonthSuccessions: useCallback((month: number) => setSuccessions((q) => q.filter((c) => c.month !== month)), []),
    stepForward: () => { if (successionPending) return; setPlaying(false); advance(); },
    closeEnding: useCallback(() => setEnding(false), []), notice, diff, marks, changed, baselineState,
    dateLabel: viewMonth < first ? `${monthLabel(first)} 開始前` : monthLabel(viewMonth),
    goTo: (month: number) => {
      if (holdAtEnd && month >= last) return;
      setPlaying(false);
      setCutIns([]);
      setSuccessions([]);
      goTo(month);
    },
    def, notify: (text: string, error?: boolean) => setNotice({ text, error }), togglePlay, intervene, removeIntervention, restart,
  };
}

export type IncidentSimulation = ReturnType<typeof useIncidentSimulation>;
