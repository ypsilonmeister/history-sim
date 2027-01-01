/** 発生型ビューアの再生・手入れ・無介入との差分。 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { cutInsFor, type CutInCard } from '../adapter/incidentView.ts';
import type { SuccessionCutIn } from '../adapter/successionView.ts';
import { IncidentConfig, type Intervention } from '../engine/incident/index.ts';
import type { ConfigValues } from '../engine/incident/types.ts';
import { diffChronicles, diffSummaries, highlightIncidents, summarizeState } from '../engine/integration/compare.ts';
import { startRun, type IntegrationResult, type RunSteps } from '../engine/integration/runner.ts';
import { monthLabel } from '../engine/integration/text.ts';
import type { WorldDef } from '../data/worldDef.ts';
import { describeInterventions, sameOverrides } from './specimenBase.ts';
import type { IncidentSettings } from './specimens.ts';
import { upsertIntervention } from './interventions.ts';
import { runChunk } from './progressiveRun.ts';

export const SPEEDS = { ゆっくり: 1400, 標準: 700, 速い: 250, 超速い: 100 } as const;
export type Speed = keyof typeof SPEEDS;

/** カットインを出さない条件（#246）: 手動の無効化、または超速い（割り込みで止めない）。 */
export const cutInsSuppressed = (speed: Speed, muted: boolean): boolean => muted || speed === '超速い';

const startIn = (def: WorldDef, s: IncidentSettings): RunSteps =>
  startRun(def.world, { worldSeed: s.worldSeed, amplitude: s.amplitude, interventions: s.interventions, registry: def.registry,
    // 実験機構の上書き（#242）。無いときは既定の IncidentConfig のまま
    config: s.configOverrides ? new IncidentConfig(s.configOverrides as Partial<ConfigValues>) : undefined,
    // UI は状態ハッシュを読まない。毎月の SHA-256 を省く
    captureStateHashes: false });

export const runIn = (def: WorldDef, s: IncidentSettings): IntegrationResult => startIn(def, s).finish();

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

export type SuccessionCutInsFor = typeof import('../adapter/successionView.ts').successionCutInsFor;
type PendingSuccession = { type: 'pending_succession'; key: string; month: number; run: IntegrationResult };
type CutInEntry = CutInCard | SuccessionCutIn | PendingSuccession;

