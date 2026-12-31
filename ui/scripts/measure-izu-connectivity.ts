/**
 * #421 伊豆・相模の後方合力と上総の月末支配を分けて観察する（盤面の変更はメモリ内の対照のみ）。
 *
 * cd ui
 * node scripts/run-ts.mjs scripts/measure-izu-connectivity.ts
 * node scripts/run-ts.mjs scripts/measure-izu-connectivity.ts full,cutSagami,trailSagami 20:0,20:7,20:19
 * 引数は「対照名のCSV」「振幅:seedのCSV」「層C (1/0)」。層Aは0固定。各走行をJSON一行で返す。
 * months は北条が上総を支配した月末の数。徴発数の合計は延べ動員数で、別人の数ではない。
 * cut* / trail / pass は実際の国境・道路についての認定ではない。rearOff だけは全国一律の対照。
 */
import { readFileSync } from 'node:fs';
import { worlds } from '../src/data/worlds.ts';
import { IncidentConfig, type State } from '../src/engine/incident/index.ts';
import { isFriendly } from '../src/engine/incident/state.ts';
import { runWithNaming } from '../src/engine/integration/runner.ts';
import { assignTargets } from '../src/engine/integration/trace.ts';
import { checkReferenceFacts } from '../src/engine/integration/referenceFacts.ts';
import { observe } from '../src/spine/observe.ts';
import { score } from '../src/spine/score.ts';

const variants = ['full', 'cutSagami', 'cutSuruga', 'cutBoth', 'zeroArmy', 'halfInput', 'zeroInput',
  'passSagami', 'trailSagami', 'redistribute', 'rearOff'] as const;
type Variant = typeof variants[number];
const inputs = ['kokudaka', 'population', 'supply_stock', 'garrison', 'mobilizable_troops'] as const;

function asVariant(name: string): Variant {
  if (!variants.some(v => v === name)) throw new Error('unknown variant: ' + name);
  return name as Variant;
}
const ym = (m: number) => Math.floor((m - 1) / 12) + '-' + String((m - 1) % 12 + 1).padStart(2, '0');

function boardFor(base: State, variant: Variant): State {
  const w = structuredClone(base), izu = w.regions.izu, sagami = w.regions.sagami;
  const cut = variant === 'cutBoth' ? ['sagami', 'suruga'] : variant === 'cutSagami' ? ['sagami']
    : variant === 'cutSuruga' ? ['suruga'] : [];
  for (const n of cut) {
    w.regions[n].neighbors = w.regions[n].neighbors.filter(x => x !== 'izu');
    izu.neighbors = izu.neighbors.filter(x => x !== n);
  }
  if (variant === 'zeroArmy') izu.garrison = izu.mobilizable_troops = 0;
  if (variant === 'halfInput' || variant === 'zeroInput') {
    for (const f of inputs) izu[f] = variant === 'halfInput' ? Math.floor(izu[f] / 2) : 0;
  }
  if (variant === 'passSagami' || variant === 'trailSagami') {
    const crossing = variant === 'passSagami' ? 'pass' : { obstacle: 'none', route: 'trail' } as const;
    (izu.crossings ??= {}).sagami = crossing;
    (sagami.crossings ??= {}).izu = crossing;
  }
  // 伊豆を除いた時の北条の初期合計に合わせる。石高の史料参照値 (appraised_kokudaka) は不変。
  if (variant === 'redistribute') {
    for (const f of inputs) {
      sagami[f] -= izu[f];
      if (sagami[f] < 0) throw new Error('negative Sagami input: ' + f);
    }
  }
  return w;
}

/** 既存エンジンの [source ID, troops] のみを厳密に認める。ID部分一致を数えない。 */
function pairs(value: unknown): [string, number][] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || !value.every(v => Array.isArray(v) && v.length === 2
      && typeof v[0] === 'string' && Number.isInteger(v[1]) && v[1] >= 0)) throw new Error('invalid troop sources');
  return value as [string, number][];
}
const izuAmount = (alloc: [string, number][]) => alloc.reduce((s, [id, n]) => s + (id === 'izu' ? n : 0), 0);

export async function main(args: string[]) {
  const [names = variants.join(','), cases = '0:0', flag = '1'] = args;
  if (args.length > 3 || !['0','1'].includes(flag)) throw new Error('expected: [variants] [amplitude:seed,...] [C: 1 or 0]');
  const selected = names.split(',').map(asVariant);
  const base = JSON.parse(readFileSync(new URL('../../data/national/world_1560.json', import.meta.url), 'utf8')) as State;
  const def = worlds().national_1560;
  for (const field of cases.split(',')) {
    if (!/^\d+:\d+$/.test(field)) throw new Error('expected amplitude:seed, got ' + field);
    const [amp, seed] = field.split(':').map(Number);
    for (const variant of selected) {
      // 相模発・上総行きの出兵時点で、伊豆が駿河を友好方面として扱える状況かを観測するだけ。
      const departures: {ym: string; suruga: string | null; friendly: boolean; izuLevy: number}[] = [];
      const w = boardFor(base, variant);
      const config = new IncidentConfig({ PROVISIONAL_VACANCY_CLOSED: Number(flag), ROUTE_PASSAGE_ENABLED: 0,
        ...(variant === 'rearOff' ? { REAR_LEVY_ENABLED: 0 } : {}) });
      const r = runWithNaming(w, { worldSeed: seed, amplitude: amp, captureEveryMonth: true, registry: def.registry,
        config, configureEngine(engine) {
          engine.ctx.invasionProbe = (event, state) => {
            if (event.kind !== 'launch') return;
            const i = event.record;
            if (i.roles.attacker !== 'hojo' || i.pre_state_ref.origin !== 'sagami' || i.region_id !== 'kazusa') return;
            const suruga = state.regions.suruga.occupier ?? state.regions.suruga.controller;
            departures.push({ ym: ym(i.month_index), suruga,
              friendly: suruga !== null && (suruga === 'hojo' || isFriendly(state, 'hojo', suruga)),
              izuLevy: izuAmount(pairs(i.outcome.rear_levy)) });
          };
        } });
      const facts = checkReferenceFacts(r.chronicle, def.reference, m => r.timeline.getStateAtMonth(m));
      const s = score(observe(r, assignTargets(r, def.traceTargets), facts, def.traceTargets));
      const intervals: [string, string | null][] = [];
      let last: string | null | undefined, months = 0;
      for (let m = r.first; m <= r.last; m++) {
        const owner = r.seriesStates[m].regions.kazusa.controller;
        if (owner === 'hojo') months++;
        if (owner !== last) intervals.push([ym(m), owner]);
        last = owner;
      }
      const levies = r.chronicle.filter(i => i.kind === 'invasion_launched').flatMap(i => {
        const levy = pairs(i.outcome.rear_levy);
        return izuAmount(levy) > 0 ? [{ ym: ym(i.month_index), k: i.kind, t: i.region_id,
          origin: i.pre_state_ref.origin, troops: i.outcome.troops, levy }] : [];
      });
      const relief = r.chronicle.filter(i => izuAmount(pairs(i.pre_state_ref.defense_relief)) > 0).length;
      console.log(JSON.stringify({ variant, amp, seed, flag, summary: s.summary,
        pass: s.rows.filter(x => x.status === '合格（発生）').map(x => x.id), months, intervals,
        levies, relief, departures, chron: r.chronicle.length }));
    }
  }
}
