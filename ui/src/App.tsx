import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { baselineStateAt, divergenceAt } from './engine/timeline';
import { EVENTS } from './engine/pack';
import { EVENT_GEO, sitePoint, CLUSTER_IDS } from './data/geography';
import { monthLabel } from './data/calendar';
import { factionName, rankOf, REVERSED_TEXT } from './data/metadata';
import type { ToolKind } from './engine/types';
import { loadSpecimens, makeSpecimen, storeSpecimens, type Specimen } from './state/specimens';
import { useMedia } from './state/useMedia';
import { useSimulation } from './state/useSimulation';
import { ClusterInset } from './components/ClusterInset';
import { BattleLog } from './components/BattleLog';
import { CommandDeck, Playback, Ticker, ToolBar } from './components/CommandDeck';
import { Crest } from './components/Crest';
import { EndingModal } from './components/EndingModal';
import { EventCutIn } from './components/EventCutIn';
import { MapOverlayControls } from './components/MapOverlayControls';
import { OkehazamaStage } from './components/OkehazamaStage';
import { RightPanel, type Tab } from './components/RightPanel';
import { SpecimenBoxModal } from './components/SpecimenBoxModal';
import { ALL_LAYERS, FULL_VIEW, StrategicMap, type Selection, type View } from './components/StrategicMap';
import { ToolDialog } from './components/ToolDialog';
import { TopHud } from './components/TopHud';
import { WorldSettingsDrawer, type ViewSettings } from './components/WorldSettingsDrawer';

const OKEHAZAMA = 'evt-1560-okehazama';
const EVENT_IDS = new Set(EVENTS.map((e) => e.id));

