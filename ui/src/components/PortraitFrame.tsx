import { FACTIONS, ROLE_LABELS } from '../data/metadata';
import type { Person } from '../engine/types';
import { CrestMark } from './Crest';

const HOSTAGES = new Set(['tsukiyama-dono', 'matsudaira-nobuyasu', 'kamehime']);

/** 役割ごとのオリジナルシルエット（描き起こし肖像は別 Issue） */
function Silhouette({ role }: { role: string }) {
  const female = role === 'wife' || role === 'daughter';
  const armored = ['retainer', 'castellan', 'lord'].includes(role);
  const leader = ['head', 'de_facto_leader', 'former_head'].includes(role);
  return (
    <g fill="#1a1512">
      <path d={female ? 'M14 80C16 58 28 52 40 52S64 58 66 80Z' : 'M8 80L18 56L32 50H48L62 56L72 80Z'} />
      {female && <path d="M24 56C20 30 28 18 40 18S60 30 56 56L50 50H30Z" />}
      <circle cx="40" cy="36" r={female ? 11 : 13} fill={female ? '#3a2c24' : '#1a1512'} />
      {leader && <path d="M31 27C30 14 36 8 42 8S50 16 49 27Z" />}
      {armored && <path d="M24 32C25 20 32 18 40 18S55 20 56 32H24ZM28 24L16 10L34 20ZM52 24L64 10L46 20Z" />}
      {role === 'heir' && <circle cx="40" cy="20" r="5" />}
    </g>
  );
}

export function PortraitFrame({ id, person, size = 88, returned = false }:
  { id: string; person: Pick<Person, 'name' | 'alive' | 'role' | 'faction'>; size?: number; returned?: boolean }) {
  const meta = FACTIONS[person.faction];
  return (
    <figure className={`portrait${person.alive ? '' : ' dead'}`} style={{ width: size }}>
      <svg viewBox="0 0 80 96" role="img" aria-label={`${person.name}（${ROLE_LABELS[person.role] ?? person.role}）`}>
        <rect width="80" height="96" fill="#d9ceb4" />
        <Silhouette role={person.role} />
        <rect y="80" width="80" height="16" fill={meta?.main ?? '#555'} />
        <CrestMark faction={person.faction} x={13} y={84} size={20} />
        <text x="46" y="92" textAnchor="middle" fontSize="10" fill={meta?.accent ?? '#ccc'}>{ROLE_LABELS[person.role] ?? person.role}</text>
        {!person.alive && <><rect y="40" width="80" height="18" fill="#000c" /><text x="40" y="53" textAnchor="middle" fill="#fff" fontSize="12">死亡</text></>}
        {person.alive && !returned && HOSTAGES.has(id) && <><rect x="58" y="4" width="18" height="34" fill="#f2ead9" /><text x="67" y="18" textAnchor="middle" fontSize="11" fill="#1f1b18">在</text><text x="67" y="31" textAnchor="middle" fontSize="11" fill="#1f1b18">留</text></>}
      </svg>
    </figure>
  );
}
