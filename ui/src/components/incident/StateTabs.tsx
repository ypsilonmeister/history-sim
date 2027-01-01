/** 戦況・勢力・地域のタブ。地図を出した後に届く（dialogs.ts）。 */
import { lazy, Suspense } from 'react';
import { CORPS_NOTE, corpsArea, corpsDetail, corpsOfFaction } from '../../adapter/corpsView.ts';
import { controlHistory, diffUntil, heirSummary, TERRAIN_LABELS } from '../../adapter/incidentView.ts';
import { corpsOfRegion, isStub, type State } from '../../engine/incident/index.ts';
import {
  factionFullLabel, factionLabel, factionStatusLabel, FIELD_LABELS, monthLabel, personLabel,
  RELATION_LABELS, regionLabel,
} from '../../engine/integration/text.ts';
import { Crest } from '../Crest';
import type { IncidentPanelProps } from './Panel';
import { useReveal } from './useReveal.ts';

const OutcomeSummary = lazy(() => import('../OutcomeSummary'));

const PHASES: Record<string, string> = { marching: '進軍中', occupying: '占領中', besieging: '攻囲中', retreating: '撤退中' };
const REGION_FIELDS = ['population', 'kokudaka', 'devastation', 'garrison', 'mobilizable_troops', 'supply_stock'] as const;
const FACTION_FIELDS = ['treasury_supply', 'maintainable_troops', 'exhaustion'] as const;

function PersonLink({ id, state, onSelect }: { id: string; state: State; onSelect: IncidentPanelProps['onSelect'] }) {
  return <button type="button" className="link" onClick={() => onSelect({ kind: 'person', id })}>{personLabel(state, id)}</button>;
}

/** 戦況のタブ */
export function IncidentStatus({ sim, onSelect }: IncidentPanelProps) {
  const { state, run, baseline, baselineState, viewMonth, settings } = sim;
  const campaigns = Object.entries(state.campaigns).filter(([, c]) => c.phase in PHASES);
  const infiltrations = Object.entries(state.infiltrations ?? {}).filter(([, i]) => i.phase === 'active');
  const corps = Object.values(state.theater_corps ?? {});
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
      <h4>方面軍</h4>
      <ul>
        {corps.map((c) => (
          <li key={c.id}>{factionLabel(c.faction, state)}: {corpsArea(c)}（軍団長 <PersonLink id={c.commander} state={state} onSelect={onSelect} />、
            {corpsDetail(state, c, run.first)}）</li>
        ))}
        <li className="note">{corps.length ? CORPS_NOTE : 'ありません'}</li>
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

/** 勢力のタブ */
export function IncidentFactions(p: IncidentPanelProps) {
  const { state } = p.sim;
  const list = useReveal('.focus', p.selection?.id);
  const person = (id: string) => <PersonLink id={id} state={state} onSelect={p.onSelect} />;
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
            {corpsOfFaction(state, id).map((c) => (
              <p key={c.id}>方面軍: {corpsArea(c)}（軍団長 {person(c.commander)}、{corpsDetail(state, c, p.sim.run.first)}）</p>
            ))}
            <p>{relations.map((r) => {
              // between は途中で成立した従属だと ID 順なので、向きは overlord で決める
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

/** 地域・城のタブ */
export function IncidentRegions(p: IncidentPanelProps) {
  const { state, run, viewMonth, baselineState } = p.sim;
  const selected = p.selection?.kind === 'region' && state.regions[p.selection.id] ? p.selection.id : (state.regions.owari ? 'owari' : Object.keys(state.regions)[0]);
  const region = state.regions[selected];
  const stubHeld = isStub(state, region.controller);
  const corps = corpsOfRegion(state, selected);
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
        {corps && (
          <>
            <p>方面軍: 軍団長 <PersonLink id={corps.commander} state={state} onSelect={p.onSelect} />（{corpsDetail(state, corps, run.first)}）
              {corps.regions.length > 1 && <>受け持ち {corpsArea(corps)}</>}</p>
            <p className="note">{CORPS_NOTE}</p>
          </>
        )}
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
