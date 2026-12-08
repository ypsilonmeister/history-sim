import { useState } from 'react';
import { RULE_VERSION } from '../engine/incident/index.ts';
import { compareWorlds, type CompareRow, type IncidentSpecimen } from '../state/specimens.ts';
import { Modal } from './Modal';

export const staleVersions = (s: IncidentSpecimen, registryVersion: string) => [
  s.replay.ruleVersion !== RULE_VERSION && `規則の版が違います（標本 ${s.replay.ruleVersion}／現在 ${RULE_VERSION}）`,
  s.replay.registryVersion !== registryVersion && `命名パターンの版が違います（標本 ${s.replay.registryVersion}／現在 ${registryVersion}）`,
].filter(Boolean) as string[];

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

/** choices の先頭2件（現在と無介入）に、保存済み標本が続く。 */
export function WorldCompareModal({ choices, registryVersion, initialLeft, onClose }: {
  choices: IncidentSpecimen[]; registryVersion: string; initialLeft?: string; onClose: () => void;
}) {
  const [leftId, setLeft] = useState(initialLeft ?? choices[0].id);
  const [rightId, setRight] = useState(choices[1].id);
  const left = choices.find((c) => c.id === leftId) ?? choices[0];
  const right = choices.find((c) => c.id === rightId) ?? choices[1];
  const result = compareWorlds(left, right);
  const stale = [left, right].flatMap((s) => staleVersions(s, registryVersion).map((w) => `${s.title}: ${w}`));
  const picker = (label: string, value: string, set: (v: string) => void) => (
    <label>{label}{' '}
      <select value={value} onChange={(e) => set(e.target.value)}>
        {choices.map((c) => <option key={c.id} value={c.id}>{c.title}</option>)}
      </select>
    </label>
  );
  return (
    <Modal title="世界線の比較" onClose={onClose} className="iv-wide">
      <div className="row">{picker('左', left.id, setLeft)}{picker('右', right.id, setRight)}</div>
      {stale.map((w) => <p key={w} className="notice warning">{w}</p>)}
      <Table title="年代記" rows={result.chronicle} left={left.title} right={right.title} />
      <Table title="最終勢力図" rows={result.regions} left={left.title} right={right.title} />
      <Table title="主要人物の生死" rows={result.persons} left={left.title} right={right.title} />
      <Table title="勢力の断絶" rows={result.factions} left={left.title} right={right.title} />
    </Modal>
  );
}
