import { cutInPoint, withoutMonthShifts } from '../adapter/incidentView';
import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { factionFullLabel, factionLabel, factionStatusLabel, personLabel, regionLabel } from '../engine/integration/text.ts';
import type { GeoSet } from '../data/geography.ts';
import type { WorldDef, WorldSource } from '../data/worldDef.ts';
import { loadChubuGeo, loadNationalGeo } from '../data/worldSource.ts';
import { useWorldLookup } from '../state/useWorldLookup.ts';
import { describeInterventions } from '../state/specimenBase.ts';
import type { IncidentSpecimen } from '../state/specimens.ts';
import { runIn, useIncidentSimulation, type SimulationStart } from '../state/useIncidentSimulation.ts';
import { useMedia } from '../state/useMedia';
import { IncidentDeck } from './incident/Deck';
import { IncidentHud } from './incident/Hud';
import { IncidentPanel, type IncidentTab } from './incident/Panel';
import { DialogStandIn } from './DialogStandIn';
import { MapOverlayControls } from './MapOverlayControls';
import { Modal } from './Modal';
import { ALL_LAYERS, fullView, IncidentMap, type GhostLevel, type Selection, type View } from './StrategicMap';

type Panel =
  | null
  | { kind: 'tool'; initial?: { person?: string; region?: string } }
  | { kind: 'whatIf' }
  | { kind: 'settings' }
  | { kind: 'specimens' }
  | { kind: 'compare'; left?: string };

type Start = SimulationStart;
/** 世界を切り替える条件では計算できなかった。読み込みの失敗と分けて知らせる。 */
class RunFailure extends Error {}
const ShareLinkControl = lazy(() => import('./ShareLinkControl'));
type LoadChubu = typeof loadChubuGeo;
type LoadNational = typeof loadNationalGeo;
const importDialogs = () => import('./dialogs.ts');
export type LoadDialogs = typeof importDialogs;

/** 同期のシミュレーションが始まる前に、描画の機会を1回挟む。 */
function Computing({ onReady }: { onReady: () => void }) {
  useEffect(() => {
    let timer = 0;
    const frame = requestAnimationFrame(() => { timer = window.setTimeout(onReady); });
    return () => { cancelAnimationFrame(frame); clearTimeout(timer); };
  }, []);
  return <p className="boot" role="status">世界を計算しています…</p>;
}

/**
 * 世界の切り替えは、中身を作り直して行う（selection・focus・view・panel・手入れなどを
 * 持ち越さない）。別の世界の標本を復元するときは、その条件を持って作り直す。
 * 読み込みが終わるまでは元の世界を載せたままにし、失敗しても手入れと表示月を失わない。
 */
export function IncidentViewer({ worlds, loadChubu = loadChubuGeo, loadNational = loadNationalGeo,
  loadDialogs = importDialogs, shared }: {
  shared?: { def: WorldDef; start: Start };
  worlds: WorldSource; loadChubu?: LoadChubu; loadNational?: LoadNational; loadDialogs?: LoadDialogs;
}) {
  const [initialId] = useState(() => worlds.initialId());
  const [current, setCurrent] = useState<{ def: WorldDef; seq: number; start?: Start; computing?: boolean } | null>(() => {
    if (shared) return { ...shared, seq: 0, computing: true };
    const def = worlds.get(initialId);
    return def ? { def, seq: 0 } : null;
  });
  const [failure, setFailure] = useState<string | null>(null);
  /** 連続で切り替えたときは、最後の要求だけを採用する */
  const latest = useRef(0);

  useEffect(() => {
    if (current) return;
    worlds.load(initialId).then(
      (def) => setCurrent({ def, seq: 0, computing: true }),
      (error: unknown) => setFailure(error instanceof Error ? error.message : String(error)),
    );
  }, []);

  if (!current) {
    return failure === null ? <p className="boot" role="status">読み込んでいます…</p> : (
      <div className="boot" role="alert">
        <p>世界のデータを読み込めませんでした（{failure}）</p>
        <button type="button" onClick={() => location.reload()}>再読み込み</button>
      </div>
    );
  }
  if (current.computing) {
    return <Computing key={current.seq} onReady={() => setCurrent((c) => c && { ...c, computing: false })} />;
  }
  /** 読み込みか計算に失敗したら reject し、今の世界を残す。後から別の要求が出ていれば何もしない。 */
  const switchWorld = async (id: string, start: Start) => {
    const request = ++latest.current;
    try {
      const def = await worlds.load(id);
      // 同期の計算が始まる前に、描画の機会を1回挟む
      await new Promise<void>((resolve) => { requestAnimationFrame(() => { setTimeout(resolve); }); });
      if (request !== latest.current) return;
      let result;
      try {
        result = runIn(def, start.settings);
      } catch (error) {
        throw new RunFailure(error instanceof Error ? error.message : String(error));
      }
      setCurrent((c) => ({ def, seq: c!.seq + 1, start: { ...start, result } }));
    } catch (error) {
      if (request === latest.current) throw error;
    }
  };
  return (
    <IncidentWorldView worlds={worlds} loadChubu={loadChubu} loadNational={loadNational} loadDialogs={loadDialogs} key={`${current.def.id}-${current.seq}`} def={current.def}
      start={current.start} onWorld={switchWorld} onStay={() => { latest.current += 1; }} />
  );
}

