import { useState } from 'react';
import { RULE_VERSION } from '../engine/incident/index.ts';
import { compareWorlds, type CompareRow, type IncidentSpecimen } from '../state/specimens.ts';
import { getWorld } from '../data/worlds.ts';
import { Modal } from './Modal';

/** 命名パターンの版は、標本が作られた世界の現在の版と比べる（表示中の世界ではなく）。 */
export const staleVersions = (s: IncidentSpecimen) => {
  const world = getWorld(s.replay.worldId);
  return [
  !world && `未知の世界「${s.replay.worldId}」の標本です`,
  s.replay.ruleVersion !== RULE_VERSION && `規則の版が違います（標本 ${s.replay.ruleVersion}／現在 ${RULE_VERSION}）`,
  world && s.replay.registryVersion !== world.registryVersion
    && `命名パターンの版が違います（標本 ${s.replay.registryVersion}／現在 ${world.registryVersion}）`,
].filter(Boolean) as string[];
};

function Table({ title, rows, left, right }: { title: string; rows: CompareRow[]; left: string; right: string }) {
  const differs = rows.filter((r) => r.differs).length;
  return (
    <div className="iv-table" role="region" aria-label={title} tabIndex={0}>
      <table>
        <caption>{title}（違い {differs} 件）</caption>
        <thead><tr><th scope="col">対象</th><th scope="col">{left}</th><th scope="col">{right}</th></tr></thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id} data-differs={r.differs || undefined}>
              <th scope="row">{r.differs && <span aria-label="違いあり">◆ </span>}{r.label}</th>
              <td>{r.left}</td>
              <td>{r.right}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** choices の先頭2件（現在と無介入）に、保存済み標本が続く。別の世界どうしは比べられない。 */
export function WorldCompareModal({ choices, initialLeft, onClose }: {
  choices: IncidentSpecimen[]; initialLeft?: string; onClose: () => void;
}) {
  const [leftId, setLeft] = useState(initialLeft ?? choices[0].id);
  const left = choices.find((c) => c.id === leftId) ?? choices[0];
  const comparable = (c: IncidentSpecimen) => c.replay.worldId === left.replay.worldId;
  const firstOther = choices.find((c) => c.id !== left.id && comparable(c));
  const [rightId, setRight] = useState(choices[1].id);
  const picked = choices.find((c) => c.id === rightId);
  // 左を替えて別世界になった右は、同じ世界の標本へ寄せる
  const right = picked && comparable(picked) ? picked : firstOther ?? left;
  const result = compareWorlds(left, right);
  const stale = [left, right].flatMap((s) => staleVersions(s).map((w) => `${s.title}: ${w}`));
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
      <div className="row">{picker('左', left.id, setLeft)}{picker('右', right.id, setRight, comparable)}</div>
      {blocked && <p className="note">別の世界（{getWorld(left.replay.worldId)?.label ?? left.replay.worldId}以外）の標本は右に選べません</p>}
      {right === left && <p className="note">同じ世界の比べる相手がありません</p>}
      {stale.map((w) => <p key={w} className="notice warning">{w}</p>)}
      <Table title="年代記" rows={result.chronicle} left={left.title} right={right.title} />
      <Table title="最終勢力図" rows={result.regions} left={left.title} right={right.title} />
      <Table title="主要人物の生死" rows={result.persons} left={left.title} right={right.title} />
      <Table title="勢力の断絶" rows={result.factions} left={left.title} right={right.title} />
    </Modal>
  );
}
