import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import {
  controlHistory, diffUntil, heirSummary, personFactionLabel, TERRAIN_LABELS,
} from '../../adapter/incidentView.ts';
import {
  factionFullLabel, factionLabel, factionStatusLabel, FIELD_LABELS, monthLabel, personLabel,
  RELATION_LABELS, regionLabel,
} from '../../engine/integration/text.ts';
import { isStub } from '../../engine/incident/index.ts';
import type { PatternRegistry } from '../../engine/naming/index.ts';
import type { IncidentSimulation } from '../../state/useIncidentSimulation.ts';
import { Crest } from '../Crest';
import { IncidentChronicle } from '../IncidentChronicle';
import type { Selection } from '../StrategicMap';

type PersonInspectorComponent = typeof import('./PersonInspector').IncidentPersonInspector;

const OutcomeSummary = lazy(() => import('../OutcomeSummary'));

export const INCIDENT_TABS = ['戦況', '人物', '勢力', '地域・城', '年代記'] as const;
export type IncidentTab = (typeof INCIDENT_TABS)[number];

const PHASES: Record<string, string> = { marching: '進軍中', occupying: '占領中', besieging: '攻囲中', retreating: '撤退中' };
const REGION_FIELDS = ['population', 'kokudaka', 'devastation', 'garrison', 'mobilizable_troops', 'supply_stock'] as const;
const FACTION_FIELDS = ['treasury_supply', 'maintainable_troops', 'exhaustion'] as const;

interface Props {
  tab: IncidentTab;
  onTab: (t: IncidentTab) => void;
  sim: IncidentSimulation;
  registry: PatternRegistry;
  selection: Selection;
  onSelect: (s: Selection) => void;
  onTool: (initial: { person?: string; region?: string }) => void;
  PersonInspector?: PersonInspectorComponent | null;
  dialogsFailed?: boolean;
  onRetryDialogs?: () => void;
}

function Status({ sim }: Props) {
  const { state, run, baseline, baselineState, viewMonth, settings } = sim;
  const campaigns = Object.entries(state.campaigns).filter(([, c]) => c.phase in PHASES);
  const infiltrations = Object.entries(state.infiltrations ?? {}).filter(([, i]) => i.phase === 'active');
  return (
    <div>
      <h4>進行中の作戦</h4>
      <ul>
        {campaigns.map(([id, c]) => (
          <li key={id}>{factionLabel(c.attacker, state)}: {regionLabel(c.origin)}→{regionLabel(c.target)} {PHASES[c.phase]} {c.troops_active}兵
            （指揮 {personLabel(state, c.commander)}）{c.supply_line_ok ? '' : ' ⚠補給切れ'}</li>
        ))}
        {!campaigns.length && <li className="note">ありません</li>}
      </ul>
      <h4>進行中の浸透</h4>
      <ul>
        {infiltrations.map(([id, i]) => (
          <li key={id}>{factionLabel(i.actor, state)}→{regionLabel(i.target_region)} 進捗 {i.progress}/100
            （担当 {personLabel(state, i.agent)}）</li>
        ))}
        {!infiltrations.length && <li className="note">ありません</li>}
      </ul>
      <h4>手入れで変わったこと</h4>
      {settings.interventions.length ? (
        <Suspense fallback={<p className="note">まとめています…</p>}>
          <OutcomeSummary base={baselineState} now={state} interventions={settings.interventions}
            diff={diffUntil(sim.diff, viewMonth)} baseNames={baseline.state} nowNames={run.state} />
        </Suspense>
      ) : <p className="note">手入れをすると、当主・家・支配の違いがここに出ます</p>}
    </div>
  );
}

/** 地図などで選んだ項目を、長い一覧の中で見える位置へ送る。 */
function useReveal(selector: string, selected: string | undefined) {
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    list.current?.querySelector(selector)?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [selected]);
  return list;
}

function People(p: Props) {
  const { state } = p.sim;
  const picked = p.selection?.kind === 'person' ? p.selection.id : 'oda-nobunaga';
  const selected = state.persons[picked] ? picked : Object.keys(state.persons)[0];
  const roster = useReveal('[aria-pressed="true"]', selected);
  return (
    <div>
      <div ref={roster} className="roster" role="group" aria-label="人物一覧">
        {Object.entries(state.persons).map(([id, person]) => (
          <button key={id} type="button" aria-pressed={id === selected} className={person.alive ? '' : 'dead'}
            onClick={() => p.onSelect({ kind: 'person', id })}>
            <Crest faction={person.faction ?? ''} size={16} label={personFactionLabel(person.faction, state)} /> {person.name ?? id}
          </button>
        ))}
      </div>
      {p.PersonInspector ? (
        <p.PersonInspector id={selected} sim={p.sim} onTool={(person) => p.onTool({ person })} />
      ) : p.dialogsFailed ? (
        <div className="paper" role="alert">
          <p>人物の詳細を読み込めませんでした。繰り返し失敗するときは、ページを再読み込みしてください</p>
          {p.onRetryDialogs && <button type="button" onClick={p.onRetryDialogs}>再試行</button>}
        </div>
      ) : (
        <p className="note" role="status">読み込んでいます…</p>
      )}
    </div>
  );
}

