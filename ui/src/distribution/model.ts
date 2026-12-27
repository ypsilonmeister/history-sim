import type { IncidentSettings } from '../state/specimens';
import type { State } from '../engine/incident';

export const MAX_SAMPLES = 20;
export interface Plan {
  first: number; count: number; amplitude: number; person: string; region: string;
}
export interface Job {
  world: State; plan: Plan; settings: Pick<IncidentSettings, 'interventions' | 'configOverrides'>;
}
export type Outcome = { alive: boolean; control: string | null; map: string };
export interface Series {
  alive: number; maps: number; control: Array<[string | null, number]>;
}
export interface Summary {
  valid: number; attempted: number; baseline: Series; edited: Series;
  differentMaps: number; errors: { seed: number; side: string; detail: string }[];
}
export type Update = { kind: 'progress'; attempted: number } | { kind: 'done'; result: Summary } | { kind: 'error'; detail: string };

export function validPlan(p: Plan): boolean {
  return Number.isSafeInteger(p.first) && p.first >= 0 && Number.isInteger(p.count) && p.count >= 1 &&
    p.count <= MAX_SAMPLES && Number.isSafeInteger(p.first + (p.count - 1)) &&
    Number.isInteger(p.amplitude) && p.amplitude >= 0 && p.amplitude <= 500 && (p.amplitude !== 0 || p.count === 1);
}

export function measure(state: State, plan: Plan): Outcome {
  // 比較は表示名・列挙順ではなく ID と地域→期末支配者の組で行う。
  const map = Object.keys(state.regions).sort().map(id => [id, state.regions[id].controller]);
  return { alive: state.persons[plan.person].alive, control: state.regions[plan.region].controller, map: JSON.stringify(map) };
}

function series(outcomes: Outcome[]): Series {
  const counts = new Map<string | null, number>();
  for (const x of outcomes) counts.set(x.control, (counts.get(x.control) ?? 0) + 1);
  return { alive: outcomes.filter(x => x.alive).length, maps: new Set(outcomes.map(x => x.map)).size, control: [...counts] };
}

/** 一方が失敗した組は両側から除く。無介入の再測定を「別の標本」と数えない。 */
export function sample(plan: Plan, paired: boolean, run: (seed: number, edited: boolean) => Outcome,
  progress: (attempted: number) => void): Summary {
  if (!validPlan(plan)) throw Error('シード範囲または振幅が指定範囲外です');
  const before: Outcome[] = [], after: Outcome[] = [], errors: Summary['errors'] = [];
  for (let i = 0; i < plan.count; i++) {
    const seed = plan.first + i;
    let side = '無介入';
    try {
      const base = run(seed, false);
      side = '手入れあり';
      const edited = paired ? run(seed, true) : base;
      before.push(base); after.push(edited);
    } catch (e) { errors.push({ seed, side, detail: e instanceof Error ? e.message : String(e) }); }
    progress(i + 1);
  }
  return { valid: before.length, attempted: plan.count, baseline: series(before), edited: series(after),
    differentMaps: before.filter((b, i) => b.map !== after[i].map).length, errors };
}
