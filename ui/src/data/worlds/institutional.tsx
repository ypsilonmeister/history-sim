/** A selectable nationwide variant, including the initial UI selection.
 * Canonical national data is unchanged; disputed local inputs are labeled. */
import type { State } from '../../engine/incident/index.ts';
import { InstitutionalNationalDriver, institutionalProjection, type InstitutionalInput } from '../../engine/incident/institutionalNational.ts';
import { lazy, Suspense, useState } from 'react';
import { makeProjector, type GeoSet, type Site } from '../geography.ts';
import projections from '@data/national/map_projection.json';
import { nationalWorld } from './national.ts';
import { WORLD_LABELS } from '../worldCatalog.ts';
import type { WorldDef } from '../worldDef.ts';

export const INSTITUTIONAL_INPUT: InstitutionalInput = {
  group:'kaga-ikki',grantor:'asakura',region:'echizen',local:'echizen-honganji-community',
  restriction:'restricted',contact:true,
  // These are conditional MODEL choices, not verified historical consent.
  negotiate:true,reciprocal:true,localConsent:true,localPerformance:true,grantPerformance:true,
  defense:{parent:'kaga',seat:'kaga-local-hypothesis',share:10,connection:true,initialHostility:false},
};
export const evidenceOnlyInput = (): InstitutionalInput => ({
  ...INSTITUTIONAL_INPUT,negotiate:null,reciprocal:null,localConsent:null,localPerformance:null,grantPerformance:null,
  defense:undefined,
});
const seat='kaga-local-hypothesis',group='kaga-ikki';
function decorateGeo(geo:GeoSet):GeoSet {
  const p=geo.overview?projections.national:projections.chubu;
  const at=makeProjector(p.north,p.west,p.latUnit,p.lonUnit);
  const coords:[number,number]=[36.307957,136.307461];
  const [x,y]=at(...coords);
  const site:Site={id:seat,name:'大聖寺城周辺（局地仮説）',kind:'shijo',region:seat,geo:coords,
    marker:[x,y],display:[x,y],label:'left',showCastleName:true};
  return {...geo,sites:{...geo.sites,[seat]:site},shapes:{...geo.shapes,[seat]:`M${x-12} ${y-9}L${x+12} ${y-9}L${x+12} ${y+9}L${x-12} ${y+9}Z`},
    localSiteIds:new Set([...(geo.localSiteIds??[]),seat]),anchors:{...geo.anchors,[group]:{at:at(36.564893,136.658151),region:'kaga'}},
    note:geo.note+' 加賀制度仮説: 大聖寺城周辺の印は仮定した局地防衛で、1560年所有・兵数は未確定。'};
}
const Panel=lazy(()=>import('./institutionalPanel.tsx'));
function ResearchPanel({state}:{state:State}){
  const [open,setOpen]=useState(false);
  if(!state.institutional_case)return null;
  return <details className="iv-interventions" onToggle={e=>setOpen(e.currentTarget.open)}>
    <summary>加賀・朝倉　制度研究（仮説）</summary>
    {open&&<Suspense fallback={<p>読込中…</p>}><Panel state={state}/></Suspense>}
  </details>;
}
let cache:WorldDef|null=null;
export function institutionalWorld():WorldDef{
  if(cache)return cache;
  const base=nationalWorld();
  cache={...base,id:'national_1560_institutions',label:WORLD_LABELS.national_1560_institutions,
    world:institutionalProjection(base.world,INSTITUTIONAL_INPUT),
    createDriver:(w,opts)=>InstitutionalNationalDriver.start(w,opts),decorateGeo,ResearchPanel};
  return cache;
}
