/** A separately scoped local decision and command. No faction head is synthesized.
 * The existing engine executes the one-month operation, limited to the authorized origin and target. */
import type { State, InvasionIntent, Incident } from './types.ts';
import type { Context } from './context.ts';
import { collectiveIdentity } from './collectiveDiplomacy.ts';
import { besiegedRegions, activeCampaigns, isActiveInfiltrationAgent } from './state.ts';
import { relationKind,setPairRelation } from './relations.ts';
import { edgeClosed, routeTroops, crossingSupplyPercent } from './terrain.ts';
import { estimateInvasion,scaleForRegion } from './processes.ts';
import { launchSupply } from './schedule.ts';
import type { CollectiveMilitaryPolicy,CollectiveOrder } from './collectiveMilitaryTypes.ts';

const terminal=(o:CollectiveOrder)=>o.stage==='ended'||o.stage==='held'||o.stage==='used';
const record=(o:CollectiveOrder,month:number,stage:CollectiveOrder['stage'],reason:string)=>{
 o.stage=stage;o.reason=reason;o.history.push({month,stage,reason});
};
const ready=(s:State,p:CollectiveMilitaryPolicy)=>{
 const a=collectiveIdentity(s.factions[p.faction]),c=s.persons[p.commander];
 return a&&c?.alive&&c.collective_command_only&&!c.minor&&c.faction===p.faction
   &&!isActiveInfiltrationAgent(s,p.commander)&&c.active_campaign_id===null?a:null;
};
const voted=(p:CollectiveMilitaryPolicy)=>p.council===true&&p.commanderAssent===true;
const hostile=(s:State,p:CollectiveMilitaryPolicy)=>['hostile','war'].includes(relationKind(s,p.faction,p.opponent)??'');
function scope(s:State,p:CollectiveMilitaryPolicy){
 const from=s.regions[p.origin],to=s.regions[p.target],sieges=besiegedRegions(s);
 return !!from&&!!to&&from.controller===p.faction&&from.occupier===null&&to.controller===p.opponent&&to.occupier===null
  &&from.neighbors.includes(p.target)&&to.neighbors.includes(p.origin)&&!sieges.has(p.origin)&&!sieges.has(p.target);
}
function changed(ctx:Context,o:CollectiveOrder){
 return ctx.chronicle.some(e=>e.month_index>o.proposed&&e.state_diffs.some(d=>[o.origin,o.target].some(r=>d.path==='regions.'+r+'.controller')&&d.before!==d.after));
}
function current(ctx:Context,o:CollectiveOrder){
 const s=ctx.state,p=s.collective_military!.policy,id=ready(s,p);
 return !!id&&o.faction===p.faction&&o.commander===p.commander&&o.origin===p.origin&&o.target===p.target&&o.opponent===p.opponent
   &&o.generation===id.generation&&o.revision===id.revision&&voted(p)&&scope(s,p)&&hostile(s,p)
   &&!changed(ctx,o)&&o.approved!==null&&o.approved<ctx.month_index&&ctx.month_index<o.until
   &&!edgeClosed(ctx.config,s.regions,p.origin,p.target,ctx.month_index)
   &&s.factions[p.faction].exhaustion<ctx.config.MAX_EXHAUSTION_FOR_INVASION;
}
function capacity(ctx:Context,o:CollectiveOrder){
 const s=ctx.state,c=ctx.config,r=s.regions[o.origin],minimum=scaleForRegion(c,r,c.MIN_INVASION_TROOPS);
 const troops=routeTroops(c,s.regions,o.origin,o.target,Math.min(o.maxTroops,r.mobilizable_troops,Math.floor(r.mobilizable_troops*c.COMMIT_RATIO_PERCENT/100)));
 const minSupply=scaleForRegion(c,r,c.MIN_LAUNCH_SUPPLY);
 const supplies=launchSupply(c,Math.min(o.maxSupply,r.supply_stock),troops,crossingSupplyPercent(c,s.regions,o.origin,o.target),minSupply);
 return {troops,supplies,feasible:troops>=minimum&&supplies>=minSupply&&s.factions[o.faction].maintainable_troops>=minimum};
}
export function checkCollectiveMilitary(s:State,chronicle?:readonly Incident[]){
 const m=s.collective_military;if(!m)return;
 const p=m.policy;
 const integer=(v:number)=>Number.isSafeInteger(v)&&v>=0;
 if(!s.factions[p.faction]||!s.factions[p.opponent]||!s.regions[p.origin]||!s.regions[p.target]||p.origin===p.target||p.faction===p.opponent
  ||!s.persons[p.commander]?.collective_command_only||![p.council,p.commanderAssent,p.relationAssent,p.defenseAssent].every(x=>x===true||x===false||x===null)
  ||!integer(m.regionScale)||!integer(m.serial)||new Set(m.orders.map(o=>o.id)).size!==m.orders.length||m.orders.length>m.serial
  ||m.orders.some(o=>!integer(o.maxTroops)||!integer(o.maxSupply)||!integer(o.proposed)||!integer(o.until)
   ||o.history.length===0||o.history[0].month!==o.proposed||o.history.at(-1)?.stage!==o.stage
   ||o.history.some((v,i)=>!integer(v.month)||(i>0&&v.month<=o.history[i-1].month))
   ||(o.approved!==null&&(!integer(o.approved)||o.approved<=o.proposed||o.until!==o.approved+2||!o.history.some(h=>h.stage==='approved'&&h.month===o.approved)))
   ||(o.stage==='used'&&(!o.launch||o.approved===null||!chronicle?.some(e=>e.incident_id===o.launch&&e.kind==='invasion_launched'&&e.outcome.collective_order===o.id)))
   ||(o.stage==='approved'&&o.approved===null)))
   throw Error('invalid collective command ledger');
}
export function prepareCollectiveMilitary(ctx:Context,month:number){
 const s=ctx.state,m=s.collective_military;if(!m)return;
 checkCollectiveMilitary(s,ctx.chronicle);
 const p=m.policy,a=collectiveIdentity(s.factions[p.faction]);
 m.defense=a?{faction:p.faction,commander:p.commander,region:p.origin,generation:a.generation,revision:a.revision,month,assent:p.defenseAssent}:undefined;
 ctx.collectiveMilitary={plan,approve,consume,continue:continueOrder};
}
function plan(ctx:Context):InvasionIntent[]{
 const s=ctx.state,m=s.collective_military!;
 const active=m.orders.filter(o=>o.stage==='approved');
 // No duplicate permission for the same person or local pool.
 if(active.length!==1)return [];
 const o=active[0];
 if(!current(ctx,o)){record(o,ctx.month_index,'ended','scope-or-authority-ended');return [];}
 const cap=capacity(ctx,o);
 if(!cap.feasible){record(o,ctx.month_index,'held','resource-minimum');return [];}
 if(activeCampaigns(s).some(([,c])=>c.attacker===o.faction&&c.target===o.target))return [];
 const e=estimateInvasion(s,ctx.config,ctx.month_index,o.faction,o.origin,o.target,cap.troops,cap.supplies,o.commander);
 return [{attacker_id:o.faction,deciding_head_id:null,commander_id:o.commander,origin_region:o.origin,target_region:o.target,
  collective_order:o.id,troops_requested:cap.troops,supply_requested:cap.supplies,priority_score:e.strength}];
}
function approve(ctx:Context,i:InvasionIntent):boolean{
 const m=ctx.state.collective_military!,o=m.orders.find(x=>x.id===i.collective_order);
 if(!o||o.stage!=='approved'||i.deciding_head_id!==null||i.attacker_id!==o.faction||i.commander_id!==o.commander
    ||i.origin_region!==o.origin||i.target_region!==o.target||i.breaks_alliance||i.breaks_peace||i.scheduled||i.corps_id||!current(ctx,o))return false;
 const cap=capacity(ctx,o);
 return cap.feasible&&Number.isSafeInteger(i.troops_requested)&&Number.isSafeInteger(i.supply_requested)
   &&i.troops_requested>0&&i.supply_requested>0&&i.troops_requested<=cap.troops&&i.supply_requested<=cap.supplies;
}
function continueOrder(ctx:Context,cid:string){
 const s=ctx.state,m=s.collective_military,c=s.campaigns[cid],p=m?.policy,o=m?.orders.find(x=>x.id===c.collective_order);
 if(!p||!o||o.stage!=='used'||o.history.at(-1)?.month!==ctx.month_index||changed(ctx,o)||!scope(s,p)||!voted(p)||!hostile(s,p))return false;
 const a=collectiveIdentity(s.factions[p.faction]),person=s.persons[p.commander];
 return !!a&&a.generation===o.generation&&a.revision===o.revision&&o.faction===p.faction&&o.commander===p.commander&&o.origin===p.origin&&o.target===p.target&&o.opponent===p.opponent
  &&person?.alive===true&&!person.minor&&!isActiveInfiltrationAgent(s,p.commander)&&person.collective_command_only===true&&person.faction===p.faction&&person.active_campaign_id===cid&&c.attacker===p.faction&&c.commander===p.commander&&c.origin===p.origin&&c.target===p.target&&!edgeClosed(ctx.config,s.regions,p.origin,p.target,ctx.month_index);
}
function consume(ctx:Context,i:InvasionIntent,event:Incident){
 const o=ctx.state.collective_military!.orders.find(x=>x.id===i.collective_order)!;
 record(o,ctx.month_index,'used','real-launch');o.launch=event.incident_id;
}
/** Called after actual monthly observations. Local proposal, separate later ratification,
 * limited scope and explicit hostility decision, never a dated historical trigger. */
