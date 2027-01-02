import { GHOST_LEVELS, type GhostLevel, type LayerKey, type Layers } from './StrategicMap';
export default function MapLayerOptions(p:{ghostName:string;layerKeys:LayerKey[];layers:Layers;onLayers:(l:Layers)=>void;ghost:GhostLevel;onGhost:(g:GhostLevel)=>void;diffOnly:boolean;onDiffOnly:(v:boolean)=>void}){
const names:Record<LayerKey,string>={territory:'勢力圏',ghost:`${p.ghostName}ゴースト`,roads:'街道・部隊',castles:'城・関係線',persons:'人物'};
return <>{p.layerKeys.map((key) => (
            <label key={key}><input type="checkbox" checked={p.layers[key]}
              onChange={(e) => p.onLayers({ ...p.layers, [key]: e.target.checked })} /> {names[key]}</label>
          ))}
          <label>ゴースト濃度
            <select value={p.ghost} onChange={(e) => p.onGhost(e.target.value as GhostLevel)}>
              {Object.keys(GHOST_LEVELS).map((g) => <option key={g}>{g}</option>)}
            </select>
          </label>
          <label><input type="checkbox" checked={p.diffOnly} onChange={(e) => p.onDiffOnly(e.target.checked)} /> 差分だけ表示</label></>;
}

/** 補足情報は凡例を開いたときにだけ読み込む。勢力の凡例は初期表示に残す。 */
export function LegendNotes(p:{ghostName:string;corpsLegend?:boolean;note?:string;attribution?:{name:string;url:string}[]}){
 return <>
  <span className="legend-ghost">{p.ghostName}</span>
  {p.corpsLegend && <span className="legend-corps">方面軍の受け持ち（モデルの推定）</span>}
  <small>{p.note ?? '戦略地図として密集域の間隔を調整'}
  {p.attribution?.map(({name,url})=><span key={name}> · <a href={url}>{name}</a></span>)}</small>
 </>;
}
