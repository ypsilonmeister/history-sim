import { FACTIONS, factionName } from '../data/metadata';
import { SITES } from '../data/geography';
import type { SimState, TimelineStep } from '../engine/types';

/** 尾張南部・桶狭間の戦域拡大。各拠点は 44px 以上の操作領域を持つ。 */
const POS: Record<string, [number, number]> = {
  narumi: [52, 16], washizu: [44, 50], otaka: [14, 64], marune: [73, 50], okehazama: [84, 82],
};
const EVENT_ARROWS: Record<string, [string, string][]> = {
  'evt-1560-otaka-supply': [['okehazama', 'otaka']],
  'evt-1560-marune-washizu': [['otaka', 'marune'], ['narumi', 'washizu']],
  'evt-1560-okehazama': [['narumi', 'okehazama']],
};

export function ClusterInset({ step, state, ghost, onSelect, onClose }: {
  step: TimelineStep; state: SimState; ghost: SimState;
  onSelect: (region: string) => void; onClose: () => void;
}) {
  const arrows = step.entry?.kind === 'event' && step.entry.outcome === 'fired'
    ? EVENT_ARROWS[step.entry.event_id!] ?? [] : [];
  return (
    <section className="inset" aria-label="尾張南部・桶狭間 戦域拡大">
      <header>
        <strong>尾張南部・桶狭間 戦域拡大</strong>
        <button type="button" onClick={onClose}>閉じる</button>
      </header>
      <div className="inset-field">
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
          {arrows.map(([a, b]) => (
            <line key={a + b} className="march live" x1={POS[a][0]} y1={POS[a][1]} x2={POS[b][0]} y2={POS[b][1]} />
          ))}
        </svg>
        {Object.entries(POS).map(([id, [x, y]]) => {
          const owner = state.regions[id]?.controller;
          const was = ghost.regions[id]?.controller;
          const changed = step.regionChanges.some((c) => c.region === id);
          return (
            <button key={id} type="button" className="inset-site" style={{ left: `${x}%`, top: `${y}%` }}
              onClick={() => owner && onSelect(id)} data-inset={id}>
              {owner && (
                <span key={owner} className={`inset-flag${changed ? ' flag-raise' : ''}`}
                  style={{ background: FACTIONS[owner].main, color: FACTIONS[owner].accent }}>
                  {factionName(owner)}
                </span>
              )}
              {owner && was !== owner && <span className="inset-ghost">史:{factionName(was)}</span>}
              <span>{SITES[id].name}</span>
            </button>
          );
        })}
      </div>
    </section>
  );
}
