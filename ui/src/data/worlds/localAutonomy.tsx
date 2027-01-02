import { institutionalWorld,INSTITUTIONAL_INPUT } from './institutional.tsx';
import { nationalWorld } from './national.ts';
import { AutonomousCollectiveDriver, projectAutonomy } from '../../engine/incident/localAutonomy.ts';
import type {LocalAutonomyInput} from '../../engine/incident/localAutonomyTypes.ts';
import type { State } from '../../engine/incident/types.ts';
import type { GeoSet, Point } from '../geography.ts';
import type { WorldDef } from '../worldDef.ts';
import { WORLD_LABELS } from '../worldCatalog.ts';
import { lazy, Suspense,useState } from 'react';
export const LOCAL_INPUT:LocalAutonomyInput={receiveAid:true,civilGrant:true,civilPerformance:true,units:[
 {id:'kaga-enuma-east',seat:'kaga-enuma-local',share:10,route:true,contact:true,aid:true,petition:true,localPerformance:true},
 {id:'kaga-nomi-south',seat:'kaga-nomi-local',share:10,route:true,contact:true,aid:false,petition:true,localPerformance:false},
]};
const labels=['江沼東組（仮説）','能美南組（仮説）'];
const base=()=>institutionalWorld();
function decorateGeo(geo:GeoSet):GeoSet{
  const g=base().decorateGeo!(geo),p=g.sites['kaga-local-hypothesis'],sites={...g.sites},shapes={...g.shapes},anchors={...g.anchors};
  for(const [idx,u] of LOCAL_INPUT.units.entries()){
    // Explicit schematic markers around the existing Kaga point, not town/estate location claims.
    const point:Point=[p.display[0]+(idx?24:-24),p.display[1]+(idx?-36:-22)];
    sites[u.seat]={...p,id:u.seat,region:u.seat,name:labels[idx],marker:point,display:point,label:idx?'right':'left',kind:'area'};
    shapes[u.seat]=`M${point[0]-7} ${point[1]-7}h14v14h-14Z`;
    anchors[u.id]={at:point,region:u.seat};
  }
  return {...g,sites,shapes,anchors,localSiteIds:new Set([...(g.localSiteIds??[]),...LOCAL_INPUT.units.map(u=>u.seat)]),note:g.note+' 東組・南組は模式位置・資源は仮説。'};
}
const Panel=lazy(()=>import('./localAutonomyPanel.tsx'));
function ResearchPanel({state}:{state:State}){
  const [open,setOpen]=useState(false);const Base=base().ResearchPanel!;
  return <><Base state={state}/><details className="iv-interventions" onToggle={e=>setOpen(e.currentTarget.open)}>
    <summary>加賀の局地自律・拠出（仮説）</summary>
    {open&&<Suspense fallback={<p>読込中…</p>}><Panel state={state}/></Suspense>}
  </details></>;
}
let cache:WorldDef|null=null;
export function localAutonomyWorld():WorldDef{
  if(cache)return cache;
  const i=structuredClone(INSTITUTIONAL_INPUT);
  // 30% is the prior #528 sensitivity condition, not a historical estimate.
  i.defense!.share=30;
  return cache={...base(),id:'national_1560_local_autonomy',label:WORLD_LABELS.national_1560_local_autonomy,
    world:projectAutonomy(nationalWorld().world,i,LOCAL_INPUT),createDriver:AutonomousCollectiveDriver.start,decorateGeo,ResearchPanel};
}
