import type { Incident, State } from '../src/engine/incident/index.ts';

export type Campaign = { month: number; actor: string; region: string; kind: 'invasion' | 'infiltration' };
export type Control = Record<string, { controller: string | null }>;

export function launch(i: Incident): Campaign | null {
  if (i.outcome.scheduled !== undefined || !i.region_id) return null;
  const kind = i.kind === 'invasion_launched' ? 'invasion' : i.kind === 'infiltration_started' ? 'infiltration' : null;
  if (!kind) return null;
  const actor = i.roles[kind === 'invasion' ? 'attacker' : 'actor'];
  if (typeof actor !== 'string') throw new Error('行動主体が不明');
  return { actor, month: i.month_index, region: i.region_id, kind };
}

export function firstLaunches(log: Incident[], before: (m: number) => State) {
  const seen = new Set<string>();
  const trials: Campaign[] = [];
  for (const i of log) {
    const x = launch(i);
    if (!x || before(x.month).regions[x.region].controller === x.actor) continue;
    const key = JSON.stringify([x.actor, x.region, x.kind]);
    if (!seen.has(key)) trials.push(x);
    seen.add(key);
  }
  return trials;
}

export function compareControl(x: Campaign, initial: Control, actual: Control[], skipped: Control[]) {
  if (actual.length !== skipped.length) throw new Error('比較する月数が不一致');
  const owned = (regions: Control, rid: string) => Number(regions[rid].controller === x.actor);
  const home = Object.keys(initial).filter(k => owned(initial, k));
  const count = (regions: Control) => home.reduce((n, k) => n + owned(regions, k), 0);
  let retained = 0, immediate = 0, delayed = 0;
  return actual.flatMap((a, i) => {
    const b = skipped[i];
    immediate += owned(a, x.region);
    delayed += owned(b, x.region);
    const target = immediate - delayed;
    retained += count(a) - count(b);
    return [6, 12, 36].includes(i + 1) ? [{ months: i + 1, immediate, delayed, target, retained,
      endpoint: owned(a, x.region) - owned(b, x.region) }] : [];
  });
}

/** 期間ごとの母集団を固定し、未観測の期間を0扱いしない。 */
export function summarize(rows: { horizons: ReturnType<typeof compareControl> }[]) {
  const complete = rows.filter(r => r.horizons.at(-1)?.months === 36);
  const at = [6, 12, 36].map((months, index) => {
    const values = complete.map(r => r.horizons[index]);
    return {
      months,
      gain: values.filter(h => h.target > 0).length,
      tied: values.filter(h => h.target === 0).length,
      loss: values.filter(h => h.target < 0).length,
      homeLoss: values.filter(h => h.retained < 0).length,
      tradeoff: values.filter(h => h.retained < 0 && h.target > 0).length,
      hidden: values.filter(h => h.endpoint === 0 && h.target !== 0).length,
    };
  });
  const reversed = complete.filter(({ horizons }) =>
    horizons.some(h => h.target > 0) && horizons.some(h => h.target < 0)).length;
  return { complete: complete.length, incomplete: rows.length - complete.length, at, reversed };
}
