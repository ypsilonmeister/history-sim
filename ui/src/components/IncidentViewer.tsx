import { cutInPoint } from '../adapter/incidentView';
import { CHUBU_GEO } from '../data/geography.national';
import { useEffect, useState } from 'react';
import { factionFullLabel, factionLabel, factionStatusLabel, personLabel, regionLabel } from '../engine/integration/text.ts';
import type { WorldDef, WorldSource } from '../data/worlds.ts';
import { deleteSpecimen, isPersistent, listSpecimens, saveSpecimen } from '../state/specimenDb.ts';
import { describeInterventions, makeIncidentSpecimen, type IncidentSettings, type IncidentSpecimen } from '../state/specimens.ts';
import { activeMechanismLabels, MECHANISM_GROUPS, MECHANISM_SWITCHES, mechanismField, overridesFromForm } from '../state/mechanismSwitches.ts';
import { useIncidentSimulation } from '../state/useIncidentSimulation.ts';
import { useMedia } from '../state/useMedia';
import { IncidentCutIn } from './incident/CutIn';
import { IncidentDeck } from './incident/Deck';
import { IncidentHud } from './incident/Hud';
import { IncidentPanel, type IncidentTab } from './incident/Panel';
import { IncidentEndingModal } from './IncidentEndingModal';
import { IncidentToolDialog } from './IncidentToolDialog';
import { IncidentSpecimenBoxModal } from './SpecimenBoxModal';
import { MapOverlayControls } from './MapOverlayControls';
import { Modal } from './Modal';
import { ALL_LAYERS, fullView, IncidentMap, type GhostLevel, type Selection, type View } from './StrategicMap';
import { WorldCompareModal } from './WorldCompareModal';

type Panel =
  | null
  | { kind: 'tool'; initial?: { person?: string; region?: string } }
  | { kind: 'settings' }
  | { kind: 'specimens' }
  | { kind: 'compare'; left?: string };

/**
 * 世界の切り替えは、中身を作り直して行う（selection・focus・view・panel・手入れなどを
 * 持ち越さない）。別の世界の標本を復元するときは、その条件を持って作り直す。
 */
export function IncidentViewer({ worlds }: { worlds: WorldSource }) {
  const [current, setCurrent] = useState<{
    id: string; seq: number; start?: { settings: IncidentSettings; notice: string };
  }>(() => ({ id: worlds.initialId(), seq: 0 }));
  const def = worlds.get(current.id)!;
  return (
    <IncidentWorldView worlds={worlds} key={`${current.id}-${current.seq}`} def={def} start={current.start}
      onWorld={(id, start) => setCurrent((c) => ({ id, seq: c.seq + 1, start }))} />
  );
}