function Factions(p: Props) {
  const { state } = p.sim;
  const list = useReveal('.focus', p.selection?.id);
  const person = (id: string) => (
    <button type="button" className="link" onClick={() => p.onSelect({ kind: 'person', id })}>{personLabel(state, id)}</button>
  );
  return (
    <div ref={list}>
      {Object.entries(state.factions).map(([id, f]) => {
        const owned = Object.keys(state.regions).filter((r) => state.regions[r].controller === id);
        const relations = state.relations.filter((r) => r.between.includes(id));
        const succession = heirSummary(state, id);
        return (
          <section key={id} className={`paper${p.selection?.id === id ? ' focus' : ''}`}>
            <h3><Crest faction={id} label={factionLabel(id, state)} /> {factionFullLabel(id, state)}（{factionStatusLabel(state, id)}）</h3>
            {f.stub && <p className="note">仮勢力: 史実の予定で動く。本データに置き換え予定</p>}
            <p>当主: {f.head ? person(f.head) : '不在'}</p>
            {f.nominal_house && <p>寄寓先 {f.nominal_house.host ? factionLabel(f.nominal_house.host,state) : 'なし'}</p>}
            {f.nominal_superior && <p>名義上の上位 {factionLabel(f.nominal_superior,state)}</p>}
            {succession && <p>後継: {succession.label}
              {succession.heirs.map((h) => <span key={h}> {person(h)}</span>)}</p>}
            <p className="num">{FACTION_FIELDS.map((k) => `${FIELD_LABELS[k]} ${f[k]}`).join('／')}</p>
            <p>支配 {owned.length}: {owned.map(regionLabel).join('、') || 'なし'}</p>
            <p>{relations.map((r) => {
              const x = r.between.find((y) => y !== id)!;
              return factionLabel(x, state) + (f.overlord === x ? 'に従属' : state.factions[x]?.overlord === id ? 'を従える'
                : `と${RELATION_LABELS[r.kind] ?? r.kind}`);
            }).join(' ／ ') || '関係なし'}</p>
          </section>
        );
      })}
    </div>
  );
}

function Regions(p: Props) {
  const { state, run, viewMonth, baselineState } = p.sim;
  const selected = p.selection?.kind === 'region' && state.regions[p.selection.id] ? p.selection.id : (state.regions.owari ? 'owari' : Object.keys(state.regions)[0]);
  const region = state.regions[selected];
  const stubHeld = isStub(state, region.controller);
  const was = baselineState.regions[selected];
  const history = controlHistory(run.chronicle, selected, viewMonth);
  const differences = [
    ...(was.controller !== region.controller
      ? [`支配: ${factionLabel(was.controller, baselineState)} → ${factionLabel(region.controller, state)}`] : []),
    ...(was.occupier !== region.occupier
      ? [`占領者: ${factionLabel(was.occupier, baselineState)} → ${factionLabel(region.occupier, state)}`] : []),
    ...REGION_FIELDS.filter((k) => was[k] !== region[k]).map((k) => `${FIELD_LABELS[k]}: ${was[k]} → ${region[k]}`),
  ];
  return (
    <div>
      <div className="row">
        <select value={selected} aria-label="地域・城を選ぶ" onChange={(e) => p.onSelect({ kind: 'region', id: e.target.value })}>
          {Object.keys(state.regions).map((id) => <option key={id} value={id}>{regionLabel(id)}</option>)}
        </select>
        <button type="button" className="gold" disabled={p.sim.targetMonth === null || stubHeld}
          onClick={() => p.onTool({ region: selected })}>この地域に手入れする</button>
      </div>
      <section className="paper">
        <h3><Crest faction={region.controller ?? ''} label={factionLabel(region.controller, state)} /> {regionLabel(selected)}</h3>
        <p>支配: {factionLabel(region.controller, state)}</p>
        {region.resource_holder && <p>資源帰属 {region.resource_holder.kind === "head" ? "当主" : personLabel(state, region.resource_holder.person)}</p>}
        {region.occupier && <p>占領: {factionLabel(region.occupier, state)}（{region.occupation_months}か月）</p>}
        <p>地形: {TERRAIN_LABELS[region.terrain] ?? region.terrain}</p>
        <p className="num">{REGION_FIELDS.map((k) => `${FIELD_LABELS[k]} ${region[k]}`).join('／')}</p>
        {stubHeld && <p className="note">仮勢力の地域には手入れできません（能力値の変更は人物から）</p>}
      </section>
      <h4>支配の移り変わり</h4>
      <ul>
        {history.map((h) => <li key={h.id}>{monthLabel(h.month)}: {factionLabel(h.from, run.state)} → {factionLabel(h.to, run.state)}</li>)}
        {!history.length && <li className="note">変化はありません</li>}
      </ul>
      <h4>無介入との違い</h4>
      <ul>
        {differences.map((d) => <li key={d}>{d}</li>)}
        {!differences.length && <li className="note">この月は同じです</li>}
      </ul>
    </div>
  );
}

export function IncidentPanel(p: Props) {
  // 年代記はタブを離れるとアンマウントされるので、設定はここで持つ
  const [logDetail, setLogDetail] = useState(false);
  return (
    <section className="panel" aria-label="情報パネル">
      <div className="tabs" role="tablist">
        {INCIDENT_TABS.map((t) => (
          <button key={t} type="button" role="tab" aria-selected={p.tab === t} onClick={() => p.onTab(t)}>{t}</button>
        ))}
      </div>
      {/* key: タブを替えたら、前のタブのスクロール位置を持ち越さない */}
      <div key={p.tab} className={p.tab === '年代記' ? 'panel-body iv-chronicle-tab' : 'panel-body'} role="tabpanel" aria-label={p.tab}>
        {p.tab === '戦況' && <Status {...p} />}
        {p.tab === '人物' && <People {...p} />}
        {p.tab === '勢力' && <Factions {...p} />}
        {p.tab === '地域・城' && <Regions {...p} />}
        {p.tab === '年代記' && (
          <IncidentChronicle run={p.sim.run} registry={p.registry} viewMonth={p.sim.viewMonth} marks={p.sim.marks}
            detail={logDetail} onDetail={setLogDetail} />
        )}
      </div>
    </section>
  );
}
