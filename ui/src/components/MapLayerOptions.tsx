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