export function App() {
  const sim = useSimulation();
  const { run, baseline, step, index, cutIn } = sim;
  const mobile = useMedia('(max-width: 768px)');
  const systemReduced = useMedia('(prefers-reduced-motion: reduce)');
  const [settings, setSettings] = useState<ViewSettings>({ ghost: '標準', reducedMotion: false, shortCutIns: true });
  const reducedMotion = settings.reducedMotion || systemReduced;
  const [tab, setTab] = useState<Tab>('戦況');
  const [selection, setSelection] = useState<Selection>(null);
  const [view, setView] = useState<View>(FULL_VIEW);
  const [layers, setLayers] = useState(ALL_LAYERS);
  const [diffOnly, setDiffOnly] = useState(false);
  const [inset, setInset] = useState<boolean | null>(null);
  const [focus, setFocus] = useState('oda');
  const [tool, setTool] = useState<ToolKind | null>(null);
  const [panel, setPanel] = useState<'settings' | 'specimens' | null>(null);
  const [sheet, setSheet] = useState(false);
  const [lit, setLit] = useState<string[]>([]);
  const [specimens, setSpecimens] = useState<Specimen[]>(loadSpecimens);
  const [savedNote, setSavedNote] = useState('');
  const [stagePhase, setStagePhase] = useState(0);
  const seenStage = useRef(false);

  const ghost = baselineStateAt(run, baseline, index);
  const divergence = useMemo(() => divergenceAt(run, baseline, index), [run, baseline, index]);
  const cutStep = cutIn !== null ? run.steps[cutIn] : null;
  const staging = cutStep?.entry?.event_id === OKEHAZAMA;
  // 桶狭間は戦死の段階まで直前状態（義元生存）の地図を見せる
  const shownState = staging && (stagePhase < 4 || cutStep.entry!.outcome !== 'fired') ? cutStep.stateBefore : step.state;
  const shownStep = staging && stagePhase < 4 ? { ...step, regionChanges: [], personDeaths: [] } : step;

  const rank = cutStep ? rankOf(cutStep.entry!.event_id!) : null;
  const camera: View = useMemo(() => {
    if (!cutStep || reducedMotion && !staging || rank === 'B') return view;
    if (staging && stagePhase === 0) return view;
    const at = EVENT_GEO[cutStep.entry!.event_id!]?.at;
    if (!at || at === 'gujo' || at === 'suruga' || reducedMotion) return view;
    const [cx, cy] = sitePoint(at);
    return { cx, cy, k: mobile ? 2.2 : 1.85 };
  }, [cutStep, staging, stagePhase, view, reducedMotion, rank, mobile]);

  // 起動位置・1560年5月の戦役中は戦域拡大を自動表示（手動の開閉が優先）
  const nearOkehazama = (step.monthPos === 0 && !!step.entry)
    || (selection?.kind === 'region' && CLUSTER_IDS.includes(selection.id));
  const insetOpen = inset ?? (!mobile && nearOkehazama);

  const select = useCallback((s: Selection) => {
    setSelection(s);
    if (!s) return;
    setTab(s.kind === 'person' ? '人物' : s.kind === 'region' ? '地域・城' : s.kind === 'faction' ? '勢力' : '年代記');
    setSheet(true);
  }, []);

  const jump = (to: number) => {
    sim.goTo(to);
    const e = run.steps[to].entry;
    if (e?.kind !== 'event') return;
    setSelection({ kind: 'event', id: e.event_id! });
    setTab('年代記');
    const at = EVENT_GEO[e.event_id!]?.at;
    if (at && at !== 'gujo') {
      const [cx, cy] = sitePoint(at);
      setView({ cx, cy, k: at === 'suruga' ? 1 : 1.4 });
    }
  };

  const relation = (between: string[], kind: string) => {
    const ev = EVENTS.find((e) => [...e.effects, ...e.preconditions].some((i) =>
      'between' in i && i.kind === kind && i.between.every((x) => between.includes(x))));
    if (ev) select({ kind: 'event', id: ev.id });
    else select({ kind: 'faction', id: between[0] });
  };

  const save = useCallback(() => {
    const next = storeSpecimens([makeSpecimen(run), ...loadSpecimens()]);
    if (next) setSpecimens(next);
    setSavedNote(next ? '保存しました' : '保存できません');
  }, [run]);
  useEffect(() => {
    if (!savedNote) return;
    const t = setTimeout(() => setSavedNote(''), 2000);
    return () => clearTimeout(t);
  }, [savedNote]);

  const deleteIntervention = (id: string) => sim.commit(
    { ...sim.config, interventions: sim.config.interventions.filter((iv) => iv.id !== id) }, '手入れの削除',
  );

  const preview = useCallback((events: string[], target?: string) => {
    setLit(events.filter((e) => EVENT_IDS.has(e)));
    if (target && target in run.initialState.regions) setSelection({ kind: 'region', id: target });
  }, [run]);

  const endCutIn = useCallback(() => {
    if (staging) seenStage.current = true;
    setStagePhase(0);
    sim.endCutIn();
  }, [staging, sim.endCutIn]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      sim.touch();
      const target = e.target as HTMLElement;
      if (document.querySelector('dialog[open]')) return;
      if (!target.closest('[data-keepmode]')) sim.setMode('strategy');
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        if (target.matches('input[type="number"], input[type="text"]')) return;
        e.preventDefault();
        sim.undo();
        return;
      }
      if (target.closest('input, select, textarea, button, [role="button"]')) return;
      if (e.key === 'ArrowRight') sim.goTo(index + 1, true);
      else if (e.key === 'ArrowLeft') sim.goTo(index - 1);
      else if (e.key === ' ') {
        e.preventDefault();
        sim.togglePlay();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const vanished = step.entry?.outcome === 'vanished' ? step.entry : null;
  const failed = vanished ? run.diagnosticsByEntry[step.entryIndex!] : null;
  const selectedRegion = selection?.kind === 'region' ? selection.id : undefined;
  const selectedPerson = selection?.kind === 'person' ? selection.id : undefined;

  return (
    <div className={`app mode-${sim.mode}${sheet ? ' sheet-open' : ''}`} data-motion={reducedMotion ? 'reduced' : 'full'}
      // capture 段階で状態を更新すると radio / checkbox の onChange が失われるので bubble で受ける
      onClick={(e) => {
        sim.touch();
        if (sim.mode === 'observe' && !(e.target as HTMLElement).closest('[data-keepmode]')) sim.setMode('strategy');
      }}
      onPointerMove={(e) => e.buttons && sim.touch()}>
      <TopHud sim={sim} divergence={divergence} focus={focus} onFocus={setFocus} savedNote={savedNote}
        onLayer={() => { setTab('戦況'); setSheet(true); }} onSettings={() => setPanel('settings')} onSave={save} />

      <main className="stage-area">
        <StrategicMap run={run} step={shownStep} state={shownState} ghost={ghost} ghostLevel={settings.ghost}
          diffOnly={diffOnly} layers={layers} view={camera} onView={setView} selection={selection}
          onSelect={select} onRelation={relation} litEvents={lit} mobile={mobile} onOpenInset={() => setInset(true)} />
        <MapOverlayControls view={view} onView={setView} layers={layers} onLayers={setLayers} diffOnly={diffOnly}
          onDiffOnly={setDiffOnly} ghost={settings.ghost} onGhost={(g) => setSettings({ ...settings, ghost: g })}
          insetOpen={insetOpen} onInset={() => setInset(!insetOpen)} />
        {insetOpen && (
          <ClusterInset step={shownStep} state={shownState} ghost={ghost} onClose={() => setInset(false)}
            onSelect={(id) => select({ kind: 'region', id })} />
        )}
        {vanished && cutIn === null && (
          <div className="vanished-banner" role="status">
            <span className="strike">{vanished.title}</span>
            <small>消滅 — 前提が崩れて起きなかった（{failed?.failedHard.length ?? 0}件の前提不成立）</small>
          </div>
        )}
        {step.entry?.outcome === 'reversed' && cutIn === null && (
          <div className="vanished-banner reversed" role="status"><b>{step.entry.title}</b><small>{REVERSED_TEXT}</small></div>
        )}
        {staging && (
          <OkehazamaStage key={cutIn} entry={cutStep.entry!} yoshimoto={cutStep.stateBefore.persons['imagawa-yoshimoto']}
            reducedMotion={reducedMotion} short={settings.shortCutIns && seenStage.current}
            onPhase={setStagePhase} onDone={endCutIn} />
        )}
        {cutStep && !staging && <EventCutIn key={cutIn} step={cutStep} onDone={endCutIn} />}
      </main>

      <aside className="side">
        <button type="button" className="sheet-handle" onClick={() => setSheet(!sheet)} aria-expanded={sheet}>
          {sheet ? '▼ 閉じる' : '▲ 人物・年代記・手入れ'}
        </button>
        <div className="side-tools"><ToolBar sim={sim} onTool={setTool} /></div>
        <RightPanel tab={tab} onTab={setTab} run={run} step={step} ghost={ghost} divergence={divergence}
          selection={selection} onSelect={select} onJump={jump} onDelete={deleteIntervention}
          onWater={() => setTool('water')} onPreview={preview}
          onStatCommit={(c) => {
            if (c.saveFirst) save();
            sim.commit(c.config, c.label, -1);
          }}
          onRaiseAmplitude={() => sim.commit({ ...sim.config, amplitude: 300 }, 'ゆらぎを300に変更')}
          onOpenSettings={() => setPanel('settings')} />
        <BattleLog run={run} stepIndex={index} playing={sim.playing} onJump={jump} />
      </aside>

      {/* スマホ専用: 固定再生帯と武将帯 */}
      <div className="mobile-bar" data-keepmode>
        <Playback sim={sim} />
        <div className="warlords">
          {Object.entries(step.state.factions).map(([f, v]) => (
            <button key={f} type="button" onClick={() => select({ kind: 'person', id: v.head })}>
              <Crest faction={f} size={16} /> {factionName(f)} {step.state.persons[v.head].name}
            </button>
          ))}
        </div>
        <Ticker sim={sim} />
      </div>

      <CommandDeck sim={sim} onTool={setTool} />

      <div className="observe-bar" data-keepmode>
        <Playback sim={sim} />
        <Ticker sim={sim} />
      </div>

      {tool && (
        <ToolDialog tool={tool} run={run} step={step} onClose={() => setTool(null)} onPreview={preview}
          initialTarget={tool === 'support' ? selectedPerson : selectedRegion}
          onCommit={(next, label, position) => {
            sim.commit(next, label, position);
            setTool(null);
          }} />
      )}
      {panel === 'settings' && (
        <WorldSettingsDrawer sim={sim} settings={settings} onSettings={setSettings} onDelete={deleteIntervention}
          onSpecimens={() => setPanel('specimens')} onClose={() => setPanel((v) => (v === 'settings' ? null : v))} />
      )}
      {panel === 'specimens' && (
        <SpecimenBoxModal specimens={specimens} onClose={() => setPanel(null)}
          onDelete={(id) => setSpecimens(storeSpecimens(specimens.filter((s) => s.id !== id)) ?? specimens)}
          onRestore={(s) => {
            sim.commit(s.config, `標本「${s.title}」を再開`, -1);
            setPanel(null);
          }} />
      )}
      {sim.ending && cutIn === null && !panel && (
        <EndingModal sim={sim} onSave={save} savedNote={savedNote} onSettings={() => setPanel('settings')}
          onSpecimens={() => setPanel('specimens')} />
      )}
      <span className="sr-only" aria-live="polite">{monthLabel(index === 0 ? -1 : step.monthPos)}</span>
    </div>
  );
}
