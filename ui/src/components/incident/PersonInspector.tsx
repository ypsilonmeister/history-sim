import {
  heirSummary, incidentsOfPerson, personFactionLabel, portraitPerson,
} from '../../adapter/incidentView.ts';
import { CORPS_NOTE, corpsArea, corpsDetail } from '../../adapter/corpsView.ts';
import { ROLE_LABELS } from '../../data/metadata';
import { corpsOfCommander, vitalityOf } from '../../engine/incident/index.ts';
import { incidentTitle, monthLabel, regionLabel, STAT_LABELS } from '../../engine/integration/text.ts';
import type { IncidentSimulation } from '../../state/useIncidentSimulation.ts';
import { PortraitFrame } from '../PortraitFrame';

const PHASES: Record<string, string> = { marching: '進軍中', occupying: '占領中', besieging: '攻囲中', retreating: '撤退中' };

export function IncidentPersonInspector({ id, sim, onTool }: {
  id: string; sim: IncidentSimulation; onTool: (person: string) => void;
}) {
  const { state, run, viewMonth } = sim;
  const person = state.persons[id];
  const campaign = person.active_campaign_id ? state.campaigns[person.active_campaign_id] : null;
  const headed = Object.keys(state.factions).find((fid) => state.factions[fid].head === id);
  const succession = headed ? heirSummary(state, headed) : null;
  const corps = corpsOfCommander(state, id);
  const events = incidentsOfPerson(run.chronicle, id, viewMonth);
  return (
    <article className="inspector">
      <header>
        <PortraitFrame person={portraitPerson(id, person)} />
        <div>
          <h3>{person.name ?? id}</h3>
          <p>{personFactionLabel(person.faction, state)}・{ROLE_LABELS[person.role] ?? person.role}・{person.alive ? '生存' : '死亡'}</p>
          {succession && <p className="note">後継: {succession.label}</p>}
          <button type="button" className="gold" disabled={!person.alive || sim.targetMonth === null}
            onClick={() => onTool(id)}>手入れする</button>
        </div>
      </header>
      {corps && (
        <p>方面軍の軍団長: {corpsArea(corps)}（{corpsDetail(state, corps, run.first)}）
          <span className="note">{CORPS_NOTE}</span></p>
      )}
      <ul className="stats">
        {Object.entries(STAT_LABELS).map(([key, label]) => {
          const value = key === 'vitality' ? vitalityOf(person) : person.stats[key];
          if (value == null) return null;
          return (
            <li key={key} data-stat={key}>
              <span>{label}</span>
              <span className={`stat-value ${value >= 80 ? 'high' : value >= 60 ? 'mid' : value < 40 ? 'low' : ''}`}>{value}</span>
              <span className="stat-bar"><i style={{ width: `${value}%` }} /></span>
            </li>
          );
        })}
      </ul>
      <p className="note">能力値は人工の仮値です</p>
      <h4>出陣中の作戦</h4>
      <p>{campaign && PHASES[campaign.phase]
        ? `${regionLabel(campaign.origin)}→${regionLabel(campaign.target)} ${PHASES[campaign.phase]} ${campaign.troops_active}兵`
        : 'なし'}</p>
      <h4>関与した出来事</h4>
      <ul>
        {events.map((i) => <li key={i.incident_id}>{monthLabel(i.month_index)} {incidentTitle(i, run.state)}</li>)}
        {!events.length && <li className="note">まだありません</li>}
      </ul>
    </article>
  );
}
