import { FACTIONS } from '../data/metadata';

/** 本作オリジナルの幾何紋。24×24 を (x,y) 中心に描く */
export function CrestMark({ faction, x = 0, y = 0, size = 24 }:
  { faction: string; x?: number; y?: number; size?: number }) {
  const meta = FACTIONS[faction];
  const c = meta?.accent ?? '#ccc';
  return (
    <g transform={`translate(${x} ${y}) scale(${size / 24})`}>
      <circle r="11" fill={meta?.main ?? '#555'} stroke={c} strokeWidth="1.5" />
      {faction === 'oda' && [0, 72, 144, 216, 288].map((a) => (
        <ellipse key={a} cx="0" cy="-4.8" rx="2.6" ry="3.8" fill={c} transform={`rotate(${a})`} />
      ))}
      {faction === 'imagawa' && <path d="M-9 -4.5H9V-1.5H-9ZM-9 1.5H9V4.5H-9Z" fill={c} />}
      {faction === 'saito' && [-5, 0, 5].map((dy) => (
        <path key={dy} d={`M-7 ${dy}q3.5-4 7 0t7 0`} fill="none" stroke={c} strokeWidth="1.8" />
      ))}
      {faction === 'matsudaira' && [0, 120, 240].map((a) => (
        <path key={a} d="M0-1C-5-3-5-8 0-9C5-8 5-3 0-1Z" fill={c} transform={`rotate(${a})`} />
      ))}
      {faction === 'takeda' && (
        <path d="M0-8L8 0L0 8L-8 0ZM0-3.6L3.6 0L0 3.6L-3.6 0Z" fill={c} fillRule="evenodd" />
      )}
      {faction === 'uesugi' && (
        <g fill="none" stroke={c} strokeWidth="1.8">
          <circle r="7" /><path d="M-7 0H7M0-7V7" />
        </g>
      )}
      {faction === 'hojo' && <path d="M0-8L4-1H-4ZM-8 1H-0.5L-4.25 8ZM0.5 1H8L4.25 8Z" fill={c} />}
    </g>
  );
}

/** label は台帳にない勢力（独立勢力・無所属）の読み上げ名。内部 ID を出さない。 */
export function Crest({ faction, size = 22, label }: { faction: string; size?: number; label?: string }) {
  return (
    <svg width={size} height={size} viewBox="-12 -12 24 24" role="img" aria-label={`${label ?? FACTIONS[faction]?.name ?? faction}の紋`}>
      <CrestMark faction={faction} />
    </svg>
  );
}
