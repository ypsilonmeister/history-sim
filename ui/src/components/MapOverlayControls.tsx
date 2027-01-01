import type { Point } from '../data/geography';
import { Crest } from './Crest';
import { readable } from './mapCamera';
import {
  GHOST_LEVELS, type GhostLevel, type LayerKey, type Layers, type View,
} from './StrategicMap';

const ZOOMS = [['広域', 0.85], ['標準', 1], ['近接', 1.85]] as const;

export function MapOverlayControls(p: {
  mapSheet?: 'national' | 'chubu';
  onMapSheet?: (sheet: 'national' | 'chubu') => void;
  /** 中部シートを読み込んでいる間は true（aria-pressed は表示中のシートを示す） */
  chubuBusy?: boolean;
  /** スマホの全国図だけ渡す。「近接」を名札が読める倍率にし、全景からはこの地点へ寄る（動かした後は見ている所を保つ） */
  near?: Point | false;
  view: View; defaultView: View; onView: (v: View) => void; layers: Layers; onLayers: (l: Layers) => void;
  diffOnly: boolean; onDiffOnly: (v: boolean) => void; ghost: GhostLevel; onGhost: (g: GhostLevel) => void;
  /** ゴーストが指すもの（レイヤー名と凡例）。 */
  ghostName: string; layerKeys: LayerKey[]; legendFactions: { id: string; name: string }[];
  /** 凡例の注記（世界の地図ごと） */
  note?: string;
  institutionReferenceLegend?: boolean;
  /** 方面軍の縁取りが地図に出ている */
  corpsLegend?: boolean;
  attribution?: { name: string; url: string }[];
}) {
  const names: Record<LayerKey, string> = {
    territory: '勢力圏', ghost: `${p.ghostName}ゴースト`, roads: '街道・部隊', castles: '城・関係線', persons: '人物',
  };
  return (
    <>
      <div className="map-controls">
        {p.mapSheet && (
          <div className="segmented" role="group" aria-label="地図シート">
            {([['national', '全国'], ['chubu', '中部']] as const).map(([sheet, label]) => (
              <button key={sheet} type="button" aria-pressed={p.mapSheet === sheet}
                aria-busy={(sheet === 'chubu' && p.chubuBusy) || undefined}
                onClick={() => p.onMapSheet?.(sheet)}>{label}</button>
            ))}
          </div>
        )}
        <div className="segmented" role="group" aria-label="ズーム段階">
          {ZOOMS.map(([name, k]) => (
            <button key={name} type="button" aria-pressed={k > 1 && p.near ? p.view.k > 1 : p.view.k === k}
              onClick={(e) => {
                const from = k <= 1 ? p.defaultView : p.view;
                p.onView(k > 1 && p.near ? {
                  ...(from.cx === p.defaultView.cx ? { cx: p.near[0], cy: p.near[1] } : from),
                  k: readable(e.currentTarget.closest('main')!.querySelector<SVGSVGElement>('svg.map')!.getScreenCTM()!.a),
                } : { ...from, k });
              }}>{name}</button>
          ))}
        </div>
        <details className="layers">
          <summary>表示</summary>
          {p.layerKeys.map((key) => (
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
      </div>
      <details className="legend">
        <summary>凡例{p.institutionReferenceLegend && "（◇史料参考）"}</summary>
        <div className="legend-body">
          {p.legendFactions.map((f) => <span key={f.id}><Crest faction={f.id} size={14} label={f.name} />{f.name}</span>)}
          <span className="legend-ghost">{p.ghostName}</span>
          {p.corpsLegend && <span className="legend-corps">方面軍の受け持ち（モデルの推定）</span>}
          <small>
            {p.note ?? '戦略地図として密集域の間隔を調整'}
            {p.attribution?.map(({ name, url }) => <span key={name}> · <a href={url}>{name}</a></span>)}
          </small>
        </div>
      </details>
    </>
  );
}