/** def が変わる場合は呼び出し側で key を変えて作り直す（世界ごとに状態を持ち越さない）。 */
export function useIncidentSimulation(
  def: WorldDef,
  start?: SimulationStart,
  suspendPlayback = false,
  successionCutIns?: SuccessionCutInsFor,
) {
  const run = useCallback((s: IncidentSettings) => runIn(def, s), [def]);
  // 条件の指定がない最初の表示は、開始前の地図を先に出して残りを分割して計算する。
  // 共有リンク・標本・世界の切り替え（start あり）は、今までどおり一括で計算する。
  const [steps] = useState(() => (start ? null : startIn(def, { worldSeed: 0, amplitude: 0, interventions: [] })));
  const [world, setWorld] = useState<WorldState>(() => {
    const settings: IncidentSettings = start?.settings ?? { worldSeed: 0, amplitude: 0, interventions: [] };
    if (steps) {
      const result = steps.partial();
      return { settings, run: result, baseline: result };
    }
    const result = start?.result ?? run(settings);
    start?.verify?.(result);
    return { settings, run: result, baseline: baselineFor(null, settings, result, run) };
  });
  const { settings, baseline } = world;
  const current = world.run;
  const { first, last } = current;
  /** 分割計算の途中なら計算済みの最後の月（年末ごとに更新）。終われば null。 */
  const [progress, setProgress] = useState<number | null>(() => (steps ? steps.through() : null));
  const computing = progress !== null;
  /** 表示・再生できる最後の月。 */
  const reach = progress ?? last;
  /** first - 1 は開始前。 */
  const [viewMonth, setViewMonth] = useState(first - 1);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState<Speed>('標準');
  const [cutInsMuted, setCutInsMuted] = useState(false);
  const suppressCutIns = cutInsSuppressed(speed, cutInsMuted);
  const [ending, setEnding] = useState(false);
  const [notice, setNotice] = useState<{ text: string; error?: boolean } | null>(start ? { text: start.notice } : null);
  /** 表示待ちのカットイン。空になるまで再生も結末も待つ。 */
  const [cutIns, setCutIns] = useState<CutInEntry[]>([]);

  const cardsOf = useCallback((result: IntegrationResult, month: number): CutInEntry[] => {
    const base: CutInEntry[] = cutInsFor(result, month);
    if (successionCutIns) return [...base, ...successionCutIns(result, def, month)];
    const hasSuccession = result.chronicle.some((i) =>
      i.month_index === month && (i.kind === 'abdication' || i.kind === 'succession'));
    return hasSuccession
      ? [...base, { type: 'pending_succession', key: `pending-succession-${month}`, month, run: result }]
      : base;
  }, [def, successionCutIns]);

  /** 計算中に命名まで済ませた途中結果と、その時点の計算済みの月。表示月が追い越したら作り直す。 */
  const named = useRef<{ through: number; run: IntegrationResult } | null>(null);
  const resultFor = useCallback((month: number): IntegrationResult => {
    if (!steps || !computing || month < first) return current;
    // timeline はエンジンと共有して先へ進むので、命名した時点の月は別に持つ
    if (!named.current || named.current.through < month) {
      named.current = { through: steps.through(), run: steps.partial({ naming: true }) };
    }
    return named.current.run;
  }, [steps, computing, current, first]);

  useEffect(() => {
    if (!steps) return;
    let timer = 0;
    const tick = () => {
      try {
        const { through, notify } = runChunk(steps);
        if (through >= steps.last) {
          const result = steps.finish();
          setWorld((w) => ({ ...w, run: result, baseline: result }));
          setProgress(null);
          return;
        }
        if (notify) setProgress(through);
        timer = window.setTimeout(tick);
      } catch (error) {
        setNotice({ text: `計算を続けられませんでした。ページを再読み込みしてください: ${(error as Error).message}`, error: true });
      }
    };
    // 開始前の地図を描く機会を1回挟んでから始める
    const frame = requestAnimationFrame(() => { timer = window.setTimeout(tick); });
    return () => { cancelAnimationFrame(frame); clearTimeout(timer); };
  }, [steps]);

  const goTo = useCallback((month: number) => {
    const next = Math.max(first - 1, Math.min(reach, month));
    setViewMonth(next);
    if (next === last) setPlaying(false);
    setEnding(next === last);
  }, [first, last, reach]);

  /** 月を1つ進め、その月のカットインを出す（再生と「次の月」）。抑制中は出さない。 */
  const advance = useCallback(() => {
    // 計算が追いつくまで待つ。reach が進むと再生の予約が張り直される
    if (viewMonth >= reach) return;
    setCutIns(suppressCutIns ? [] : cardsOf(resultFor(viewMonth + 1), viewMonth + 1));
    goTo(viewMonth + 1);
  }, [viewMonth, reach, goTo, cardsOf, resultFor, suppressCutIns]);

  // 抑制が有効になったら、表示待ちのカットインも消して再生を止めない（#246）
  useEffect(() => {
    if (suppressCutIns && cutIns.length) setCutIns([]);
  }, [suppressCutIns, cutIns.length]);

  // dialogs チャンクの先読み完了前に発生した家督交替の待ち項目を、読み込み完了時に展開する
  useEffect(() => {
    if (!successionCutIns) return;
    setCutIns((q) => (q.some((c) => c.type === 'pending_succession')
      ? q.flatMap((c) => (c.type === 'pending_succession' ? successionCutIns(c.run, def, c.month) : [c]))
      : q));
  }, [successionCutIns, def]);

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
    if (computing) return null;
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
  const targetMonth = !computing && viewMonth < last ? viewMonth + 1 : null;

  const intervene = (draft: Omit<Intervention, 'month_index'>): boolean => {
    if (targetMonth === null) return false;
    const iv = { ...draft, month_index: targetMonth } as Intervention;
    const interventions = upsertIntervention(settings.interventions, iv);
    const result = apply({ ...settings, interventions });
    if (!result) return false;
    setViewMonth(targetMonth);
    setCutIns(cardsOf(result, targetMonth));
    const [{ label }] = describeInterventions(result.chronicle, result.state, [iv]);
    const kept = interventions.filter((x) => x.month_index > targetMonth).length;
    setNotice({
      text: [
        label,
        iv.kind === 'kill_person' ? '' : '当月の合戦および翌月以降の判断に反映',
        '変わったことは「戦況」にまとめます',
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
  const state = useMemo(() => ({ ...current.timeline.getStateAtMonth(viewMonth), current_month: viewMonth }), [current.timeline, viewMonth]);
  const baselineState = useMemo(() => ({ ...baseline.timeline.getStateAtMonth(viewMonth), current_month: viewMonth }), [baseline.timeline, viewMonth]);
  const diff = useMemo(() => diffChronicles(baseline, current), [baseline, current]);
  const marks = useMemo(() => (settings.interventions.length ? highlightIncidents(current.chronicle, diff) : new Map()),
    [current, diff, settings.interventions]);
  const changed = useMemo(() => diffSummaries(summarizeState(baselineState), summarizeState(state)), [state, baselineState]);

  const shown = useMemo(() => resultFor(viewMonth), [resultFor, viewMonth]);

  return {
    computing, reach, settings, run: shown, baseline: computing ? shown : baseline, state, viewMonth, targetMonth, playing, speed, setSpeed,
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
    def, notify: (text: string, error?: boolean) => setNotice({ text, error }), dismissNotice: () => setNotice(null), togglePlay, intervene, removeIntervention, restart,
  };
}

export type IncidentSimulation = ReturnType<typeof useIncidentSimulation>;
