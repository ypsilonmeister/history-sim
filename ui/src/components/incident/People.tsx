import { personFactionLabel } from '../../adapter/incidentView.ts';
import { Crest } from '../Crest';
import { useReveal } from './useReveal.ts';
import type { IncidentPanelProps } from './Panel.tsx';
export default function People(p: IncidentPanelProps) {
  const { state } = p.sim;
  const Inspector=p.details!.IncidentPersonInspector;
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
      <Inspector id={selected} sim={p.sim} onTool={(person) => p.onTool({ person })} />
    </div>
  );
}
