import type { State } from '../../engine/incident/index.ts';
import { factionLabel, monthLabel, regionLabel } from '../../engine/integration/text.ts';
import { relationKind } from '../../engine/incident/relations.ts';
const stages:Record<string,string>={proposed:'提案',agreed:'合意',fulfilled:'履行',ended:'終了'};
const events:Record<string,string>={disputed:'権利係争',proposed:'限定協調の提案',agreed:'双方承認',fulfilled:'地域で履行',ended:'合意終了',
  'activity-open':'許可に基づく活動開始','activity-suspended':'活動停止',held:'保留'};
export default function InstitutionalPanel({state}:{state:State}){
  const c=state.institutional_case;if(!c)return null;
  const i=c.input,f=state.factions[i.group],r=i.defense?state.regions[i.defense.seat]:null;
  const relation=relationKind(state,i.group,i.grantor);
  const military=relation==='truce'?'和睦':relation==='hostile'?'敵対':relation==='war'?'戦争':relation==='alliance'?'同盟':'未設定';
  return <>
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
    <p>史料: <a href="https://www.library-archives.pref.fukui.lg.jp/fukui/07/kenshi/T2/T2-4-01-05-02-04.htm" target="_blank" rel="noreferrer">福井県史</a>・<a href="https://kunishitei.bunka.go.jp/heritage/detail/401/00004229" target="_blank" rel="noreferrer">{regionLabel(i.defense?.seat??"kaga-local-hypothesis")}</a></p>
  </>;
}
