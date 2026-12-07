/** 確定前の影響プレビュー。内部確率の数値は出さず、段階表現にする。 */
import { EVENTS, EVENT_BY_ID } from './pack';
import { eventResults, initialStateFor, runSimulation } from './timeline';
import { relationViolations, violationText } from './tools';
import type { Outcome, SimulationRun, StatKey, Stats, WorldConfig } from './types';
import { OUTCOME_LABELS, STAT_LABELS } from '../data/metadata';

export interface OutcomeChange { eventId: string; title: string; from: Outcome; to: Outcome }

export interface RunDiff {
  events: OutcomeChange[];
  /** 変化後に死亡する／生き残る人物 */
  newlyDead: string[];
  saved: string[];
  violations: string[];
}

export function diffRuns(before: SimulationRun, after: SimulationRun): RunDiff {
  const a = eventResults(before);
  const b = eventResults(after);
  const events = EVENTS
    .filter((e) => a[e.id] && b[e.id] && a[e.id].outcome !== b[e.id].outcome)
    .map((e) => ({ eventId: e.id, title: e.title, from: a[e.id].outcome, to: b[e.id].outcome }));
  const endA = before.months[before.months.length - 1].state.persons;
  const endB = after.months[after.months.length - 1].state.persons;
  const known = new Set(relationViolations(before).map(violationText));
  return {
    events,
    newlyDead: Object.keys(endA).filter((p) => endA[p].alive && !endB[p].alive),
    saved: Object.keys(endA).filter((p) => !endA[p].alive && endB[p].alive),
    violations: relationViolations(after).map(violationText).filter((t) => !known.has(t)),
  };
}

export interface StatRef { person: string; stat: StatKey; gte: number; eventId: string; title: string }

export const STAT_REFS: StatRef[] = EVENTS.flatMap((e) =>
  e.preconditions.flatMap((c) => (c.type === 'stat'
    ? [{ person: c.person, stat: c.stat, gte: c.gte, eventId: e.id, title: e.title }]
    : [])));

export const statRefsFor = (person: string, stat: StatKey) =>
  STAT_REFS.filter((r) => r.person === person && r.stat === stat);

export function withStats(config: WorldConfig, person: string, draft: Stats): WorldConfig {
  const base = initialStateFor({ ...config, statOverrides: {} }).persons[person].stats;
  const changed = Object.fromEntries(
    (Object.keys(draft) as StatKey[]).filter((k) => draft[k] !== base[k]).map((k) => [k, draft[k]]),
  );
  const statOverrides = { ...config.statOverrides };
  if (Object.keys(changed).length) statOverrides[person] = changed;
  else delete statOverrides[person];
  return { ...config, statOverrides };
}

export interface Crossing extends StatRef { direction: 'below' | 'above'; message: string }

export interface StatPreview {
  crossings: Crossing[];
  diff: RunDiff;
  zeroAmplitude: boolean;
  next: WorldConfig;
}

export function previewStats(run: SimulationRun, person: string, draft: Stats): StatPreview {
  const config = run.config;
  const current = run.initialState.persons[person].stats;
  const next = withStats(config, person, draft);
  const diff = diffRuns(run, runSimulation(next));
  const zeroAmplitude = config.amplitude === 0;
  const crossings = STAT_REFS
    .filter((r) => r.person === person && (current[r.stat] >= r.gte) !== (draft[r.stat] >= r.gte))
    .map((r): Crossing => {
      const direction = draft[r.stat] >= r.gte ? 'above' : 'below';
      const change = diff.events.find((c) => c.eventId === r.eventId);
      let message: string;
      if (zeroAmplitude) {
        message = '前提閾値を跨ぎましたが、ゆらぎ 0 のため結果は変わりません（ゆらぎを上げると影響します）';
      } else if (change) {
        message = `この世界線では結果が変化する見込み（${EVENT_BY_ID[r.eventId].title}: ${OUTCOME_LABELS[change.from]} → ${OUTCOME_LABELS[change.to]}）`;
      } else if (direction === 'below') {
        message = '前提閾値を下回ります：揺らぎ時に反転しやすくなります（現シードでは結果不変）';
      } else {
        message = '前提閾値を満たします：史実どおり発火しやすくなります';
      }
      return { ...r, direction, message: `${STAT_LABELS[r.stat]} ${r.gte}: ${message}` };
    });
  return { crossings, diff, zeroAmplitude, next };
}
