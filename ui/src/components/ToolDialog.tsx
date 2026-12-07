import { useEffect, useMemo, useRef, useState } from 'react';
import { diffRuns } from '../engine/preview';
import { runSimulation } from '../engine/timeline';
import { addIntervention, canApplyTool, candidates, defaultApplyPos, type Candidate } from '../engine/tools';
import { monthLabel } from '../data/calendar';
import { OUTCOME_LABELS } from '../data/metadata';
import type { SimulationRun, TimelineStep, ToolKind, WorldConfig } from '../engine/types';
import { Modal } from './Modal';

export const TOOLS: Record<ToolKind, { name: string; icon: string; hint: string }> = {
  water: { name: '水やり', icon: '💧', hint: '勢力・地域を後押しする' },
  prune: { name: '剪定', icon: '✂', hint: '関係や前提を摘む' },
  seed: { name: '種まき', icon: '🌱', hint: '新たな関係や芽を置く' },
  support: { name: '支柱', icon: '🪵', hint: '人物と体制を支える' },
};

export function ToolDialog({ tool, run, step, initialTarget, onCommit, onClose, onPreview }: {
  tool: ToolKind; run: SimulationRun; step: TimelineStep; initialTarget?: string;
  onCommit: (next: WorldConfig, label: string, position: number) => void;
  onClose: () => void;
  onPreview: (events: string[], target?: string) => void;
}) {
  // 最終月は翌月がない（開いたまま再生が最終月へ進むこともある）ので当月のやり直しに固定する
  const next = defaultApplyPos(step.monthPos);
  const [redoChosen, setRedoMonth] = useState(false);
  const redoMonth = redoChosen || next === null;
  const applyPos = redoChosen || next === null ? step.monthPos : next;
  const list = useMemo(() => candidates(run, tool, applyPos), [run, tool, applyPos]);
  const [key, setKey] = useState(() => list.find((c) => c.target === initialTarget && !c.blocked)?.key);
  const chosen: Candidate | undefined = list.find((c) => c.key === key && !c.blocked);
  const groups = [...new Set(list.map((c) => c.group))];
  const focusRef = useRef<HTMLLabelElement>(null);
  useEffect(() => focusRef.current?.scrollIntoView({ block: 'center' }), []);

  const affordable = canApplyTool(run.config.interventions, applyPos);
  const result = useMemo(() => {
    if (!chosen?.effect || !affordable) return null;
    const config = addIntervention(run.config, {
      id: `${Date.now()}`, monthPos: applyPos, tool, effect: chosen.effect, label: `${TOOLS[tool].name}: ${chosen.label}`, target: chosen.target,
    });
    return { config, diff: diffRuns(run, runSimulation(config)) };
  }, [chosen, affordable, run, applyPos, tool]);
  const trimmed = run.config.interventions.filter((iv) => iv.monthPos > applyPos).length;

  useEffect(() => {
    onPreview(result?.diff.events.map((e) => e.eventId) ?? [], chosen?.target);
    return () => onPreview([]);
  }, [result, chosen?.target, onPreview]);

  const names = (ids: string[]) => ids.map((id) => run.initialState.persons[id].name).join('、');

  return (
    <Modal title={`${TOOLS[tool].icon} ${TOOLS[tool].name} — ${TOOLS[tool].hint}`} onClose={onClose} className="side">
      <fieldset className="apply-at">
        <legend>適用する時点</legend>
        {next !== null && (
          <label><input type="radio" checked={!redoMonth} onChange={() => setRedoMonth(false)} /> {monthLabel(next)} 月初</label>
        )}
        {step.monthPos >= 0 && (
          <label><input type="radio" checked={redoMonth} onChange={() => setRedoMonth(true)} /> 当月（{monthLabel(step.monthPos)}）月初からやり直す</label>
        )}
      </fieldset>
      <div className="candidates">
        {groups.map((g) => (
          <fieldset key={g}>
            <legend>{g}</legend>
            {list.filter((c) => c.group === g).map((c) => (
              <label key={c.key} ref={c.target === initialTarget ? focusRef : undefined} className={c.blocked ? 'blocked' : ''}>
                <input type="radio" name="candidate" disabled={!!c.blocked} checked={key === c.key} onChange={() => setKey(c.key)} />
                <span>{c.label}{c.blocked && <small>{c.blocked}</small>}</span>
              </label>
            ))}
          </fieldset>
        ))}
        {list.length === 0 && <p className="note">この時点で使える対象がありません</p>}
      </div>
      <section className="preview" aria-live="polite">
        <h2>確定前の影響</h2>
        {!chosen && <p className="note">対象を選んでください</p>}
        {!affordable && <p className="notice warning">この月に使える行動力がありません</p>}
        {result && (
          <ul>
            {result.diff.events.map((e) => <li key={e.eventId}>{e.title}: {OUTCOME_LABELS[e.from]} → <b>{OUTCOME_LABELS[e.to]}</b></li>)}
            {result.diff.saved.length > 0 && <li>生き残る人物: {names(result.diff.saved)}</li>}
            {result.diff.newlyDead.length > 0 && <li>命を落とす人物: {names(result.diff.newlyDead)}</li>}
            {result.diff.events.length === 0 && <li>現在の世界線では史実イベントの結果は変わりません（{chosen!.label}のみ実行し、行動力を 1 消費します）</li>}
            {result.diff.violations.map((v) => <li key={v} className="warning">⚠ {v}</li>)}
          </ul>
        )}
        {trimmed > 0 && <p className="notice warning">後の月の手入れ {trimmed} 件は新世界線では引き継がれません</p>}
        <button type="button" className="vermilion" disabled={!result}
          onClick={() => result && onCommit(result.config, `${TOOLS[tool].name}: ${chosen!.label}`, redoMonth ? applyPos - 1 : step.monthPos)}>
          この手入れを確定する
        </button>
      </section>
    </Modal>
  );
}
