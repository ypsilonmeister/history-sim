import type {State} from '../../engine/incident/types.ts';
import {factionLabel,monthLabel} from '../../engine/integration/text.ts';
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
 <p>軍事侵攻の決裁・全信徒の兵力化はこの制度から付与しない。</p></>;
}
