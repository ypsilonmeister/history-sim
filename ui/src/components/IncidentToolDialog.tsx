import { useState, type FormEvent } from 'react';
import { isCollapsed, isStub, vitalityOf, type Intervention, type State } from '../engine/incident/index.ts';
import { factionFullLabel, factionLabel, FIELD_LABELS, monthLabel, regionLabel, RELATION_LABELS, STAT_LABELS } from '../engine/integration/text.ts';
import { Modal } from './Modal';

type Kind = 'set_stat' | 'set_resource' | 'kill_person' | 'set_relation';
type TargetType = 'region' | 'faction' | 'campaign';

/** engine/incident の RESOURCE_FIELDS にある項目だけ。 */
const FIELDS: Record<TargetType, string[]> = {
  region: ['population', 'kokudaka', 'devastation', 'garrison', 'mobilizable_troops', 'supply_stock'],
  faction: ['treasury_supply', 'maintainable_troops', 'exhaustion'],
  campaign: ['troops_active', 'supply_carried'],
};
const ACTIVE = ['marching', 'occupying', 'retreating', 'besieging'];

export function IncidentToolDialog({ state, targetMonth, initial, onCommit, onClose }: {
  state: State; targetMonth: number; initial?: { person?: string; region?: string }; onCommit: (iv: Omit<Intervention, 'month_index'>) => void; onClose: () => void;
}) {
  // 仮勢力には能力値（忠誠を除く）の変更だけできる。エンジンが見送る対象は候補に出さない
  const stubPerson = (id: string) => isStub(state, state.persons[id]?.faction);
  const alive = Object.entries(state.persons).filter(([, p]) => p.alive);
  const peopleFor = (k: Kind) => (k === 'kill_person' ? alive.filter(([id]) => !stubPerson(id)) : alive);
  const vitality = (id: string) => (state.persons[id] ? vitalityOf(state.persons[id]) : null);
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

  const factions = targets.faction.filter(([id]) => state.factions[id].exists);
  const [first, setFirst] = useState(factions[0]?.[0] ?? '');
  const [second, setSecond] = useState(factions[1]?.[0] ?? '');
  const [relation, setRelation] = useState('');
  const partners = factions.filter(([id]) => id !== first);
  const validPair = factions.some(([id]) => id === first) && partners.some(([id]) => id === second);
  const collapsed = validPair && (isCollapsed(state, first) || isCollapsed(state, second));
  const relations = Object.entries(RELATION_LABELS).map(([id, label]) => ({
    id, label, disabled: id === 'alliance' && collapsed,
  }));
  relations.push({ id: 'clear', label: '解消', disabled: false });

  const section = state[`${type}s`] as unknown as Record<string, Record<string, number>>;
  const before = kind === 'set_stat' ? (stat === 'vitality' ? vitality(person) : state.persons[person]?.stats[stat]) : section[target]?.[field];
  const max = kind === 'set_stat' || field === 'devastation' || field === 'exhaustion' ? 100 : 1_000_000;
  const value = input ?? String(before ?? 0);
  const ready = kind === 'set_relation'
    ? validPair && relations.some(({ id, disabled }) => id === relation && !disabled)
    : kind === 'set_resource' ? !!target : !!person;

  /** 人物を替える。仮勢力の人物では忠誠を、病死の計算が無い人物では丈夫さを選べない。 */
  const pickPerson = (id: string) => {
    setPerson(id);
    if ((stat === 'loyalty' && stubPerson(id)) || (stat === 'vitality' && vitality(id) === null)) setStat('leadership');
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!ready) return;
    if (kind === 'set_relation') {
      onCommit({ kind, between: [first, second], relation: relation === 'clear' ? null : relation });
    } else if (kind === 'kill_person') onCommit({ kind, person_id: person });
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
            if (next === 'set_relation') setRelation('');
            if (next === 'set_stat' || next === 'kill_person') {
              const people = peopleFor(next);
              if (!people.some(([id]) => id === person)) pickPerson(people[0]?.[0] ?? '');
            }
          }}>
            <option value="set_stat">能力値を変える</option>
            <option value="set_resource">資源・兵力を変える</option>
            <option value="set_relation">勢力間の関係を変える</option>
            <option value="kill_person">人物を死亡させる</option>
          </select>
        </label>
        {kind === 'set_relation' && (
          <>
            <label>勢力1{' '}
              <select value={first} onChange={(e) => {
                const id = e.target.value;
                setFirst(id);
                if (id === second) setSecond(factions.find(([other]) => other !== id)?.[0] ?? '');
                setRelation('');
              }}>
                {factions.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
              </select>
            </label>
            <label>勢力2{' '}
              <select value={second} onChange={(e) => {
                setSecond(e.target.value);
                setRelation('');
              }}>
                {partners.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
              </select>
            </label>
            <label>関係{' '}
              <select value={relation} disabled={!validPair} onChange={(e) => setRelation(e.target.value)}>
                <option value="">選択してください</option>
                {relations.map(({ id, label, disabled }) =>
                  <option key={id} value={id} disabled={disabled}>{label}</option>)}
              </select>
            </label>
            {!validPair && <p>関係を変えるには、仮勢力を除いて存続中の2勢力が必要です。</p>}
            {collapsed && <p>崩壊した勢力とは同盟を結べません。</p>}
          </>
        )}
        {(kind === 'set_stat' || kind === 'kill_person') && (
          <label>人物{' '}
            <select value={person} onChange={(e) => reset(pickPerson)(e.target.value)}>
              {peopleFor(kind).map(([id, p]) => <option key={id} value={id}>{p.name ?? id}</option>)}
            </select>
          </label>
        )}
        {kind === 'set_stat' && (
          <label>能力{' '}
            <select value={stat} onChange={(e) => reset(setStat)(e.target.value)}>
              {Object.entries(STAT_LABELS).filter(([id]) => (id !== 'loyalty' || !stubPerson(person)) && (id !== 'vitality' || vitality(person) !== null))
                .map(([id, label]) => <option key={id} value={id}>{label}</option>)}
            </select>
          </label>
        )}
        {kind === 'set_stat' && stat === 'vitality' && (
          <p className="note">高いほど病死が遅くなります。50が普通で、手入れした月から効きます。</p>
        )}
        {kind === 'set_stat' && stat === 'vitality' && (
          <p className="note">高いほど病死が遅くなります。50が普通で、手入れした月から効きます。</p>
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
        {(kind === 'set_stat' || kind === 'set_resource') && (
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
