import { FACTIONS } from '../data/metadata';
import { Crest } from './Crest';
import {
  FULL_VIEW, GHOST_LEVELS, type GhostLevel, type LayerKey, type Layers, type View,
} from './StrategicMap';

const LAYER_NAMES: Record<LayerKey, string> = {
  territory: '勢力圏', ghost: '史実ゴースト', roads: '街道・部隊', castles: '城・関係線', persons: '人物', pins: '出来事ピン',
};
const ZOOMS = [['広域', 0.85], ['標準', 1], ['近接', 1.85]] as const;

export function MapOverlayControls(p: {
  view: View; onView: (v: View) => void; layers: Layers; onLayers: (l: Layers) => void;
  diffOnly: boolean; onDiffOnly: (v: boolean) => void; ghost: GhostLevel; onGhost: (g: GhostLevel) => void;
  /** 戦域拡大がない地図では省く。 */
  insetOpen?: boolean; onInset?: () => void;
  /** ゴーストが指すもの（レイヤー名と凡例）。 */
  ghostName?: string; layerKeys?: LayerKey[]; legendFactions?: { id: string; name: string }[];
}) {
  const ghostName = p.ghostName ?? '史実';
  const names = { ...LAYER_NAMES, ghost: `${ghostName}ゴースト` };
  const factions = p.legendFactions ?? Object.entries(FACTIONS).map(([id, f]) => ({ id, name: f.name }));
  return (
    <>
      <div className="map-controls">
        <div className="segmented" role="group" aria-label="ズーム段階">
          {ZOOMS.map(([name, k]) => (
            <button key={name} type="button" aria-pressed={p.view.k === k}
              onClick={() => p.onView(k <= 1 ? { ...FULL_VIEW, k } : { ...p.view, k })}>{name}</button>
          ))}
        </div>
        <details className="layers">
          <summary>表示</summary>
          {(p.layerKeys ?? Object.keys(LAYER_NAMES) as LayerKey[]).map((key) => (
            <label key={key}><input type="checkbox" checked={p.layers[key]}
              onChange={(e) => p.onLayers({ ...p.layers, [key]: e.target.checked })} /> {names[key]}</label>
          ))}
          <label>ゴースト濃度
            <select value={p.ghost} onChange={(e) => p.onGhost(e.target.value as GhostLevel)}>
              {Object.keys(GHOST_LEVELS).map((g) => <option key={g}>{g}</option>)}
            </select>
          </label>
          <label><input type="checkbox" checked={p.diffOnly} onChange={(e) => p.onDiffOnly(e.target.checked)} /> 差分だけ表示</label>
        </details>
        {p.onInset && <button type="button" aria-pressed={p.insetOpen} onClick={p.onInset}>戦域拡大</button>}
      </div>
      <div className="legend">
        {factions.map((f) => <span key={f.id}><Crest faction={f.id} size={14} label={f.name} />{f.name}</span>)}
        <span className="legend-ghost">{ghostName}</span>
        <small>戦略地図として密集域の間隔を調整</small>
      </div>
    </>
  );
}