function IncidentWorldView({ worlds, def, start, onWorld }: {
  worlds: WorldSource; def: WorldDef; start?: { settings: IncidentSettings; notice: string };
  onWorld: (id: string, start?: { settings: IncidentSettings; notice: string }) => void;
}) {
  const sim = useIncidentSimulation(def, start);
  const { run, baseline, settings, state, viewMonth } = sim;
  const registry = def.registry;
  const [panel, setPanel] = useState<Panel>(null);
  const [specimens, setSpecimens] = useState<IncidentSpecimen[]>([]);
  const [savedNote, setSavedNote] = useState('');
  const [mode, setMode] = useState<'strategy' | 'observe'>('strategy');
  const [tab, setTab] = useState<IncidentTab>('年代記');
  const [selection, setSelection] = useState<Selection>(null);
  const [focus, setFocus] = useState(def.defaultFocus);
  const [sheet, setSheet] = useState(false);
  const [mapSheet, setMapSheet] = useState<'national' | 'chubu'>('national');
  const hasMapSheets = def.geo.overview === true;
  const geo = hasMapSheets && mapSheet === 'chubu' ? CHUBU_GEO : def.geo;
  const eventPoint = sim.cutIn && sim.cutIn.type !== 'succession' ? cutInPoint(sim.cutIn, geo) : null;
  const defaultView = fullView(geo);
  const [views, setViews] = useState<Partial<Record<typeof mapSheet, View>>>({});
  const view = views[mapSheet] ?? defaultView;
  const setView = (next: View) => setViews((previous) => ({ ...previous, [mapSheet]: next }));
  const [layers, setLayers] = useState(ALL_LAYERS);
  const [ghostLevel, setGhostLevel] = useState<GhostLevel>('標準');
  const [diffOnly, setDiffOnly] = useState(false);
  const systemReduced = useMedia('(prefers-reduced-motion: reduce)');
  const [lessMotion, setLessMotion] = useState(false);
  const reducedMotion = lessMotion || systemReduced;

  const reload = () => listSpecimens().then(setSpecimens);
  useEffect(() => { void reload(); }, []);
  useEffect(() => setSavedNote(''), [run]);

  const specimenOfCurrent = () => makeIncidentSpecimen(run, settings, registry, new Date(), undefined, def.id);
  const save = async () => {
    const stored = await saveSpecimen(specimenOfCurrent());
    await reload();
    setSavedNote(stored ? '保存しました' : '一時保存のみ（閉じると消えます）');
  };
  const choices = (): IncidentSpecimen[] => [
    { ...specimenOfCurrent(), id: 'current', title: '現在の世界線' },
    {
      ...makeIncidentSpecimen(baseline, { ...settings, interventions: [] }, registry, new Date(), undefined, def.id),
      id: 'baseline', title: '無介入の基準世界線',
    },
    ...specimens,
  ];

  const logs = describeInterventions(run.chronicle, run.state, settings.interventions);
  const changes = settings.interventions.length ? [
    ...sim.changed.regions.map((r) => `${regionLabel(r)}の支配: ${factionLabel(state.regions[r].controller, state)}`),
    ...sim.changed.factions.map((f) => `${factionFullLabel(f, state)}: ${factionStatusLabel(state, f)}`),
    ...sim.changed.persons.map((p) => `${personLabel(state, p)}: ${state.persons[p]?.alive ? '生存' : '死亡'}`),
  ] : [];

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
          diffOnly={diffOnly} layers={layers} view={view} onView={setView} selection={selection} onSelect={open}
          onRelation={(between) => open({ kind: 'faction', id: between[0] })} />
        <MapOverlayControls mapSheet={hasMapSheets ? mapSheet : undefined} onMapSheet={setMapSheet} view={view} defaultView={defaultView} onView={setView} layers={layers} onLayers={setLayers} diffOnly={diffOnly}
          onDiffOnly={setDiffOnly} ghost={ghostLevel} onGhost={setGhostLevel} ghostName="無介入"
          note={geo.note} attribution={geo.attribution} layerKeys={['territory', 'ghost', 'roads', 'castles', 'persons']} legendFactions={legend} />
        {sim.cutIn && <IncidentCutIn focused={!!eventPoint} key={sim.cutIn.key} card={sim.cutIn}
          state={sim.cutIn.type === 'succession' ? run.timeline.getStateAtMonth(sim.cutIn.month) : run.state} onDone={sim.dismissCutIn} />}
      </main>

      <aside className="side">
        <button type="button" className="sheet-handle" onClick={() => setSheet(!sheet)} aria-expanded={sheet}>
          {sheet ? '▼ 縮める' : '▲ 広げる'}
        </button>
        <div className="iv-status">
          <div role="status" aria-live="polite">
            {sim.notice && <p className={sim.notice.error ? 'notice warning' : 'notice'}>{sim.notice.text}</p>}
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
        <IncidentPanel tab={tab} onTab={setTab} sim={sim} registry={registry} selection={selection} onSelect={open}
          onTool={tool} />
      </aside>

      <IncidentDeck sim={sim} onTool={() => tool()} />

      {panel?.kind === 'tool' && sim.targetMonth !== null && (
        <IncidentToolDialog state={state} targetMonth={sim.targetMonth} initial={panel.initial} onClose={() => setPanel(null)}
          onCommit={(iv) => { sim.intervene(iv); setPanel(null); }} />
      )}
      {panel?.kind === 'settings' && (
        <Modal title="設定" onClose={() => setPanel((p) => (p?.kind === 'settings' ? null : p))}>
          <form className="form" onSubmit={(e) => {
            e.preventDefault();
            const data = new FormData(e.currentTarget);
            const next = { ...settings, worldSeed: Number(data.get('seed')), amplitude: Number(data.get('amplitude')),
              configOverrides: overridesFromForm(data) };
            const active = activeMechanismLabels(next);
            const suffix = active.length ? `（実験機構: ${active.join('、')}）` : '';
            const world = String(data.get('world'));
            if (world !== def.id && worlds.get(world)) {
              // 手入れは世界の人物・地域に結びつくので、別の世界へは持ち込まない
              onWorld(world, { settings: { ...next, interventions: [] }, notice: `${worlds.get(world)!.label}に切り替えました${suffix}` });
              return;
            }
            sim.restart(next, `世界の設定を変えて最初から実行しました${suffix}`);
            setPanel(null);
          }}>
            <label>seed <input name="seed" type="number" min={0} step={1} required defaultValue={settings.worldSeed} /></label>
            <label>世界
              <select name="world" defaultValue={def.id}>
                {worlds.ids().map((id) => <option key={id} value={id}>{worlds.get(id)!.label}</option>)}
              </select>
            </label>
            <label>振幅 <input name="amplitude" type="number" min={0} max={500} step={1} required defaultValue={settings.amplitude} /></label>
            <fieldset className="mech">
              <legend>実験機構（既定OFF）</legend>
              {MECHANISM_GROUPS.map((group) => (
                <div className="mech-group" key={group}>
                  <h4>{group}</h4>
                  {MECHANISM_SWITCHES.filter((sw) => sw.group === group).map((sw) => (
                    <div className="mech-row" key={sw.key}>
                      {sw.kind === 'flag' ? (
                        <label className="mech-main">
                          <input type="checkbox" name={mechanismField(sw.key)} defaultChecked={!!settings.configOverrides?.[sw.key]} />
                          <span>{sw.label}</span>
                        </label>
                      ) : (
                        <label className="mech-main">
                          <span>{sw.label}</span>
                          <input type="number" name={mechanismField(sw.key)} min={0} step={1}
                            defaultValue={settings.configOverrides?.[sw.key] ?? 0} />
                        </label>
                      )}
                      <p className="mech-note">{sw.note}</p>
                    </div>
                  ))}
                </div>
              ))}
            </fieldset>
            <button type="submit">再実行</button>
          </form>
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
        </Modal>
      )}
      {panel?.kind === 'specimens' && (
        <IncidentSpecimenBoxModal specimens={specimens}
          persistent={isPersistent()} onClose={() => setPanel((p) => (p?.kind === 'specimens' ? null : p))}
          onDelete={(id) => void deleteSpecimen(id).then(reload)}
          onCompare={(s) => setPanel({ kind: 'compare', left: s.id })}
          onRestore={(s) => {
            const { worldSeed, amplitude, interventions, worldId, configOverrides } = s.replay;
            const settings = { worldSeed, amplitude, interventions, configOverrides };
            const notice = `標本「${s.title}」の条件で再実行しました`;
            if (worldId === def.id) {
              sim.restart(settings, notice);
              setPanel(null);
            } else if (worlds.get(worldId)) {
              onWorld(worldId, { settings, notice });
            } else {
              setPanel(null);
              sim.notify(`標本「${s.title}」の世界「${worldId}」を開けないため、何も変えませんでした`, true);
            }
          }} />
      )}
      {panel?.kind === 'compare' && (
        <WorldCompareModal choices={choices()} initialLeft={panel.left}
          onClose={() => setPanel(null)} />
      )}
      {sim.ending && !panel && (
        <IncidentEndingModal run={run} baseline={baseline} def={def}
          interventions={settings.interventions.length} savedNote={savedNote} onSave={() => void save()}
          onCompare={() => { sim.closeEnding(); setPanel({ kind: 'compare' }); }}
          onReplay={() => { sim.closeEnding(); sim.togglePlay(); }}
          onClose={sim.closeEnding} />
      )}
    </div>
  );
}
