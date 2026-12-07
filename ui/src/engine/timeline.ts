/** 単一フルランからステップ列・月末スナップショットを作る。end を切り詰めた再実行はしない。 */
import { Engine, monthIndex } from './core';
import { EVENTS, EVENT_BY_ID, INITIAL_STATE, TEMPLATES } from './pack';
import type {
  ChronicleEntry, Layer, MonthSnapshot, Outcome, SimState, SimulationRun, TimelineStep, WorldConfig,
} from './types';

export const START: [number, number] = [1560, 5];
export const END: [number, number] = [1562, 12];
export const START_INDEX = monthIndex(...START);
export const MONTHS = monthIndex(...END) - START_INDEX + 1; // 32
export const LAYERS: Layer[] = ['L0', 'L1', 'L2', 'L3'];

export const DEFAULT_CONFIG: WorldConfig = {
  worldSeed: 0, rngSeed: 0, amplitude: 0, pullbackRate: null, statOverrides: {}, interventions: [],
};

export function yearMonth(idx: number): { year: number; month: number } {
  return { year: Math.floor((idx - 1) / 12), month: ((idx - 1) % 12) + 1 };
}

export function initialStateFor(config: WorldConfig): SimState {
  const state = structuredClone(INITIAL_STATE);
  state.generic_state ??= { flags: {}, counters: {}, notes: [] };
  for (const [pid, stats] of Object.entries(config.statOverrides)) {
    if (state.persons[pid]) Object.assign(state.persons[pid].stats, stats);
  }
  return state;
}

function diffStates(before: SimState, after: SimState) {
  const regionChanges = Object.keys(after.regions)
    .filter((r) => before.regions[r].controller !== after.regions[r].controller)
    .map((r) => ({ region: r, from: before.regions[r].controller, to: after.regions[r].controller }));
  const personDeaths = Object.keys(after.persons)
    .filter((p) => before.persons[p].alive && !after.persons[p].alive);
  const successions = Object.keys(after.factions)
    .filter((f) => before.factions[f].head !== after.factions[f].head)
    .map((f) => ({ faction: f, from: before.factions[f].head, to: after.factions[f].head }));
  const key = (r: { between: string[]; kind: string }) => `${[...r.between].sort().join('|')}|${r.kind}`;
  const had = new Set(before.relations.map(key));
  const has = new Set(after.relations.map(key));
  const relationChanges = [
    ...after.relations.filter((r) => !had.has(key(r))).map((r) => ({ type: 'add' as const, ...r })),
    ...before.relations.filter((r) => !has.has(key(r))).map((r) => ({ type: 'remove' as const, ...r })),
  ];
  return { regionChanges, personDeaths, successions, relationChanges };
}

export function runSimulation(config: WorldConfig): SimulationRun {
  const initialState = initialStateFor(config);
  const steps: TimelineStep[] = [{
    stepIndex: 0, stepKind: 'initial', monthPos: -1, monthIndex: START_INDEX, year: START[0], month: START[1],
    stateBefore: initialState, state: initialState,
    regionChanges: [], personDeaths: [], successions: [], relationChanges: [],
  }];
  const months: MonthSnapshot[] = [];
  const monthEndStepIndex: number[] = [];
  let monthEntries: ChronicleEntry[] = [];

  const pushStep = (stepKind: TimelineStep['stepKind'], idx: number, state: SimState,
    entry?: ChronicleEntry, entryIndex?: number) => {
    const before = steps[steps.length - 1].state;
    steps.push({
      stepIndex: steps.length, stepKind, monthPos: idx - START_INDEX, monthIndex: idx, ...yearMonth(idx),
      entry, entryIndex, stateBefore: before, state, ...diffStates(before, state),
    });
  };

  const engine: Engine = new Engine(initialState, EVENTS, {
    worldSeed: config.worldSeed,
    rngSeed: config.rngSeed,
    amplitude: config.amplitude,
    pullbackRates: config.pullbackRate,
    genericTemplates: TEMPLATES,
    onEntry: (entry, entryIndex, idx) => {
      if (entry.kind === 'out_of_range') return;
      monthEntries.push(entry);
      pushStep(entry.kind, idx, structuredClone(engine.state), entry, entryIndex);
    },
    onMonthEnd: (idx) => {
      const state = structuredClone(engine.state);
      // 月の最終ステップは引き戻し後の状態にそろえ、MonthSnapshot と同じものを読ませる
      if (monthEntries.length === 0) pushStep('month_tick', idx, state);
      else steps[steps.length - 1].state = state;
      monthEndStepIndex.push(steps.length - 1);
      months.push({
        monthPos: idx - START_INDEX, monthIndex: idx, ...yearMonth(idx), state,
        taintedEntities: [...engine.taintedEntities].sort(),
        taintedQuantities: [...engine.taintedQuantities].sort(),
        monthEntries,
      });
      monthEntries = [];
    },
  });
  for (const iv of config.interventions) {
    const { year, month } = yearMonth(START_INDEX + iv.monthPos);
    engine.intervene(iv.effect, [year, month]);
  }
  const chronicle = engine.run(START, END);
  return {
    config, initialState, steps, months, monthEndStepIndex, chronicle,
    diagnosticsByEntry: engine.diagnosticsByIndex,
  };
}

