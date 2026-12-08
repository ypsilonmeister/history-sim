import { useEffect, useState } from 'react';
import { factionFullLabel, factionLabel, factionStatusLabel, personLabel, regionLabel } from '../engine/integration/text.ts';
import { defaultRegistry } from '../engine/naming/index.ts';
import { deleteSpecimen, isPersistent, listSpecimens, saveSpecimen } from '../state/specimenDb.ts';
import { describeInterventions, makeIncidentSpecimen, type IncidentSpecimen } from '../state/specimens.ts';
import { SPEEDS, useIncidentSimulation, type Speed } from '../state/useIncidentSimulation.ts';
import { IncidentChronicle } from './IncidentChronicle';
import { IncidentEndingModal } from './IncidentEndingModal';
import { IncidentToolDialog } from './IncidentToolDialog';
import { IncidentSpecimenBoxModal } from './SpecimenBoxModal';
import { IncidentMap } from './StrategicMap';
import { WorldCompareModal } from './WorldCompareModal';

type Panel = null | { kind: 'tool' } | { kind: 'specimens' } | { kind: 'compare'; left?: string };

export function IncidentViewer({ onScripted }: { onScripted?: () => void }) {
  const sim = useIncidentSimulation();
  const { run, baseline, settings, state, viewMonth } = sim;
  const registry = defaultRegistry();
  const [panel, setPanel] = useState<Panel>(null);
  const [specimens, setSpecimens] = useState<IncidentSpecimen[]>([]);
  const [savedNote, setSavedNote] = useState('');

  const reload = () => listSpecimens().then(setSpecimens);
  useEffect(() => { void reload(); }, []);
  useEffect(() => setSavedNote(''), [run]);

  const specimenOfCurrent = () => makeIncidentSpecimen(run, settings, registry);
  const save = async () => {
    const stored = await saveSpecimen(specimenOfCurrent());
    await reload();
    setSavedNote(stored ? '保存しました' : '一時保存のみ（閉じると消えます）');
  };
  const choices = (): IncidentSpecimen[] => [
    { ...specimenOfCurrent(), id: 'current', title: '現在の世界線' },
    {
      ...makeIncidentSpecimen(baseline, { ...settings, interventions: [] }, registry),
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

  return (
    <div className="iv-app">
      <header className="iv-head">
        <strong className="iv-date num">{sim.dateLabel}</strong>
        <div className="row" role="group" aria-label="再生">
          <button type="button" onClick={() => sim.goTo(run.first - 1)}>最初へ</button>
          <button type="button" onClick={() => sim.goTo(viewMonth - 1)} disabled={viewMonth < run.first}>前の月</button>
          <button type="button" className="gold" onClick={sim.togglePlay}>{sim.playing ? '一時停止' : '再生'}</button>
          <button type="button" onClick={() => sim.goTo(viewMonth + 1)} disabled={viewMonth >= run.last}>次の月</button>
          <button type="button" onClick={() => sim.goTo(run.last)}>最後まで</button>
          <input type="range" aria-label="表示月" min={run.first - 1} max={run.last} value={viewMonth}
            aria-valuetext={sim.dateLabel} onChange={(e) => sim.goTo(Number(e.target.value))} />
          <select aria-label="再生速度" value={sim.speed} onChange={(e) => sim.setSpeed(e.target.value as Speed)}>
            {Object.keys(SPEEDS).map((s) => <option key={s}>{s}</option>)}
          </select>
        </div>
        <form className="row" onSubmit={(e) => {
          e.preventDefault();
          const data = new FormData(e.currentTarget);
          sim.restart({ ...settings, worldSeed: Number(data.get('seed')), amplitude: Number(data.get('amplitude')) },
            '世界の設定を変えて最初から実行しました');
        }} key={`${settings.worldSeed}-${settings.amplitude}`}>
          <label>seed <input name="seed" type="number" min={0} step={1} required defaultValue={settings.worldSeed} /></label>
          <label>振幅 <input name="amplitude" type="number" min={0} max={500} step={1} required defaultValue={settings.amplitude} /></label>
          <button type="submit">再実行</button>
        </form>
        <div className="row">
          <button type="button" className="gold" disabled={sim.targetMonth === null}
            onClick={() => setPanel({ kind: 'tool' })}>手入れ</button>
          <button type="button" onClick={() => void save()}>{savedNote || '標本保存'}</button>
          <button type="button" onClick={() => setPanel({ kind: 'specimens' })}>標本箱（{specimens.length}）</button>
          <button type="button" onClick={() => setPanel({ kind: 'compare' })}>比較</button>
          {onScripted && <button type="button" onClick={onScripted}>台本型へ</button>}
        </div>
        {sim.targetMonth === null && (
          <p className="note">最終月のため新規の手入れはできません（前の月へ戻して投入してください）</p>
        )}
      </header>

      <main className="iv-map">
        <IncidentMap state={state} monthEvents={run.chronicle.filter((i) => i.month_index === viewMonth)}
          changedRegions={settings.interventions.length ? sim.changed.regions : []} />
      </main>

      <aside className="iv-side">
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
        <IncidentChronicle run={run} registry={registry} viewMonth={viewMonth} marks={sim.marks} />
      </aside>

      {panel?.kind === 'tool' && sim.targetMonth !== null && (
        <IncidentToolDialog state={state} targetMonth={sim.targetMonth} onClose={() => setPanel(null)}
          onCommit={(iv) => { sim.intervene(iv); setPanel(null); }} />
      )}
      {panel?.kind === 'specimens' && (
        <IncidentSpecimenBoxModal specimens={specimens} registryVersion={registry.registry_version}
          persistent={isPersistent()} onClose={() => setPanel((p) => (p?.kind === 'specimens' ? null : p))}
          onDelete={(id) => void deleteSpecimen(id).then(reload)}
          onCompare={(s) => setPanel({ kind: 'compare', left: s.id })}
          onRestore={(s) => {
            const { worldSeed, amplitude, interventions } = s.replay;
            sim.restart({ worldSeed, amplitude, interventions }, `標本「${s.title}」の条件で再実行しました`);
            setPanel(null);
          }} />
      )}
      {panel?.kind === 'compare' && (
        <WorldCompareModal choices={choices()} initialLeft={panel.left} registryVersion={registry.registry_version}
          onClose={() => setPanel(null)} />
      )}
      {sim.ending && !panel && (
        <IncidentEndingModal run={run} baseline={baseline} registry={registry}
          interventions={settings.interventions.length} savedNote={savedNote} onSave={() => void save()}
          onCompare={() => { sim.closeEnding(); setPanel({ kind: 'compare' }); }}
          onReplay={() => { sim.closeEnding(); sim.togglePlay(); }}
          onClose={sim.closeEnding} />
      )}
    </div>
  );
}