function IncidentWorldView({ worlds, loadChubu, loadNational, loadDialogs, def, start, onWorld, onStay }: {
  worlds: WorldSource; loadChubu: LoadChubu; loadNational: LoadNational; loadDialogs: LoadDialogs; def: WorldDef; start?: Start;
  onWorld: (id: string, start: Start) => Promise<void>;
  /** 今の世界を選び直したので、読み込み中の切り替えを捨てる */
  onStay: () => void;
}) {
  const [panel, setPanel] = useState<Panel>(null);
  const [dialogs, setDialogs] = useState<Awaited<ReturnType<LoadDialogs>> | null>(null);
  const [dialogsFailed, setDialogsFailed] = useState(false);
  const sim = useIncidentSimulation(
    def, start, panel?.kind === 'whatIf' || panel?.kind === 'compare', dialogs?.successionCutInsFor,
  );
  const { run, baseline, settings, state, viewMonth } = sim;
  const registry = def.registry;
  const [specimens, setSpecimens] = useState<IncidentSpecimen[]>([]);
  const [savedNote, setSavedNote] = useState('');
  const [mode, setMode] = useState<'strategy' | 'observe'>('strategy');
  const [tab, setTab] = useState<IncidentTab>('年代記');
  const [selection, setSelection] = useState<Selection>(null);
  const [focus, setFocus] = useState(def.defaultFocus);
  const [sheet, setSheet] = useState(false);
  const [mapSheet, setMapSheet] = useState<'national' | 'chubu'>('national');
  const hasMapSheets = def.geo.overview === true;
  const [chubuGeo, setChubuGeo] = useState<GeoSet | null>(null);
  const [chubuBusy, setChubuBusy] = useState(false);
  const sheetRequest = useRef(0);
  /** 全国シートは、国の面と境界線が届くまで陸と拠点だけで表示する */
  const [nationalGeo, setNationalGeo] = useState<GeoSet | null>(null);
  useEffect(() => {
    if (!hasMapSheets) return;
    loadNational().then(setNationalGeo, () => sim.notify(
      '国の境界を読み込めませんでした。ページを再読み込みしてください', true));
  }, []);
  const requestDialogs = () => {
    setDialogsFailed(false);
    loadDialogs().then(setDialogs, () => setDialogsFailed(true));
  };
  const standIn: [title: string, onClose: () => void] | null = dialogs ? null
    : panel?.kind === 'tool' && sim.targetMonth !== null ? ['手入れ', () => setPanel(null)]
      : panel?.kind === 'whatIf' ? ['もしも', () => setPanel(null)]
      : panel?.kind === 'settings' ? ['設定', () => setPanel(null)]
      : panel?.kind === 'specimens' ? ['標本箱', () => setPanel(null)]
        : panel?.kind === 'compare' ? ['世界線の比較', () => setPanel(null)]
          : sim.ending && !panel ? ['この世界の結末', sim.closeEnding] : null;
  // 地図を出した後に先読みする。失敗していたら、画面を開いたときに読み直す
  const waiting = standIn !== null || tab !== '年代記' || sim.cutIn !== null;
  useEffect(() => { if (!dialogs) requestDialogs(); }, [waiting]);
  const baseGeo = hasMapSheets && mapSheet === 'chubu' && chubuGeo ? chubuGeo : nationalGeo ?? def.geo;
  const geo = def.decorateGeo?.(baseGeo) ?? baseGeo;
  const eventPoint = sim.cutIn && sim.cutIn.type !== 'succession' && sim.cutIn.type !== 'pending_succession'
    ? cutInPoint(sim.cutIn, geo) : null;
  const defaultView = fullView(geo);
  const [views, setViews] = useState<Partial<Record<typeof mapSheet, View>>>({});
  const view = views[mapSheet] ?? defaultView;
  const setView = (next: View) => setViews((previous) => ({ ...previous, [mapSheet]: next }));
  const [layers, setLayers] = useState(ALL_LAYERS);
  const [ghostLevel, setGhostLevel] = useState<GhostLevel>('標準');
  const [diffOnly, setDiffOnly] = useState(false);
  const systemReduced = useMedia('(prefers-reduced-motion: reduce)');
  // スマホ縦と横（layout.css の切り替え幅と同じ）
  const compact = useMedia('(max-width: 768px), (max-height: 500px) and (orientation: landscape)');
  const [lessMotion, setLessMotion] = useState(false);
  const reducedMotion = lessMotion || systemReduced;

  const { lookup, loading } = useWorldLookup(worlds, def, specimens,
    panel?.kind === 'specimens' || panel?.kind === 'compare');

  const selectSheet = (next: typeof mapSheet) => {
    const request = ++sheetRequest.current;
    setChubuBusy(false);
    if (next === 'national' || chubuGeo) { setMapSheet(next); return; }
    setChubuBusy(true);
    loadChubu().then((loaded) => {
      if (request !== sheetRequest.current) return;
      setChubuGeo(loaded);
      setChubuBusy(false);
      setMapSheet(next);
    }, () => {
      if (request !== sheetRequest.current) return;
      setChubuBusy(false);
      sim.notify('中部の地図を読み込めませんでした。繰り返し失敗するときは、ページを再読み込みしてください', true);
    });
  };

  const switchWorld = (id: string, next: Start) => {
    const name = worlds.label(id) ?? id;
    sim.notify(`${name}を読み込んでいます…`);
    onWorld(id, next).catch((error: unknown) => sim.notify(error instanceof RunFailure
      ? `${name}ではこの条件を計算できないため、今の世界のままです: ${error.message}`
      : `${name}を読み込めませんでした。今の世界のままです。繰り返し失敗するときは、ページを再読み込みしてください`, true));
  };

  const reload = (d = dialogs) => (d ? d.listSpecimens().then(setSpecimens) : Promise.resolve());
  useEffect(() => { if (dialogs) void reload(dialogs); }, [dialogs]);
  useEffect(() => setSavedNote(''), [run]);

  type MakeSpecimen = Awaited<ReturnType<LoadDialogs>>['makeIncidentSpecimen'];
  const specimenOfCurrent = (make: MakeSpecimen) => make(run, settings, registry, new Date(), undefined, def.id);
  const save = async () => {
    const loaded = dialogs ?? await loadDialogs().catch(() => null);
    if (!loaded) {
      setSavedNote('保存できません（必要な部品を読み込めませんでした。もう一度押してください）');
      return;
    }
    const stored = await loaded.saveSpecimen(specimenOfCurrent(loaded.makeIncidentSpecimen));
    await reload(loaded);
    setSavedNote(stored ? '保存しました' : '一時保存のみ（閉じると消えます）');
  };
  const choices = (make: MakeSpecimen): IncidentSpecimen[] => [
    { ...specimenOfCurrent(make), id: 'current', title: '現在の世界線' },
    {
      ...make(baseline, { ...settings, interventions: [] }, registry, new Date(), undefined, def.id),
      id: 'baseline', title: '無介入の基準世界線',
    },
    ...specimens,
  ];

  const logs = describeInterventions(run.chronicle, run.state, settings.interventions);
  const differing = withoutMonthShifts(sim.changed, sim.baselineState, state);
  const changes = settings.interventions.length ? [
    ...differing.regions.map((r) => `${regionLabel(r)}の支配: ${factionLabel(state.regions[r].controller, state)}`),
    ...differing.factions.map((f) => `${factionFullLabel(f, state)}: ${factionStatusLabel(state, f)}`),
    ...differing.persons.map((p) => `${personLabel(state, p)}: ${state.persons[p]?.alive ? '生存' : '死亡'}`),
  ] : [];

  // スマホの全国図の「近接」で寄る先: 選んだ地域か、選んだ人物・勢力の本拠。何も選んでいなければ見出しの勢力の本拠
  const home = selection?.kind === 'region' ? geo.sites[selection.id]?.display
    : geo.anchors[selection?.kind === 'person' ? state.persons[selection.id].faction! : selection?.id ?? focus]?.at;
  const observing = mode === 'observe';
  const open = (next: Selection) => {
    setSelection(next);
    if (!next) return;
    setTab(next.kind === 'person' ? '人物' : next.kind === 'region' ? '地域・城' : '勢力');
    setMode('strategy');
  };
  const monthEvents = (chronicle: typeof run.chronicle) => chronicle.filter((i) => i.month_index === viewMonth);
  const legend = Object.keys(state.factions).map((id) => ({ id, name: factionLabel(id, state) }));
  const tool = (initial?: { person?: string; region?: string }) => setPanel({ kind: 'tool', initial });

  return (
    <div className={`app iv-shell mode-${mode}${sheet ? ' sheet-open' : ''}`} data-motion={reducedMotion ? 'reduced' : 'full'}>
      <IncidentHud sim={sim} focus={state.factions[focus] ? focus : def.defaultFocus} onFocus={setFocus}
        observing={observing} onObserve={() => setMode(observing ? 'strategy' : 'observe')}
        specimenCount={specimens.length} savedNote={savedNote} onSave={() => void save()}
        onSpecimens={() => setPanel({ kind: 'specimens' })} onCompare={() => setPanel({ kind: 'compare' })}
        onSettings={() => setPanel({ kind: 'settings' })} />

      <main className="stage-area iv-map" data-overview={geo.overview || undefined}>
        <IncidentMap focus={eventPoint} key={mapSheet} state={state} geo={geo} monthEvents={monthEvents(run.chronicle)}
          changedRegions={settings.interventions.length ? sim.changed.regions : []}
          ghost={sim.baselineState} ghostEvents={monthEvents(baseline.chronicle)} ghostLevel={ghostLevel}
          diffOnly={diffOnly} layers={layers} view={view} onView={setView} selection={selection} onSelect={open} compact={compact}
          onRelation={(between) => open({ kind: 'faction', id: between[0] })} />
        <MapOverlayControls mapSheet={hasMapSheets ? mapSheet : undefined} onMapSheet={selectSheet} chubuBusy={chubuBusy} near={compact && geo.overview && home} view={view} defaultView={defaultView} onView={setView} layers={layers} onLayers={setLayers} diffOnly={diffOnly}
          onDiffOnly={setDiffOnly} ghost={ghostLevel} onGhost={setGhostLevel} ghostName="無介入"
          note={geo.note} attribution={geo.attribution} corpsLegend={layers.territory && Object.values(state.theater_corps ?? {}).length > 0} institutionReferenceLegend={!!geo.institutionRefs?.length && layers.castles} layerKeys={['territory', 'ghost', 'roads', 'castles', 'persons']} legendFactions={legend} />
        {sim.cutIn && (dialogs && sim.cutIn.type !== 'pending_succession' ? (
          <dialogs.IncidentCutIn focused={!!eventPoint} key={sim.cutIn.key} card={sim.cutIn}
            state={sim.cutIn.type === 'succession' ? run.timeline.getStateAtMonth(sim.cutIn.month) : run.state} onDone={sim.dismissCutIn} />
        ) : dialogsFailed ? (
          <div className="cutin iv-cutin rank-B" role="alert">
            <div className="cutin-panel">
              <p>カットインを読み込めませんでした</p>
              <div className="row">
                <button type="button" onClick={requestDialogs}>再試行</button>
                <button type="button" onClick={sim.dismissCutIn}>飛ばす</button>
              </div>
            </div>
          </div>
        ) : null)}
      </main>

      <aside className="side">
        <button type="button" className="sheet-handle" onClick={() => setSheet(!sheet)} aria-expanded={sheet}>
          {sheet ? '▼ 縮める' : '▲ 広げる'}
        </button>
        <div className="iv-status">
          <div role="status" aria-live="polite">
            {sim.notice && (
              <p className={sim.notice.error ? 'notice iv-notice warning' : 'notice iv-notice'}>
                <span>{sim.notice.text}</span>
                <button type="button" aria-label="お知らせを消す" onClick={sim.dismissNotice}>×</button>
              </p>
            )}
          </div>
          {logs.length > 0 && (
            <details className="iv-interventions" open>
              <summary>手入れ {logs.length} 件</summary>
              <ul>
                {logs.map((l, i) => (
                  <li key={i}>{l.label} <button type="button" onClick={() => sim.removeIntervention(i)}>削除</button></li>
                ))}
              </ul>
              <button type="button" onClick={() => sim.removeIntervention(null)}>すべて消す</button>
              {changes.length > 0 && <p className="note">この月の無介入との違い: {changes.join('／')}</p>}
            </details>
          )}
        </div>
        {def.ResearchPanel && <def.ResearchPanel state={state} />}
        <IncidentPanel tab={tab} onTab={setTab} sim={sim} registry={registry} selection={selection} onSelect={open}
          onTool={tool} details={dialogs} dialogsFailed={dialogsFailed}
          onRetryDialogs={requestDialogs} />
      </aside>

      <IncidentDeck sim={sim} onTool={() => tool()} onWhatIf={() => setPanel({ kind: 'whatIf' })} />

      {standIn && <DialogStandIn title={standIn[0]} onClose={standIn[1]} failed={dialogsFailed} onRetry={requestDialogs} />}
      {dialogs && panel?.kind === 'tool' && sim.targetMonth !== null && (
        <dialogs.IncidentToolDialog state={state} targetMonth={sim.targetMonth} initial={panel.initial} onClose={() => setPanel(null)}
          onCommit={(iv) => { sim.intervene(iv); setPanel(null); }} />
      )}
      {dialogs && panel?.kind === 'whatIf' && (
        <dialogs.WhatIfDialog world={def.world} worldLabel={def.label} first={run.first} count={settings.interventions.length}
          error={sim.notice?.error ? sim.notice.text : undefined} onApply={p => {
            if (!sim.restart({ ...settings, interventions: p.interventions }, `「${p.title}」の手入れを開始月に入れました`, run.first)) return false;
            onStay();
            setPanel(null);
            return true;
          }} onClose={() => setPanel(null)} />
      )}
      {dialogs && panel?.kind === 'settings' && (
        <Modal title="設定" onClose={() => setPanel((p) => (p?.kind === 'settings' ? null : p))}>
          <Suspense fallback={<p>共有リンクを準備しています…</p>}>
            <ShareLinkControl def={def} settings={settings} run={run} />
          </Suspense>
          <p>
            <label>
              <input type="checkbox" checked={reducedMotion} disabled={systemReduced}
                onChange={(e) => setLessMotion(e.target.checked)} /> モーション軽減
            </label>
          </p>
          <p>
            <label>
              <input type="checkbox" checked={sim.cutInsMuted}
                onChange={(e) => sim.setCutInsMuted(e.target.checked)} /> カットインなし（超速いでは自動で出ません）
            </label>
          </p>
          <dialogs.SettingsForm settings={settings} worldId={def.id} worlds={worlds} onApply={(world, next, suffix) => {
            if (world !== def.id && worlds.ids().includes(world)) {
              // 手入れは世界の人物・地域に結びつくので、別の世界へは持ち込まない
              switchWorld(world, { settings: { ...next, interventions: [] }, notice: `${worlds.label(world)}に切り替えました${suffix}` });
              setPanel(null);
              return;
            }
            onStay();
            sim.restart(next, `世界の設定を変えて最初から実行しました${suffix}`);
            setPanel(null);
          }} />
        </Modal>
      )}
      {dialogs && panel?.kind === 'specimens' && (
        <dialogs.IncidentSpecimenBoxModal specimens={specimens}
          persistent={dialogs.isPersistent()} lookup={lookup} loading={loading} onClose={() => setPanel((p) => (p?.kind === 'specimens' ? null : p))}
          onDelete={(id) => void dialogs.deleteSpecimen(id).then(() => reload(dialogs))}
          onCompare={(s) => setPanel({ kind: 'compare', left: s.id })}
          onRestore={(s) => {
            const { worldSeed, amplitude, interventions, worldId, configOverrides } = s.replay;
            const settings = { worldSeed, amplitude, interventions, configOverrides };
            const notice = `標本「${s.title}」の条件で再実行しました`;
            setPanel(null);
            if (worldId === def.id) {
              onStay();
              sim.restart(settings, notice);
            } else if (worlds.ids().includes(worldId)) {
              switchWorld(worldId, { settings, notice });
            } else {
              sim.notify(`標本「${s.title}」の世界「${worldId}」を開けないため、何も変えませんでした`, true);
            }
          }} />
      )}
      {dialogs && panel?.kind === 'compare' && (
        <dialogs.WorldCompareModal choices={choices(dialogs.makeIncidentSpecimen)} initialLeft={panel.left} lookup={lookup} label={worlds.label} loading={loading}
          onClose={() => setPanel(null)} />
      )}
      {dialogs && sim.ending && !panel && (
        <dialogs.IncidentEndingModal run={run} baseline={baseline} def={def}
          interventions={settings.interventions} savedNote={savedNote} onSave={() => void save()}
          onCompare={() => { sim.closeEnding(); setPanel({ kind: 'compare' }); }}
          onReplay={() => { sim.closeEnding(); sim.togglePlay(); }}
          onClose={sim.closeEnding} />
      )}
    </div>
  );
}