/** 比較対象の史実ベースライン（無介入・振幅0・能力値初期） */
let cachedBaseline: SimulationRun | undefined;
export function baselineRun(): SimulationRun {
  cachedBaseline ??= runSimulation(DEFAULT_CONFIG);
  return cachedBaseline;
}

/** 現在ステップに対応する史実状態。同月内は「通過済み史実イベントの最大 order」まで反映する。 */
export function baselineStateAt(run: SimulationRun, baseline: SimulationRun, stepIndex: number): SimState {
  const step = run.steps[stepIndex];
  if (step.monthPos < 0) return baseline.initialState;
  // 月の最終ステップは当月の史実をすべて通過済み（引き戻し後の月末同士を比べる）
  if (stepIndex === run.monthEndStepIndex[step.monthPos]) return baseline.months[step.monthPos].state;
  let maxOrder = -Infinity;
  for (let i = stepIndex; i > 0 && run.steps[i].monthPos === step.monthPos; i--) {
    const e = run.steps[i].entry;
    if (e?.kind === 'event') maxOrder = Math.max(maxOrder, EVENT_BY_ID[e.event_id!].order);
  }
  let found: SimState = step.monthPos === 0 ? baseline.initialState : baseline.months[step.monthPos - 1].state;
  for (const s of baseline.steps) {
    if (s.monthPos === step.monthPos && s.entry?.kind === 'event' && EVENT_BY_ID[s.entry.event_id!].order <= maxOrder) {
      found = s.state;
    }
  }
  return found;
}

export interface EventResult {
  eventId: string;
  outcome: Outcome;
  monthIndex: number;
  entry: ChronicleEntry;
  entryIndex: number;
  stepIndex: number;
}

export function eventResults(run: SimulationRun): Record<string, EventResult> {
  const out: Record<string, EventResult> = {};
  for (const s of run.steps) {
    if (s.entry?.kind !== 'event') continue;
    out[s.entry.event_id!] = {
      eventId: s.entry.event_id!, outcome: s.entry.outcome!, monthIndex: s.monthIndex,
      entry: s.entry, entryIndex: s.entryIndex!, stepIndex: s.stepIndex,
    };
  }
  return out;
}

export interface LayerDivergence {
  layer: Layer;
  total: number;
  diverged: EventResult[];
  /** L0 連続量の史実系列との相対差（L0 以外は 0） */
  quantityDrift: number;
}

export function divergenceAt(run: SimulationRun, baseline: SimulationRun, stepIndex: number): LayerDivergence[] {
  const base = eventResults(baseline);
  const cur = eventResults(run);
  const state = run.steps[stepIndex].state;
  const baseState = baselineStateAt(run, baseline, stepIndex);
  return LAYERS.map((layer) => {
    const events = EVENTS.filter((e) => e.layer === layer);
    const diverged = events
      .map((e) => cur[e.id])
      .filter((r): r is EventResult => !!r && r.stepIndex <= stepIndex
        && (r.outcome !== 'fired' || r.monthIndex !== base[r.eventId]?.monthIndex));
    let quantityDrift = 0;
    if (layer === 'L0') {
      for (const [key, q] of Object.entries(state.quantities)) {
        if (q.layer !== 'L0') continue;
        const h = baseState.quantities[key].value;
        quantityDrift = Math.max(quantityDrift, Math.abs(q.value - h) / h);
      }
    }
    return { layer, total: events.length, diverged, quantityDrift };
  });
}
