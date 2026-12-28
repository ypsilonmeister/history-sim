import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { monthLabel } from '../src/engine/integration/text.ts';
import { monthIndex } from '../src/engine/incident/lineage.ts';
import type { RetargetRun } from './measure-retarget.ts';

type Trial = RetargetRun['rows'][number];
type Totals = Pick<Trial['continued'], 'held' | 'all' | 'busy' | 'defended'>;
type Observation = Pick<Trial, 'months' | 'restart' | 'reuse' | 'outcome' | 'region' | 'holder'> &
  { continued: Totals; stopped: Totals };

export function compare(rows: Observation[]) {
  const full = rows.filter(r => r.months === 12);
  const metric = (key: keyof Totals, group = full) => {
    const d = group.map(r => r.continued[key] - r.stopped[key]);
    return { more: d.filter(x => x > 0).length, same: d.filter(x => x === 0).length,
      less: d.filter(x => x < 0).length, difference: d.reduce((a, b) => a + b, 0) };
  };
  const outcomes: Record<string, number> = {};
  for (const r of full) outcomes[r.outcome] = (outcomes[r.outcome] ?? 0) + 1;
  return { complete: full.length, short: rows.length - full.length, outcomes,
    target: metric('held'), territory: metric('all'), busy: metric('busy'),
    defender: metric('defended', full.filter(r => r.holder !== null)),
    restartImmediately: full.filter(r => r.restart === 1).length,
    restartLater: full.filter(r => r.restart !== null && r.restart > 1).length,
    reuseHere: full.filter(r => r.reuse?.region === r.region).length,
    reuseElsewhere: full.filter(r => r.reuse && r.reuse.region !== r.region).length };
}

type Checks = Pick<RetargetRun['base'], 'passed' | 'trace' | 'facts'>;

export function changes(base: Checks, variant: Checks) {
  return (['passed', 'trace', 'facts'] as const).flatMap(field => {
    const lost = base[field].filter(id => !variant[field].includes(id));
    const gained = variant[field].filter(id => !base[field].includes(id));
    return lost.length || gained.length ? [{ field, lost, gained }] : [];
  });
}

// 月末に持った最初の連続期間。途中で観測を終えた場合、喪失までの月数は確定しない。
export function firstHold(actor: string, month: string, owners: (string | null)[],
  transfers: Pick<Trial['continued']['transfers'][number], 'month' | 'to' | 'via'>[]) {
  const first = owners.indexOf(actor);
  if (first < 0) return null;
  const loss = owners.findIndex((owner, j) => j > first && owner !== actor);
  const [year, m] = month.split('-').map(Number);
  const at = (j: number) => {
    const date = monthLabel(monthIndex(year, m) + j + 1);
    const change = transfers.filter(t => t.month === date).at(-1);
    assert(change && change.to === owners[j]);
    return change;
  };
  return { acquired: at(first), lost: loss < 0 ? null : at(loss), months: (loss < 0 ? owners.length : loss) - first };
}

function holdings(rows: Trial[], side: 'continued' | 'stopped') {
  const windows = rows.filter(r => r.months === 12).map(r => {
    const { owners, transfers } = r[side];
    return firstHold(r.actor, r.month, owners, transfers);
  });
  const held = windows.filter(w => w !== null);
  return { acquired: held.length, byCampaign: held.filter(w => w.acquired.via === 'campaign').length,
    lost: held.filter(w => w.lost).length, lostByCampaign: held.filter(w => w.lost?.via === 'campaign').length,
    lostAfterTwo: held.filter(w => w.months === 2 && w.lost).length };
}

function group(runs: RetargetRun[]) {
  const rows = runs.flatMap(r => r.rows);
  const north = rows.filter(r => r.region === 'omi_north');
  return {
    firstHold: { all: { continued: holdings(rows, 'continued'), stopped: holdings(rows, 'stopped') },
      north: { continued: holdings(north, 'continued'), stopped: holdings(north, 'stopped') } },
    north: compare(north),
    events: runs.reduce((n, r) => n + r.events, 0), decisions: runs.reduce((n, r) => n + r.decisions, 0),
    trials: compare(rows), outsideNorth: compare(rows.filter(r => r.region !== 'omi_north')),
    bySeed: runs.map(r => ({ seed: r.seed, cuts: r.all.stopped.length, changes: changes(r.base, r.all) })),
  };
}

export function main(files: string[]) {
  const runs: RetargetRun[] = files.flatMap(f => readFileSync(f, 'utf8').trim().split('\n').map(line => JSON.parse(line)));
  const base = runs.filter(r => r.amplitude === 0);
  const spread = runs.filter(r => r.amplitude === 20).sort((a, b) => a.seed - b.seed);
  assert(runs.length === 21 && base.length === 1 && base[0].seed === 0 && spread.length === 20
    && spread.every((r, i) => r.seed === i), '振幅0を1件、振幅20をシード0〜19で指定する');
  const singles = base[0].singles.map(r => ({ stopped: r.stopped, changes: changes(base[0].base, r) }));
  console.log(JSON.stringify({ base: group(base), singles, spread: group(spread) }, null, 2));
}
