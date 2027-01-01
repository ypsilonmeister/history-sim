import { historyDeviations, interventionEffect } from '../engine/integration/digest.ts';
import type { Intervention } from '../engine/incident/index.ts';
import type { IntegrationResult } from '../engine/integration/runner.ts';
import { localizeDeviation, type WorldDef } from '../data/worldDef.ts';
import { Modal } from './Modal';
import OutcomeSummary from './OutcomeSummary';

export function IncidentEndingModal({ run, baseline, def, interventions, savedNote, onSave, onCompare, onReplay, onClose }: {
  run: IntegrationResult; baseline: IntegrationResult; def: WorldDef; interventions: readonly Intervention[];
  savedNote: string; onSave: () => void; onCompare: () => void; onReplay: () => void; onClose: () => void;
}) {
  const deviations = historyDeviations(run, def.reference, def.registry, def.traceTargets).slice(0, 5)
    .map((d) => localizeDeviation(d, def.factLabels));
  const effect = interventions.length ? interventionEffect(baseline, run, def.registry) : null;
  const names = effect?.naming ?? [];
  return (
    <Modal title="この世界の結末" onClose={onClose} className="iv-ending">
      <section aria-label="史実からのずれ">
        <h2>史実から最もずれた点</h2>
        {deviations.length ? (
          <>
            <p className="iv-headline"><b>{deviations[0].title}</b>｜{deviations[0].detail}</p>
            <ol>{deviations.slice(1).map((d) => <li key={d.rank.join()}>{d.title}<span className="note">（{d.detail}）</span></li>)}</ol>
          </>
        ) : <p>調べた史実の範囲では、ずれは見つかりません</p>}
        <p className="note">資源・能力値は人工の仮値で、原史料の直接照合は未実施です</p>
      </section>
      <section aria-label="手入れによる変化">
        <h2>手入れによる変化</h2>
        {!effect ? <p>手入れなし（無介入の基準世界線）</p> : (
          <>
            {names.length > 0 && <ul>{names.map((l) => <li key={l}>{l}</li>)}</ul>}
            <OutcomeSummary base={{ ...baseline.state, current_month: run.last }} now={{ ...run.state, current_month: run.last }}
              interventions={interventions} diff={effect.incidents} baseNames={baseline.state} nowNames={run.state} />
          </>
        )}
      </section>
      <div className="row modal-actions">
        <button type="button" className="gold" onClick={onSave}>{savedNote || '標本を保存'}</button>
        <button type="button" onClick={onCompare}>世界線を比較</button>
        <button type="button" onClick={onReplay}>最初から再生</button>
      </div>
    </Modal>
  );
}
