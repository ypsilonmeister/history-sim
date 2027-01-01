import { useState } from 'react';
import { RULE_VERSION } from '../engine/incident/index.ts';
import { compareWorlds, type CompareRow, type IncidentSpecimen } from '../state/specimens.ts';
import type { WorldLookup } from '../data/worldDef.ts';
import { DistributionPanel } from './DistributionPanel';
import { Modal } from './Modal';

/** 命名パターンの版は、標本が作られた世界の現在の版と比べる（表示中の世界ではなく）。 */
export const staleVersions = (s: IncidentSpecimen, lookup: WorldLookup): string[] => {
  const found = lookup(s.replay.worldId);
  return [
    found.status === 'unknown' && `未知の世界「${s.replay.worldId}」の標本です`,
    s.replay.ruleVersion !== RULE_VERSION && `規則の版が違います（標本 ${s.replay.ruleVersion}／現在 ${RULE_VERSION}）`,
    found.status === 'unavailable' && `世界「${found.label}」のデータを読み込めず、命名パターンの版を確認できません`,
    found.status === 'ready' && s.replay.registryVersion !== found.def.registryVersion
      && `命名パターンの版が違います（標本 ${s.replay.registryVersion}／現在 ${found.def.registryVersion}）`,
  ].filter(Boolean) as string[];
};

/** 違う行だけを先に出す。同じ行は年代記だけで数百になり、下の表を押し流すので、押したときに元の並びへ戻して見せる。 */
function Table({ title, rows, left, right }: { title: string; rows: CompareRow[]; left: string; right: string }) {
  const [all, setAll] = useState(false);
  const differing = rows.filter((r) => r.differs);
  const same = rows.length - differing.length;
  const shown = all ? rows : differing;
  return (
    <div className="iv-table" role="region" aria-label={title} tabIndex={0}>
      <table>
        <caption>{title}（違い {differing.length} 件）</caption>
        {shown.length > 0 && <thead><tr><th scope="col">対象</th><th scope="col">{left}</th><th scope="col">{right}</th></tr></thead>}
        <tbody>
          {shown.map((r) => (
            <tr key={r.id} data-differs={r.differs || undefined}>
              <th scope="row">{r.differs && <span aria-label="違いあり">◆ </span>}{r.label}</th>
              <td>{r.left}</td>
              <td>{r.right}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {same > 0 && (
        <button type="button" aria-expanded={all} onClick={() => setAll(!all)}>
          {all ? '違いだけにする' : `同じ ${same} 件も見る`}
        </button>
      )}
    </div>
  );
}

/** choices の先頭2件（現在と無介入）に、保存済み標本が続く。別の世界どうしは比べられない。 */
export function WorldCompareModal({ choices, initialLeft, lookup, label, loading, onClose }: {
  choices: IncidentSpecimen[]; initialLeft?: string; onClose: () => void;
  lookup: WorldLookup; label: (id: string) => string | undefined; loading: boolean;
}) {
  const [distribution, setDistribution] = useState(false);
  const current = lookup(choices[0].replay.worldId);
  const [leftId, setLeft] = useState(initialLeft ?? choices[0].id);
  const left = choices.find((c) => c.id === leftId) ?? choices[0];
  const comparable = (c: IncidentSpecimen) => c.replay.worldId === left.replay.worldId;
  const firstOther = choices.find((c) => c.id !== left.id && comparable(c));
  const [rightId, setRight] = useState(choices[1].id);
  const picked = choices.find((c) => c.id === rightId);
  // 左を替えて別世界になった右は、同じ世界の標本へ寄せる
  const right = picked && comparable(picked) ? picked : firstOther ?? left;
  // 読み込めなかった世界は勢力名を引けないので、表を出さない（内部 ID を画面に出さない）
  const unavailable = lookup(left.replay.worldId).status === 'unavailable';
  const result = distribution || loading || unavailable ? null : compareWorlds(left, right, lookup);
  const stale = loading ? [] : [left, right].flatMap((s) => staleVersions(s, lookup).map((w) => `${s.title}: ${w}`));
  const blocked = choices.some((c) => !comparable(c));
  const picker = (label: string, value: string, set: (v: string) => void, only?: (c: IncidentSpecimen) => boolean) => (
    <label>{label}{' '}
      <select value={value} onChange={(e) => set(e.target.value)}>
        {choices.map((c) => <option key={c.id} value={c.id} disabled={only ? !only(c) : false}>{c.title}</option>)}
      </select>
    </label>
  );
  return (
    <Modal title="世界線の比較" onClose={onClose} className="iv-wide">
      <div className="row dist-modes" role="group" aria-label="比較方法">
        <button type="button" aria-pressed={!distribution} onClick={() => setDistribution(false)}>標本を比べる</button>
        <button type="button" aria-pressed={distribution} disabled={current.status !== 'ready'}
          onClick={() => setDistribution(true)}>複数の世界線を試す</button>
      </div>
      {distribution && current.status === 'ready' ? <DistributionPanel def={current.def} settings={choices[0].replay} /> : <>
        <div className="row">{picker('左', left.id, setLeft)}{picker('右', right.id, setRight, comparable)}</div>
        {blocked && <p className="note">別の世界（{label(left.replay.worldId) ?? left.replay.worldId}以外）の標本は右に選べません</p>}
        {right === left && <p className="note">同じ世界の比べる相手がありません</p>}
        {loading && <p role="status">読み込んでいます…</p>}
        {[...new Set(stale)].map((w) => <p key={w} className="notice warning">{w}</p>)}
        {!loading && unavailable && <p><button type="button" onClick={() => location.reload()}>再読み込み</button></p>}
        {result && (
          <>
            <Table title="年代記" rows={result.chronicle} left={left.title} right={right.title} />
            <Table title="最終勢力図" rows={result.regions} left={left.title} right={right.title} />
            <Table title="主要人物の生死" rows={result.persons} left={left.title} right={right.title} />
            <Table title="勢力の断絶" rows={result.factions} left={left.title} right={right.title} />
          </>
        )}
      </>}
    </Modal>
  );
}
