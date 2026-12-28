import { writeFileSync } from 'node:fs';
import { it, expect, vi } from 'vitest';
import { national } from './measure-front-continuity.ts';
import { launch } from './horizon.ts';
import * as processes from '../src/engine/incident/processes.ts';
import { PurposeRNG, type AnyIntent } from '../src/engine/incident/index.ts';
import { effectiveAuthority, freeCommanders, isActiveInfiltrationAgent, invasionDecisionMaker } from '../src/engine/incident/state.ts';
import { monthLabel } from '../src/engine/integration/text.ts';

function orders(list: AnyIntent[], actor: string) {
  const out: string[] = [];
  for (const i of list) {
    if ((!i.kind || i.kind === 'invasion') && i.attacker_id === actor) out.push('attack/' + i.target_region);
    if (i.kind === 'infiltration' && i.actor_id === actor) out.push('infiltration/' + i.target_region);
    if (i.kind === 'intrigue' && i.actor_id === actor) out.push('intrigue/' + i.target_id);
    if (i.kind === 'alliance' && i.proposer_id === actor) out.push('alliance/' + i.target_id);
  }
  return out.sort();
}

function play(comparison: number, sign: number) {
  const original = processes.evaluateDecisions;
  const spy = vi.spyOn(processes, 'evaluateDecisions');
  const changes: object[] = [];
  const seen = new Set<string>();
  const campaigns = new Map<string, string>();
  const memory = new Map<string, { n: number; held: boolean; region: string }>();
  let index = 0;
  const exposed = new Set<string>();
  const key = (a: string, c: string) => JSON.stringify([a, c]);
  try {
    const { run, report, facts, assignments } = national({ MEANS_COMPARISON_ENABLED: comparison }, e => {
      let control: Record<string, string | null> = {};
      spy.mockImplementation((...args) => {
        const [state, cfg, , amp, m] = args;
        if (amp || args[5]) throw new Error('条件外');
        while (index < e.chronicle.length && e.chronicle[index].month_index < m) {
          const i = e.chronicle[index++];
          const x = launch(i);
          if (x?.kind === 'invasion' && control[x.region] !== x.actor) {
            if (!i.campaign_id || typeof i.roles.attacker_commander !== 'string') throw new Error(i.incident_id);
            campaigns.set(i.campaign_id, key(x.actor, i.roles.attacker_commander));
          }
          if (i.kind !== 'battle' || !i.campaign_id) continue;
          const id = campaigns.get(i.campaign_id);
          if (!id) continue;
          campaigns.delete(i.campaign_id);
          memory.set(id, { n: (memory.get(id)?.n ?? 0) + 1, held: i.outcome.objective_outcome === 'failed_garrison_held', region: i.region_id! });
        }
        control = Object.fromEntries(Object.entries(state.regions).map(([r,v]) => [r,v.controller]));
        const touched = new Map<string, { commander: string; points: number; previous: string }>();
        const adjust = (d: number): NonNullable<typeof args[5]> => c => {
          const a = c.attacker;
          if (control[c.target] === a) return 0;
          const h = invasionDecisionMaker(state, a)!;
          const commander = state.persons[h].active_campaign_id !== null
            || (effectiveAuthority(state, a) !== null && isActiveInfiltrationAgent(state, h)) ? freeCommanders(state, a)[0] : h;
          const last = memory.get(key(a, commander));
          if (!last?.held) return 0;
          const points = d * Math.round(50 / (last.n + 2));
          if (points) {
            touched.set(a, { commander, points, previous: last.region });
            exposed.add(key(a, String(m)));
          }
          return points;
        };
        args[5] = adjust(sign);
        const standard = original(...args);
        if (sign === 0) for (const d of [-1, 1]) {
          touched.clear();
          const [alt] = original(state, cfg, new PurposeRNG(0), 0, m, adjust(d), undefined, undefined, args[8]);
          for (const [actor, effect] of touched) {
            for (const i of [...standard[0], ...alt]) if ((!i.kind || i.kind === 'invasion') && i.attacker_id === actor) {
              expect(i.commander_id).toBe(effect.commander);
            }
            const before = orders(standard[0], actor), after = orders(alt, actor);
            if (JSON.stringify(before) !== JSON.stringify(after)) changes.push({ month: monthLabel(m), actor, ...effect, before, after });
          }
        }
        seen.add(String(m));
        return standard;
      });
    });
    expect(run.invariantViolations).toEqual([]);
    expect(seen.size).toBe(run.last - run.first + 1);
    return { comparison, sign, exposed: exposed.size, changes, summary: report.summary,
      passed: Object.keys(report.statuses).filter(k => report.statuses[k] === '合格（発生）'),
      trace: Object.keys(assignments).filter(k => assignments[k].passed), facts: Object.keys(facts).filter(k => facts[k]),
      launches: run.chronicle.filter(i => launch(i)?.kind === 'invasion').length };
  } finally { spy.mockRestore(); }
}

it('同じ盤面での命令と通期の合格項目を分ける', () => {
  const all = [];
  for (const mode of [0, 1]) for (const sign of [0, 1, -1]) {
    all.push(play(mode, sign));
    writeFileSync(process.env.CONFIDENCE_OUTPUT!, JSON.stringify(all, null, 2));
  }
}, 600000);
