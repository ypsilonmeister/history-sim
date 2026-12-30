/** monthlyWarEffects.test.ts の結果を月別・戦線別に集計する。 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { Fight } from './retryHistory.ts';

type Force = { mobile: number; total: number; exhaustion: number; overlord: string | null };
type Observation = {
  attacker: Force; defender: Force; relation: string | null;
  held: number; counter: number; elsewhere: number; repeat: number;
};
type Replay = { values: Observation[] };
type Row = { x: Fight; actual: Observation[]; skipped: Replay; once: Replay; none: Replay };

function stats(xs: number[]) {
  const sorted = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(xs.length / 2);
  return {
    mean: xs.reduce((a, b) => a + b, 0) / xs.length,
    median: (sorted[mid] + sorted[Math.floor((xs.length - 1) / 2)]) / 2,
    less: xs.filter(x => x < 0).length, more: xs.filter(x => x > 0).length,
  };
}

function summarize(rows: Row[], isolated: boolean, months: number) {
  const pairs = rows.map(r => isolated ? [r.once.values, r.none.values] : [r.actual, r.skipped.values]);
  const series = Array.from({ length: months }, (_, i) => {
    const diff = (read: (v: Observation) => number, cumulative = false) => stats(pairs.map(([a, b]) => {
      let delta = 0;
      for (let j = cumulative ? 0 : i; j <= i; j++) delta += read(a[j]) - read(b[j]);
      return delta;
    }));
    return {
      offset: i,
      attackerMobile: diff(v => v.attacker.mobile), defenderMobile: diff(v => v.defender.mobile),
      attackerTotal: diff(v => v.attacker.total), defenderTotal: diff(v => v.defender.total),
      attackerExhaustion: diff(v => v.attacker.exhaustion), defenderExhaustion: diff(v => v.defender.exhaustion),
      attackerMobileMonths: diff(v => v.attacker.mobile, true),
      defenderMobileMonths: diff(v => v.defender.mobile, true),
      counter: diff(v => v.counter, true), elsewhere: diff(v => v.elsewhere, true),
      heldMonths: diff(v => v.held, true),
      diplomacy: pairs.filter(([a, b]) => a[i].relation !== b[i].relation
        || a[i].attacker.overlord !== b[i].attacker.overlord || a[i].defender.overlord !== b[i].defender.overlord).length,
    };
  });
  return { count: rows.length, series };
}

export function main([file]: string[]) {
  const { rows, months }: { rows: Row[]; months: number } = JSON.parse(readFileSync(file, 'utf8'));
  assert(rows.length > 0 && months > 0);
  const groups = new Map<string, Row[]>();
  for (const row of rows) {
    for (const v of [row.actual, row.skipped.values, row.once.values, row.none.values]) assert.equal(v.length, months);
    const k = JSON.stringify([row.x.actor, row.x.region, row.x.defender]);
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k)!.push(row);
  }
  const both = (xs: Row[]) => ({
    free: summarize(xs, false, months), isolated: summarize(xs, true, months),
  });
  console.log(JSON.stringify({ all: both(rows), fronts: [...groups.values()].map(xs => {
    const { actor, region, defender } = xs[0].x;
    return { actor, region, defender, ...both(xs) };
  }) }));
}
