/** 標本箱と比較で、並ぶ標本の世界を引く。開いている間に、未読み込みの世界を読み込む。 */
import { useEffect, useState } from 'react';
import type { WorldDef, WorldLookup, WorldSource } from '../data/worldDef.ts';
import type { IncidentSpecimen } from './specimens.ts';

export function useWorldLookup(worlds: WorldSource, current: WorldDef, specimens: IncidentSpecimen[], active: boolean): {
  lookup: WorldLookup; loading: boolean;
} {
  const known = worlds.ids();
  const needed = active ? [...new Set(specimens.map((s) => s.replay.worldId))]
    .filter((id) => id !== current.id && known.includes(id) && !worlds.get(id)).sort() : [];
  const [failed, setFailed] = useState<string[]>([]);
  const key = needed.join('\n');
  // 閉じると失敗の記録を捨てるので、開き直すと読み直す
  useEffect(() => {
    if (!active) { setFailed([]); return; }
    if (!key) return;
    const ids = key.split('\n');
    void Promise.allSettled(ids.map((id) => worlds.load(id))).then((results) =>
      setFailed(ids.filter((_, i) => results[i].status === 'rejected')));
  }, [active, key]);

  const lookup: WorldLookup = (id) => {
    const def = id === current.id ? current : worlds.get(id);
    if (def) return { status: 'ready', def };
    return known.includes(id) ? { status: 'unavailable', label: worlds.label(id) ?? id } : { status: 'unknown' };
  };
  return { lookup, loading: needed.some((id) => !failed.includes(id)) };
}
