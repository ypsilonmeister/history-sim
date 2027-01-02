import { useMemo, useState, type ReactNode } from 'react';
import { personFactionLabel } from '../../adapter/incidentView.ts';
import type { PatternRegistry } from '../../engine/naming/index.ts';
import type { IncidentSimulation } from '../../state/useIncidentSimulation.ts';
import { Crest } from '../Crest';
import { IncidentChronicle } from '../IncidentChronicle';
import type { Selection } from '../StrategicMap';
import { useReveal } from './useReveal.ts';

/** 年代記のほかのタブの中身と、年代記に足す方面軍の変化は、地図を出した後に届く（dialogs.ts）。 */
type Details = Pick<typeof import('../dialogs'),
  'IncidentPersonInspector' | 'IncidentStatus' | 'IncidentFactions' | 'IncidentRegions' | 'corpsChronicle'>;

export const INCIDENT_TABS = ['戦況', '人物', '勢力', '地域・城', '年代記'] as const;
export type IncidentTab = (typeof INCIDENT_TABS)[number];

export interface IncidentPanelProps {
  tab: IncidentTab;
  onTab: (t: IncidentTab) => void;
  sim: IncidentSimulation;
  registry: PatternRegistry;
  selection: Selection;
  onSelect: (s: Selection) => void;
  onTool: (initial: { person?: string; region?: string }) => void;
  details?: Details | null;
  dialogsFailed?: boolean;
  onRetryDialogs?: () => void;
}

function Detail({ p, of, children }: { p: IncidentPanelProps; of: string; children: (d: Details) => ReactNode }) {
  if (p.details) return children(p.details);
  return p.dialogsFailed ? (
    <div className="paper" role="alert">
      <p>{of}を読み込めませんでした。繰り返し失敗するときは、ページを再読み込みしてください</p>
      {p.onRetryDialogs && <button type="button" onClick={p.onRetryDialogs}>再試行</button>}
    </div>
  ) : <p className="note" role="status">読み込んでいます…</p>;
}

function People(p: IncidentPanelProps) {
  const { state } = p.sim;
  const picked = p.selection?.kind === 'person' ? p.selection.id : 'oda-nobunaga';
  const selected = state.persons[picked] ? picked : Object.keys(state.persons)[0];
  const roster = useReveal('[aria-pressed="true"]', selected);
  return (
    <div>
      <div ref={roster} className="roster" role="group" aria-label="人物一覧">
        {Object.entries(state.persons).map(([id, person]) => (
          <button key={id} type="button" aria-pressed={id === selected} className={person.alive ? '' : 'dead'}
            onClick={() => p.onSelect({ kind: 'person', id })}>
            <Crest faction={person.faction ?? ''} size={16} label={personFactionLabel(person.faction, state)} /> {person.name ?? id}
          </button>
        ))}
      </div>
      <Detail p={p} of="人物の詳細">
        {(d) => <d.IncidentPersonInspector id={selected} sim={p.sim} onTool={(person) => p.onTool({ person })} />}
      </Detail>
    </div>
  );
}

export function IncidentPanel(p: IncidentPanelProps) {
  // 年代記はタブを離れるとアンマウントされるので、設定はここで持つ
  const [logDetail, setLogDetail] = useState(false);
  const corps = useMemo(() => p.details?.corpsChronicle(p.sim.run), [p.details, p.sim.run]);
  return (
    <section className="panel" aria-label="情報パネル">
      <div className="tabs" role="tablist">
        {INCIDENT_TABS.map((t) => (
          <button key={t} type="button" role="tab" aria-selected={p.tab === t} onClick={() => p.onTab(t)}>{t}</button>
        ))}
      </div>
      {/* key: タブを替えたら、前のタブのスクロール位置を持ち越さない */}
      <div key={p.tab} className={p.tab === '年代記' ? 'panel-body iv-chronicle-tab' : 'panel-body'} role="tabpanel" aria-label={p.tab}>
        {p.tab === '戦況' && <Detail p={p} of={p.tab}>{(d) => <d.IncidentStatus {...p} />}</Detail>}
        {p.tab === '人物' && <People {...p} />}
        {p.tab === '勢力' && <Detail p={p} of={p.tab}>{(d) => <d.IncidentFactions {...p} />}</Detail>}
        {p.tab === '地域・城' && <Detail p={p} of={p.tab}>{(d) => <d.IncidentRegions {...p} />}</Detail>}
        {p.tab === '年代記' && (
          <IncidentChronicle run={p.sim.run} registry={p.registry} viewMonth={p.sim.viewMonth} marks={p.sim.marks}
            corps={corps} detail={logDetail} onDetail={setLogDetail} />
        )}
      </div>
    </section>
  );
}
