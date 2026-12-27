import { readFileSync, writeFileSync } from 'node:fs';
import { it, expect, vi } from 'vitest';
import { IncidentEngine, PurposeRNG, type AnyIntent } from '../src/engine/incident/index.ts';
import * as processes from '../src/engine/incident/processes.ts';
import type { DecisionProbeEvent } from '../src/engine/incident/probes.ts';
import { monthLabel } from '../src/engine/integration/text.ts';
import { national } from './measure-front-continuity.ts';

type Change = { month: string; actor: string; points: number; after: string[] };
type Reading = { garrison: number; devastation: number };
type Mode = 'once' | 'until' | 'insert';
const actor = 'miyoshi', rid = 'kawachi';
const relevant = (i: AnyIntent) => i.kind === 'infiltration' && i.actor_id === actor;

it('河内の浸透の開始と取得を分ける', () => {
  const { run } = national({});
  const months = new Map([...run.timeline.keyframes.keys()].map(m => [monthLabel(m), m]));
  const [base] = JSON.parse(readFileSync(process.env.CONFIDENCE_OUTPUT!, 'utf8'));
  expect([base.comparison, base.sign]).toEqual([0, 0]);
  const cases = (base.changes as Change[]).filter(x => x.actor === actor && x.points > 0 && x.after.includes('attack/' + rid));
  expect(cases).toHaveLength(5);
  const rows = cases.map(x => {
    const start = months.get(x.month)!;
    const control = new Map<number, Reading>();
    let controlStart = Infinity;
    const early = new Map<number, AnyIntent>();
    const play = (extra: boolean, mode?: Mode) => {
      const edits: string[] = [];
      const engine = IncidentEngine.fromSnapshot(run.timeline.keyframes.get(start - 1)!);
      const decisions: object[] = [];
      let held = 0;
      if (extra) engine.ctx.invasionScore = c => c.attacker === actor && engine.state.regions[c.target].controller !== actor ? x.points : 0;
      const decide = processes.evaluateDecisions;
      const spy = vi.spyOn(processes, 'evaluateDecisions').mockImplementation((...args) => {
        const [state, cfg, , amp, m] = args;
        const region = state.regions[rid];
        const { garrison, devastation } = region;
        if (!extra && !mode) control.set(m, { garrison, devastation });
        const actual: DecisionProbeEvent[] = [];
        args[9] = i => { if (i.actor === actor && i.kind === 'infiltration') actual.push(i); };
        const [orders, trace, goals] = decide(...args);
        if (!extra && !mode && orders.some(relevant)) controlStart = Math.min(controlStart, m);
        const ref = control.get(m)!;
        let result = orders;
        const swaps = [];
        if (extra && m > start && m < start + 12 && (garrison !== ref.garrison || devastation !== ref.devastation)) {
          for (const field of ['garrison', 'devastation', 'both'] as const) {
            const r = { ...region, ...(field === 'both' ? ref : { [field]: ref[field] }) };
            const snapshot = { ...state, regions: { ...state.regions, [rid]: r } };
            const events: DecisionProbeEvent[] = [];
            const [alt] = decide(snapshot, cfg, new PurposeRNG(0), amp, m, undefined, undefined, undefined, args[8],
              i => { if (i.actor === actor && i.kind === 'infiltration') events.push(i); });
            swaps.push({ field, event: events[0] });
            if (field === 'both' && m < controlStart && orders.some(relevant) && !alt.some(relevant)
              && (!mode || mode === 'until' || (mode === 'once' && !edits.length))) {
              const other = alt.filter(relevant);
              expect(other).toHaveLength(0);
              expect(orders.filter(relevant)).toHaveLength(1);
              const intent = orders.find(relevant)!;
              expect(intent).toMatchObject({ target_region: rid });
              if (!mode) early.set(m, structuredClone(intent));
              else {
                edits.push(monthLabel(m));
                result = orders.filter(i => !relevant(i));
              }
            }
          }
        }
        if (mode === 'insert' && early.has(m)) {
          expect(orders.some(relevant)).toBe(false);
          edits.push(monthLabel(m));
          result = [...orders, structuredClone(early.get(m)!)];
        }
        decisions.push({ m, month: monthLabel(m), garrison, devastation, event: actual[0], swaps });
        return [result, trace, goals];
      });
      try {
        for (let m = start; m < start + 12; m++) {
          engine.stepMonth(m);
          engine.ctx.invasionScore = undefined;
          if (!extra && !edits.length) expect(engine.state).toEqual(run.timeline.keyframes.get(m)!.state);
          held += Number(engine.state.regions[rid].controller === actor);
        }
        expect(spy).toHaveBeenCalledTimes(12);
      } finally { spy.mockRestore(); }
      const events = engine.chronicle.filter(i => i.month_index >= start && i.region_id === rid)
        .map(i => ({ month: monthLabel(i.month_index), kind: i.kind, roles: i.roles, outcome: i.outcome }));
      if (mode) expect(edits.length).toBeGreaterThan(0);
      return { decisions, events, held, edits };
    };
    const baseline = play(false), added = play(true);
    expect(early.size).toBeLessThanOrEqual(1);
    const checks = early.size ? { once: play(true, 'once'), until: play(true, 'until'), insert: play(false, 'insert') } : {};
    return { start: x.month, baseline, added, ...checks };
  });
  writeFileSync(process.env.KAWACHI_OUTPUT!, JSON.stringify(rows));
}, 180000);
