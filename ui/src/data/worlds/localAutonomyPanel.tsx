import type {State} from '../../engine/incident/types.ts';
import {factionLabel,monthLabel} from '../../engine/integration/text.ts';
const militaryReasons:Record<string,string>={'local-response':'現地発案','scope-ratified':'局地・指揮者の同意','real-launch':'実際の出陣','scope-or-authority-ended':'範囲・権限の失効','scope-or-consent-ended':'範囲・同意の失効','military-relation-unapproved':'対外関係の承認なし','relation-blocked':'外交関係で停止','resource-minimum':'動員・兵糧の下限不足','assent-refused-or-unknown':'拒否または意思不明'};
const status:Record<string,string>={proposed:'申立て',agreed:'合意',fulfilled:'履行',ended:'失効',held:'保留',refused:'拒否'};
export default function LocalAutonomyPanel({state}:{state:State}){
 const c=state.local_autonomy;if(!c)return null;
 return <><p>模式的な局地と保存分割した資源で、中央と別々の意思を比較する。江沼・能美の実際の1560年の資産・署名ではない。</p>
 {c.units.map(u=>{
   const spec=c.input.units.find(x=>x.id===u.id)!;const r=state.regions[spec.seat];
   return <section key={u.id}><h4>{factionLabel(u.id,state)}</h4>
    <dl><dt>組織</dt><dd>{state.factions[u.id]?.exists?'存続':'終了'}／局地支配: {factionLabel(r.controller,state)}</dd>
    <dt>独自の民事活動</dt><dd>{u.rights==='permitted'?'許可':'制限'}／{u.activity?'活動中':'未実施'}</dd>
    <dt>交渉</dt><dd>{status[u.civil.at(-1)?.stage??'']??'未提案'}</dd>
    <dt>自己資源の拠出</dt><dd>兵糧在庫 {r.supply_stock}／{u.aid.reduce((n,a)=>n+a.amount,0)} 拠出済</dd></dl>
    <ul>{u.aid.flatMap((a,i)=>a.history.map((h,j)=><li key={i+':'+j}>{monthLabel(h.month)} {status[h.stage]}{h.stage==='fulfilled'?` ${a.amount}供出`:h.stage==='proposed'?` 上限${a.offered}`:''}（{h.reason==='local-refused'?'局地の拒否':h.reason==='local-unknown'?'意思不明':h.reason==='local-initiative'?'現地発案':h.reason==='actual-stock-transfer'?'実在庫移転':h.reason==='both-scoped-assent'?'双方同意':'条件の変化・保留'}）</li>))}</ul>
   </section>;
 })}
 {state.collective_military&&<section><h4>独立した作戦委任（仮説）</h4><p>下間頼総の1560年配置・局地資源30%・地域規模係数3000は比較用仮説。宗主・代表・民事・軍事指揮は別。</p><p>指揮担当：{state.persons[state.collective_military.policy.commander]?.name}／防衛：{state.collective_military.defense?.assent===true?'同意':'未承認'}</p>
 <ul>{state.collective_military.orders.flatMap(o=>o.history.map((h,j)=><li key={o.id+':'+j}>{monthLabel(h.month)} {({proposed:'発案',approved:'決裁',used:'実出兵',ended:'失効',held:'保留'})[h.stage]}（上限兵{ o.maxTroops }／兵糧{ o.maxSupply }） {militaryReasons[h.reason]??h.reason}</li>))}</ul></section>}
 <p>民事制度だけでは軍事侵攻の決裁・全信徒の兵力化を認めない。作戦委任は局地と指揮者の別々の同意が必要。</p></>;
}
