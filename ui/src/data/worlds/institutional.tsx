/** A deliberately separate research world using the real nationwide entry point.
 * No default national data is modified. All disputed local inputs are labeled. */
import type { State } from '../../engine/incident/index.ts';
import { InstitutionalNationalDriver, institutionalProjection, type InstitutionalInput } from '../../engine/incident/institutionalNational.ts';
import { factionLabel, monthLabel, regionLabel } from '../../engine/integration/text.ts';
import { relationKind } from '../../engine/incident/relations.ts';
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
const stages:Record<string,string>={proposed:'提案',agreed:'合意',fulfilled:'履行',ended:'終了'};
const events:Record<string,string>={disputed:'権利係争',proposed:'限定協調の提案',agreed:'双方承認',fulfilled:'地域で履行',ended:'合意終了',
  'activity-open':'許可に基づく活動開始','activity-suspended':'活動停止',held:'保留'};
function ResearchPanel({state}:{state:State}){
  const c=state.institutional_case;if(!c)return null;
  const i=c.input,f=state.factions[i.group],r=i.defense?state.regions[i.defense.seat]:null;
  const relation=relationKind(state,i.group,i.grantor);
  const military=relation==='truce'?'和睦':relation==='hostile'?'敵対':relation==='war'?'戦争':relation==='alliance'?'同盟':'未設定';
  return <details className="iv-interventions" open>
    <summary>加賀・朝倉　制度研究（仮説）</summary>
    <p>史料にある制度・争点を、全国版の実月次計算で試す。大聖寺城周辺の初期支配・資源10%・交渉と現地履行はモデル仮定。史実の再現ではない。</p>
    <dl>
      <dt>加賀一揆の組織</dt><dd>{f?.exists?'存続':'終了'}（当主なし・全加賀領有なし）</dd>
      <dt>局地防衛（仮説）</dt><dd>{r?factionLabel(r.controller,state):'設定なし'}／加賀国の支配: {factionLabel(state.regions.kaga.controller,state)}</dd>
      <dt>軍事関係</dt><dd>{military}{c.hasConflict?'（実計算で合戦発生）':''}</dd>
      <dt>軍事和睦の台帳</dt><dd>{stages[c.peaceLedger.at(-1)?.stage??'']??'未提案'}</dd>
      <dt>越前での限定活動</dt><dd>{c.rights==='permitted'?'許可':c.rights==='restricted'?'制限':'不明'}／{c.activity?'活動中':'未実施'}</dd>
      <dt>民事の取り決め</dt><dd>{stages[c.civilLedger.at(-1)?.stage??'']??'未提案'}</dd>
    </dl>
    <ul>{c.history.map((event,index)=><li key={index}>{monthLabel(event.month)} {events[event.event]??event.event}</li>)}</ul>
    <p>史料: <a href="https://www.library-archives.pref.fukui.lg.jp/fukui/07/kenshi/T2/T2-4-01-05-02-04.htm" target="_blank" rel="noreferrer">福井県史</a>・<a href="https://kunishitei.bunka.go.jp/heritage/detail/401/00004229" target="_blank" rel="noreferrer">{regionLabel(seat)}</a></p>
  </details>;
}
let cache:WorldDef|null=null;
export function institutionalWorld():WorldDef{
  if(cache)return cache;
  const base=nationalWorld();
  cache={...base,id:'national_1560_institutions',label:WORLD_LABELS.national_1560_institutions,
    world:institutionalProjection(base.world,INSTITUTIONAL_INPUT),
    defaultFocus:'asakura',createDriver:(w,opts)=>InstitutionalNationalDriver.start(w,opts),decorateGeo,ResearchPanel};
  return cache;
}