export function observeCollectiveMilitary(ctx:Context){
 const s=ctx.state,m=s.collective_military;if(!m)return;
 const p=m.policy,id=ready(s,p),month=ctx.month_index;
 const change=ctx.chronicle.slice().reverse().find(e=>e.state_diffs.some(d=>d.path==='regions.'+p.target+'.controller'&&d.after===p.opponent));
 const threat=!!change&&scope(s,p);
 const old=m.orders.find(o=>!terminal(o));
 if(old&&old.stage==='proposed'){
   if(!id||changed(ctx,old)||!voted(p)||!threat||old.generation!==id.generation||old.revision!==id.revision||old.commander!==p.commander
     ||old.origin!==p.origin||old.target!==p.target||old.opponent!==p.opponent||old.faction!==p.faction){
     record(old,month,'ended','scope-or-consent-ended');
   }else if(p.relationAssent!==true&&!hostile(s,p)){
     record(old,month,'held','military-relation-unapproved');
   }else{
     // In this model only a separate explicit choice after observed control loss sets hostility.
     if(relationKind(s,p.faction,p.opponent)===null&&p.relationAssent===true){
       const e=ctx.emit('relation_changed',{roles:{factions:[p.faction,p.opponent]},causalLinks:[change?.incident_id],
         outcome:{previous:null,relation:'hostile',reason:'local-military-response-approved'}});
       setPairRelation(ctx,e.state_diffs,p.faction,p.opponent,'hostile');
     }
     if(hostile(s,p)){old.approved=month;old.until=month+2;record(old,month,'approved','scope-ratified');}
     else record(old,month,'held','relation-blocked');
   }
 }
 const key=JSON.stringify([id,change?.incident_id,p.council,p.commanderAssent,p.relationAssent,p.origin,p.target,p.opponent,threat]);
 if(threat&&id&&m.epoch!==key&&!m.orders.some(o=>!terminal(o))){
   const origin=s.regions[p.origin],pool=Math.floor(origin.mobilizable_troops*ctx.config.COMMIT_RATIO_PERCENT/100);
   const offered=launchSupply(ctx.config,origin.supply_stock,pool,crossingSupplyPercent(ctx.config,s.regions,p.origin,p.target),scaleForRegion(ctx.config,origin,ctx.config.MIN_LAUNCH_SUPPLY));
   const stage=voted(p)?'proposed':'held',reason=voted(p)?'local-response': 'assent-refused-or-unknown';
   m.orders.push({id:'local-command-'+(++m.serial),faction:p.faction,commander:p.commander,origin:p.origin,target:p.target,opponent:p.opponent,
   ...id,proposed:month,approved:null,until:month+3,maxTroops:pool,maxSupply:offered,stage,reason,history:[{month,stage,reason}]});
   m.epoch=key;
 }
}
