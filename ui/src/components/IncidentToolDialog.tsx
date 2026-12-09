import { useState, type FormEvent } from 'react';
import { isStub, type Intervention, type State } from '../engine/incident/index.ts';
import { factionFullLabel, factionLabel, FIELD_LABELS, monthLabel, regionLabel, STAT_LABELS } from '../engine/integration/text.ts';
import { Modal } from './Modal';

type Kind = 'set_stat' | 'set_resource' | 'kill_person';
type TargetType = 'region' | 'faction' | 'campaign';

/** engine/incident の RESOURCE_FIELDS にある項目だけ。 */
const FIELDS: Record<TargetType, string[]> = {
  region: ['population', 'kokudaka', 'devastation', 'garrison', 'mobilizable_troops', 'supply_stock'],
  faction: ['treasury_supply', 'maintainable_troops', 'exhaustion'],
  campaign: ['troops_active', 'supply_carried'],
};
const ACTIVE = ['marching', 'occupying', 'retreating'];

export function IncidentToolDialog({ state, targetMonth, initial, onCommit, onClose }: {
  state: State; targetMonth: number; initial?: { person?: string; region?: string }; onCommit: (iv: Omit<Intervention, 'month_index'>) => void; onClose: () => void;
}) {
  // 仮勢力には能力値（忠誠を除く）の変更だけできる。エンジンが見送る対象は候補に出さない
  const stubPerson = (id: string) => isStub(state, state.persons[id]?.faction);
  const alive = Object.entries(state.persons).filter(([, p]) => p.alive);
  const peopleFor = (k: Kind) => (k === 'kill_person' ? alive.filter(([id]) => !stubPerson(id)) : alive);
  const campaigns = Object.entries(state.campaigns)
    .filter(([, c]) => ACTIVE.includes(c.phase) && !isStub(state, c.attacker));
  const targets: Record<TargetType, [string, string][]> = {
    region: Object.keys(state.regions).filter((id) => !isStub(state, state.regions[id].controller))
      .map((id) => [id, regionLabel(id)]),
    faction: Object.keys(state.factions).filter((id) => !isStub(state, id))
      .map((id) => [id, factionFullLabel(id, state)]),
    campaign: campaigns.map(([id, c]) => [id, `${factionLabel(c.attacker, state)}→${regionLabel(c.target)}`]),
  };
  const [kind, setKind] = useState<Kind>(initial?.region ? 'set_resource' : 'set_stat');
  const [person, setPerson] = useState(alive.find(([id]) => id === initial?.person)?.[0] ?? alive[0]?.[0] ?? '');
  const [stat, setStat] = useState('leadership');
  const [type, setType] = useState<TargetType>('region');
  const [target, setTarget] = useState(
    targets.region.find(([id]) => id === initial?.region)?.[0] ?? targets.region[0]?.[0] ?? '');
  const [field, setField] = useState('garrison');
  const [input, setInput] = useState<string | null>(null);

  const section = state[`${type}s`] as unknown as Record<string, Record<string, number>>;
  const before = kind === 'set_stat' ? state.persons[person]?.stats[stat] : section[target]?.[field];
  const max = kind === 'set_stat' || field === 'devastation' || field === 'exhaustion' ? 100 : 1_000_000;
  const value = input ?? String(before ?? 0);
  const ready = kind === 'set_resource' ? !!target : !!person;

  /** 人物を替える。仮勢力の人物では忠誠を選べない。 */
  const pickPerson = (id: string) => {
    setPerson(id);
    if (stat === 'loyalty' && stubPerson(id)) setStat('leadership');
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (kind === 'kill_person') onCommit({ kind, person_id: person });
    else if (kind === 'set_stat') onCommit({ kind, person_id: person, stat, value: Number(value) });
    else onCommit({ kind, target_type: type, target_id: target, field, value: Number(value) });
  };
  const reset = <T,>(set: (v: T) => void) => (v: T) => { set(v); setInput(null); };

  return (
    <Modal title={`手入れ（${monthLabel(targetMonth)} に投入）`} onClose={onClose}>
      <form className="form" onSubmit={submit}>
        <label>種類{' '}
          <select value={kind} onChange={(e) => {
            const next = e.target.value as Kind;
            reset(setKind)(next);
            const people = peopleFor(next);
            if (!people.some(([id]) => id === person)) pickPerson(people[0]?.[0] ?? '');
          }}>
            <option value="set_stat">能力値を変える</option>
            <option value="set_resource">資源・兵力を変える</option>
            <option value="kill_person">人物を死亡させる</option>
          </select>
        </label>
        {kind !== 'set_resource' && (
          <label>人物{' '}
            <select value={person} onChange={(e) => reset(pickPerson)(e.target.value)}>
              {peopleFor(kind).map(([id, p]) => <option key={id} value={id}>{p.name ?? id}</option>)}
            </select>
          </label>
        )}
        {kind === 'set_stat' && (
          <label>能力{' '}
            <select value={stat} onChange={(e) => reset(setStat)(e.target.value)}>
              {Object.entries(STAT_LABELS).filter(([id]) => id !== 'loyalty' || !stubPerson(person))
                .map(([id, label]) => <option key={id} value={id}>{label}</option>)}
            </select>
          </label>
        )}
        {kind === 'set_resource' && (
          <>
            <label>対象の種類{' '}
              <select value={type} onChange={(e) => {
                const next = e.target.value as TargetType;
                reset(setType)(next);
                setTarget(targets[next][0]?.[0] ?? '');
                setField(FIELDS[next][0]);
              }}>
                <option value="region">地域</option>
                <option value="faction">勢力</option>
                <option value="campaign" disabled={!campaigns.length}>進行中の作戦</option>
              </select>
            </label>
            <label>対象{' '}
              <select value={target} onChange={(e) => reset(setTarget)(e.target.value)}>
                {targets[type].map(([id, label]) => <option key={id} value={id}>{label}</option>)}
              </select>
            </label>
            <label>項目{' '}
              <select value={field} onChange={(e) => reset(setField)(e.target.value)}>
                {FIELDS[type].map((f) => <option key={f} value={f}>{FIELD_LABELS[f]}</option>)}
              </select>
            </label>
          </>
        )}
        {kind !== 'kill_person' && (
          <label>値（現在 {before ?? '—'}）{' '}
            <input type="number" required min={type === 'campaign' && field === 'troops_active' && kind === 'set_resource' ? 1 : 0}
              max={max} step={1} value={value} onChange={(e) => setInput(e.target.value)} />
          </label>
        )}
        <button type="submit" className="gold" disabled={!ready}>この手入れを投入</button>
      </form>
    </Modal>
  );
}
