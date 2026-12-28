import { readFileSync, writeFileSync } from 'node:fs';
import { expect, it, vi } from 'vitest';
import { IncidentEngine, PurposeRNG } from '../src/engine/incident/index.ts';
import * as relations from '../src/engine/incident/relations.ts';
import * as processes from '../src/engine/incident/processes.ts';
import { seatForecast } from './seatForecast.ts';
import { national } from './measure-front-continuity.ts';
import { monthLabel } from '../src/engine/integration/text.ts';

type Row = { source: string; actor: string; region: string; month: string; baseline: number; held: number;
  p: { m: number; score: number; threshold: number } };

it('戦闘の後押しと同じ盤面で浸透だけを当月に始める', () => {
  const data = JSON.parse(readFileSync(process.env.FORECAST_OUTPUT!, 'utf8'));
  const input: Row[] = data.rows;
  const { run } = national({});
  const trials = input.filter(x => x.source === 'both');
  const seen = new Set(trials.map(r => JSON.stringify([r.actor, r.region])));
  for (const p of data.forecasts as (Row['p'] & Pick<Row, 'actor' | 'region'>)[]) {
    const { actor, region, m } = p;
    const k = JSON.stringify([actor, region]);
    if (seen.has(k) || m + 11 > run.last) continue;
    seen.add(k);
    trials.push({ source: 'other', month: monthLabel(m), actor, region, p, held: 0, baseline: 0 });
  }
  expect(trials.length).toBeGreaterThan(0);
  function replay({ source, actor, region, month, baseline, held, p }: Row, blockThrough = -1, omit?: { month: number; attacker: string; both?: boolean }) {
    const { m } = p;
    expect(monthLabel(m)).toBe(month);
    expect(m + 11).toBeLessThanOrEqual(run.last);
    const e = IncidentEngine.fromSnapshot(run.timeline.keyframes.get(m - 1)!);
    let seat = false, resists = false;
    const original = processes.evaluateDecisions;
    const spy = vi.spyOn(processes, 'evaluateDecisions').mockImplementationOnce((...args) => {
      const [state, cfg, , amplitude, index] = args;
      ({ seat, resists } = seatForecast(state, cfg, actor, region, index));
      const [orders, trace, goals] = original(...args);
      expect(index).toBe(m);
      expect(amplitude).toBe(0);
      expect(orders.some(i => i.kind === 'infiltration' && i.actor_id === actor)).toBe(false);
      const [alt] = original(state, { ...cfg, INFILTRATION_THRESHOLD: p.score }, new PurposeRNG(0),
        0, m, undefined, undefined, undefined, args[8]);
      const added = alt.filter(i => i.kind === 'infiltration' && i.actor_id === actor && i.target_region === region);
      expect(added).toHaveLength(1);
      return [[...orders, ...added], trace, goals];
    });
    try {
      e.stepMonth(m);
      expect(spy).toHaveBeenCalledTimes(1);
    } finally { spy.mockRestore(); }
    const skipped: number[] = [];
    let direct = 0, control = 0;
    for (let j = m; j <= m + 11; j++) {
      if (j > m && (j <= blockThrough || j === omit?.month)) {
        const filter = vi.spyOn(processes, 'evaluateDecisions').mockImplementationOnce((...args) => {
          const [orders, trace, goals] = original(...args);
          const rest = orders.filter(i => !((!i.kind || i.kind === 'invasion') && i.target_region === region
            && (i.attacker_id === (omit?.attacker ?? actor) || (omit?.both && i.attacker_id === actor))));
          if (rest.length < orders.length) skipped.push(j);
          return [rest, trace, goals];
        });
        try { e.stepMonth(j); } finally { filter.mockRestore(); }
      } else if (j > m) e.stepMonth(j);
      direct += Number(e.state.regions[region].controller === actor);
      control += Number(run.seriesStates[j].regions[region].controller === actor);
    }
    if (source === 'both') expect(control).toBe(baseline);
    const log = e.chronicle.filter(i => i.month_index >= m && i.region_id === region);
    const id = log.find(i => i.month_index === m && i.kind === 'infiltration_started' && i.roles.actor === actor)?.outcome.infiltration_id;
    const events = id ? log.filter(i => i.outcome.infiltration_id === id).map(i => i.kind) : [];
    const changes = log.filter(i => i.kind === 'control_changed').map(i => [monthLabel(i.month_index), i.roles.attacker]);
    const completion = log.find(i => i.kind === 'infiltration_completed' && id && i.outcome.infiltration_id === id)?.month_index;
    const battles = log.filter(i => i.kind === 'battle').map(i => [monthLabel(i.month_index), i.roles.attacker,
      i.roles.defender, i.outcome.battle_outcome, i.outcome.objective_outcome]);
    const third = log.find(i => completion && i.month_index < completion && i.kind === 'battle'
      && i.roles.attacker !== actor && i.outcome.objective_outcome === 'occupied');
    const order = third && log.find(i => i.kind === 'invasion_launched' && i.campaign_id === third.campaign_id);
    const occupation = order && typeof order.roles.attacker === 'string'
      ? { month: order.month_index, attacker: order.roles.attacker } : undefined;
    return { occupation, completion, battles, skipped: skipped.map(monthLabel), source, seat, resists, actor, region, month, baseline: control, held: source === 'both' ? held : null, direct, events, changes };
  }
  const rows = trials.map(t => {
    const r = replay(t);
    const without = r.resists && r.completion ? replay(t, r.completion) : undefined;
    if (!without) return r;
    const noThird = r.occupation ? replay(t, -1, r.occupation) : undefined;
    const noOccupation = r.occupation ? replay(t, -1, { ...r.occupation, both: true }) : undefined;
    const record = relations.recordSeatWin;
    const suppressed: string[] = [];
    const spy = vi.spyOn(relations, 'recordSeatWin').mockImplementation((ctx, actor, other, region) => {
      if (actor === t.actor && region === t.region && ctx.month_index <= r.completion!
          && relations.seatOf(ctx.state.factions[other]) === region) {
        suppressed.push(monthLabel(ctx.month_index));
      } else record(ctx, actor, other, region);
    });
    try {
      const noRecord = replay(t);
      const marks = [...suppressed];
      const neither = noRecord.occupation ? replay(t, -1, noRecord.occupation) : undefined;
      if (neither) expect(neither.skipped).toHaveLength(1);
      const noOccupationOrWin = r.occupation ? replay(t, -1, { ...r.occupation, both: true }) : undefined;
      return { ...r, without, noRecord, suppressed: marks, neither, noThird, noOccupation, noOccupationOrWin };
    } finally { spy.mockRestore(); }
  });
  writeFileSync(process.env.DIRECT_OUTPUT!, JSON.stringify(rows));
}, 300000);
