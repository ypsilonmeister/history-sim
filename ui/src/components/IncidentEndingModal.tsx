import { historyDeviations, interventionEffect } from '../engine/integration/digest.ts';
import type { IntegrationResult } from '../engine/integration/runner.ts';
import { factionFullLabel, factionLabel, factionStatusLabel, incidentTitle, monthLabel, personLabel, regionLabel } from '../engine/integration/text.ts';
import { localizeDeviation, type WorldDef } from '../data/worldDef.ts';
import { Modal } from './Modal';

export function IncidentEndingModal({ run, baseline, def, interventions, savedNote, onSave, onCompare, onReplay, onClose }: {
  run: IntegrationResult; baseline: IntegrationResult; def: WorldDef; interventions: number;
  savedNote: string; onSave: () => void; onCompare: () => void; onReplay: () => void; onClose: () => void;
}) {
  const deviations = historyDeviations(run, def.reference, def.registry, def.traceTargets).slice(0, 5)
    .map((d) => localizeDeviation(d, def.factLabels));
  const effect = interventions ? interventionEffect(baseline, run, def.registry) : null;
  const lines = effect ? [
    ...effect.naming,
    ...effect.incidents.changed.map((c) => `結果が変化: ${monthLabel(c.after.month_index)} ${incidentTitle(c.after, run.state)}`),
    ...effect.incidents.added.map((i) => `新しく起きた: ${monthLabel(i.month_index)} ${incidentTitle(i, run.state)}`),
    ...effect.incidents.removed.map((i) => `起きなくなった: ${monthLabel(i.month_index)} ${incidentTitle(i, baseline.state)}`),
    ...effect.final.regions.map((r) => `最終支配: ${regionLabel(r)} ${factionLabel(baseline.state.regions[r].controller, baseline.state)} → ${factionLabel(run.state.regions[r].controller, run.state)}`),
    ...effect.final.persons.map((p) => `生死: ${personLabel(run.state, p)} ${run.state.persons[p]?.alive ? '生存' : '死亡'}`),
    ...effect.final.factions.map((f) => `${factionFullLabel(f, run.state)}: ${factionStatusLabel(run.state, f)}`),
  ] : [];
  return (
    <Modal title="この世界の結末" onClose={onClose} className="iv-ending">
      <section aria-label="史実からのずれ">
        <h2>史実から最もずれた点</h2>
        {deviations.length ? (
          <>
            <p className="iv-headline"><b>{deviations[0].title}</b>｜{deviations[0].detail}</p>
            <ol>{deviations.slice(1).map((d) => <li key={d.rank.join()}>{d.title}<span className="note">（{d.detail}）</span></li>)}</ol>
          </>
        ) : <p>参照データの範囲では、ずれは見つかりません</p>}
        <p className="note">資源・能力値は人工の仮値で、原史料の直接照合は未実施です</p>
      </section>
      <section aria-label="手入れによる変化">
        <h2>手入れによる変化</h2>
        {!effect ? <p>手入れなし（無介入の基準世界線）</p>
          : lines.length ? <ul>{lines.map((l, i) => <li key={i}>{l}</li>)}</ul>
            : <p>大事件・命名・最終状態は無介入の世界と同じです</p>}
      </section>
      <div className="row">
        <button type="button" className="gold" onClick={onSave}>{savedNote || '標本を保存'}</button>
        <button type="button" onClick={onCompare}>世界線を比較</button>
        <button type="button" onClick={onReplay}>最初から再生</button>
      </div>
    </Modal>
  );
}
