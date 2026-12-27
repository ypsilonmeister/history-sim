import { readFileSync } from 'node:fs';
import type { predict } from './measure-learning.ts';

type Rows = ReturnType<typeof predict>;
type Run = { amplitude: number; seed: number; rows: Rows };

export function scores(rows: Rows) {
  if (!rows.length) throw new Error('観測なし');
  const mean = (fn: (row: Rows[number]) => number) => rows.reduce((s, r) => s + fn(r), 0) / rows.length;
  return {
    count: rows.length,
    wins: rows.filter(r => r.victory).length,
    occupations: rows.filter(r => r.occupied).length,
    winEstimate: mean(r => r.personalWin),
    occupationEstimate: mean(r => r.personalOccupation),
    generalOccupationEstimate: mean(r => r.generalOccupation),
    latestOnlyError: mean(r => (r.personalOccupation + (r.afterHeld ? 1 / (r.experience + 2) : 0) - Number(r.occupied)) ** 2),
    transferError: mean(r => (r.personalWin - Number(r.occupied)) ** 2),
    occupationError: mean(r => (r.personalOccupation - Number(r.occupied)) ** 2),
    generalOccupationError: mean(r => (r.generalOccupation - Number(r.occupied)) ** 2),
    winError: mean(r => (r.personalWin - Number(r.victory)) ** 2),
    generalWinError: mean(r => (r.generalWin - Number(r.victory)) ** 2),
  };
}

export function main([file]: string[]) {
  const runs: Run[] = readFileSync(file, 'utf8').trim().split('\n').map(line => JSON.parse(line));
  if (runs.length !== 21 || runs.some((r, i) => r.amplitude !== (i ? 20 : 0) || r.seed !== Math.max(0, i - 1))) {
    throw new Error('振幅0・シード0と振幅20・シード0〜19の順で指定する');
  }
  const groups: Record<string, (row: Rows[number]) => boolean> = {
    all: () => true, afterHeld: r => r.afterHeld, first: r => r.first,
  };
  for (const [group, include] of Object.entries(groups)) {
    const [baseline, ...others] = runs.map(run => scores(run.rows.filter(include)));
    const keys = Object.keys(baseline) as (keyof typeof baseline)[];
    const average = Object.fromEntries(keys.map(k => [k, others.reduce((s, r) => s + r[k], 0) / others.length]));
    console.log(JSON.stringify({ group, baseline, average,
      latestOnlyWorse: others.filter(s => s.latestOnlyError > s.occupationError).length,
      latestOnlyWorseFromSeed5: others.slice(5).filter(s => s.latestOnlyError > s.occupationError).length,
      separateBetter: others.filter(s => s.occupationError < s.transferError).length,
      personalOccupationBetter: others.filter(s => s.occupationError < s.generalOccupationError).length,
      personalWinBetter: others.filter(s => s.winError < s.generalWinError).length,
    }));
  }
}
