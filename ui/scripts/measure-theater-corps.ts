/** 継続的な方面軍（Issue #32）の全面ベンチマーク計測 CLI。 */
import { worlds } from '../src/data/worlds.ts';
import { IncidentConfig, IncidentEngine, monthIndex, type ConfigValues, type State } from '../src/engine/incident/index.ts';
import { runWithNaming } from '../src/engine/integration/runner.ts';
import { checkReferenceFacts } from '../src/engine/integration/referenceFacts.ts';
import { assignTargets } from '../src/engine/integration/trace.ts';
import { observe } from '../src/spine/observe.ts';
import { score } from '../src/spine/score.ts';
import { controlReversalDiagnostics } from '../src/spine/controlReversals.ts';
import { owariRunner } from '../src/integration/owariRun.ts';
import { canonicalStateHash } from '../src/engine/incident/index.ts';

function ym(m: number): string {
  return `${Math.floor((m - 1) / 12)}-${String(((m - 1) % 12) + 1).padStart(2, '0')}`;
}

function measureNational(label: string, layerC: boolean, extra: Partial<ConfigValues>, endYM?: [number, number]) {
  const def = worlds().national_1560;
  const world = structuredClone(def.world) as State;
  if (endYM) world.period.end = endYM;
  const cfg = new IncidentConfig({ ...extra, PROVISIONAL_VACANCY_CLOSED: layerC ? 1 : 0 });
  const run = runWithNaming(world, { registry: def.registry, worldSeed: 0, amplitude: 0, captureEveryMonth: true, captureStateHashes: false, config: cfg });
  const facts = checkReferenceFacts(run.chronicle, def.reference, (m) => run.timeline.getStateAtMonth(m));
  const assign = assignTargets(run, def.traceTargets);
  const obs = observe(run, assign, facts, def.traceTargets);
  const sc = score(obs);
  const rev = controlReversalDiagnostics(obs, Object.keys(world.regions), sc.rows.flatMap((r) => r.signals));
  const passed = sc.rows.filter((r) => r.status === '合格（発生）' || r.status === '入力による一致').map((r) => r.id);
  const req = sc.rows.filter((r) => r.required && (r.status === '合格（発生）' || r.status === '入力による一致')).map((r) => r.id);
  const tracePass = Object.values(assign).filter((a) => a.passed).length;
  const factPass = Object.values(facts).filter(Boolean).length;
  // 月末の編成を翌月の指揮官と照合する。軍団の命令そのものの件数とは区別する。
  const corpsMonths = new Map<string, number>();
  const commanders = new Map<number, Set<string>>();
  for (let m = run.first; m <= run.last; m++) {
    const corps = Object.values(run.timeline.getStateAtMonth(m).theater_corps ?? {});
    commanders.set(m + 1, new Set(corps.map(c => c.commander)));
    for (const c of corps) corpsMonths.set(c.faction, (corpsMonths.get(c.faction) ?? 0) + 1);
  }
  const launches = run.chronicle.filter(e => e.kind === 'invasion_launched');
  const led = launches.filter(e => typeof e.roles.attacker_commander === 'string'
    && commanders.get(e.month_index)?.has(e.roles.attacker_commander)).length;
  const defended = run.chronicle.filter(e => e.kind === 'battle'
    && typeof e.roles.defender_commander === 'string' && commanders.get(e.month_index)?.has(e.roles.defender_commander)).length;
  const defections = run.chronicle.filter((e) => e.kind === 'defection_succeeded').length;
  const rebellions = run.chronicle.filter((e) => e.kind === 'rebellion_succeeded').length;
  const corpsFinal = Object.values(run.state.theater_corps ?? {}).map((c) => `${c.faction}:${c.hq}(${c.commander})`).join(', ');
  const cnt = new Map<string, number>();
  for (const r of Object.values(run.state.regions)) if (r.controller) cnt.set(r.controller, (cnt.get(r.controller) ?? 0) + 1);
  const top5 = [...cnt.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([f, n]) => `${f}=${n}`).join(', ');
  console.log(`\n[${label}] layerC=${layerC ? 'ON' : 'OFF'} end=${endYM ? `${endYM[0]}-${endYM[1]}` : '1577-12'}`);
  console.log(`  spine=${passed.length}/43 req=${req.length}/9 [${req.join(',')}] trace=${tracePass}/${Object.keys(assign).length} facts=${factPass}/${Object.keys(facts).length} rev=${rev.returns}(short=${rev.shortReturns})`);
  console.log(`  launches=${launches.length} defections=${defections} rebellions=${rebellions} top5=[${top5}]`);
  console.log(`  corpsMonths=${JSON.stringify(Object.fromEntries(corpsMonths))} priorCommanderLaunches=${led} priorCommanderDefenses=${defended}`);
  console.log(`  final_corps=[${corpsFinal || 'none'}]`);
  const rebEvents = run.chronicle.filter((e) => ['defection_succeeded', 'rebellion_succeeded', 'rebellion_failed', 'rebellion_reconciled'].includes(e.kind));
  for (const e of rebEvents) console.log(`    ${ym(e.month_index)} ${e.kind} ${JSON.stringify(e.roles)} ${JSON.stringify(e.outcome)}`);
  return { passed, req };
}

export function main(args: string[] = []) {
  console.log('=== 1. NATIONAL_1560 (amp=0, 1560-05..1577-12) ===');
  const off = { THEATER_CORPS_ENABLED: 0 };
  const baseOn = measureNational('BASE', true, off);
  const defaults = new IncidentConfig();
  for (const min of [3, 4, 5, 6, 7]) {
    const isDefault = defaults.THEATER_CORPS_ENABLED === 1 && defaults.THEATER_CORPS_MIN_REGIONS === min;
    const label = `CORPS_MIN${min}${isDefault ? ' (DEFAULT)' : ''}`;
    const r = measureNational(label, true, { THEATER_CORPS_ENABLED: 1, THEATER_CORPS_MIN_REGIONS: min });
    console.log(`  DIFF ${label} vs BASE (ON): lost=[${baseOn.passed.filter((x) => !r.passed.includes(x)).join(',')}] gained=[${r.passed.filter((x) => !baseOn.passed.includes(x)).join(',')}]`);
  }
  if (args.includes('--national-only')) return;

  console.log('\n=== 2. NATIONAL_1560 LAYER C OFF (amp=0) ===');
  const baseOff = measureNational('BASE', false, off);
  const c4Off = measureNational('CORPS_MIN4', false, { THEATER_CORPS_ENABLED: 1, THEATER_CORPS_MIN_REGIONS: 4, THEATER_CORPS_MIN_SHARE_PERCENT: 20 });
  console.log(`  DIFF CORPS_MIN4 vs BASE (OFF): lost=[${baseOff.passed.filter((x) => !c4Off.passed.includes(x)).join(',')}] gained=[${c4Off.passed.filter((x) => !baseOff.passed.includes(x)).join(',')}]`);

  console.log('\n=== 3. NATIONAL_1560 EXTENDED TO 1582-06 (#448) ===');
  measureNational('BASE_1582', true, off, [1582, 6]);
  measureNational('CORPS_MIN4_1582', true, { THEATER_CORPS_ENABLED: 1, THEATER_CORPS_MIN_REGIONS: 4, THEATER_CORPS_MIN_SHARE_PERCENT: 20 }, [1582, 6]);

  console.log('\n=== 4. NATIONAL_1560 AMP=20 (seeds 0..19) ===');
  const natDef = worlds().national_1560;
  let invErrors = 0;
  let totalDef = 0;
  let totalReb = 0;
  let corpsCountSum = 0;
  let corpsMin4Passed = 0;
  let corpsMin4Req = 0;
  for (let seed = 0; seed < 20; seed++) {
    try {
      const cfg = new IncidentConfig({ THEATER_CORPS_ENABLED: 1, THEATER_CORPS_MIN_REGIONS: 4, THEATER_CORPS_MIN_SHARE_PERCENT: 20 });
      const run = runWithNaming(natDef.world, { registry: natDef.registry, worldSeed: seed, amplitude: 20, captureEveryMonth: true, config: cfg });
      const facts = checkReferenceFacts(run.chronicle, natDef.reference, (m) => run.timeline.getStateAtMonth(m));
      const obs = observe(run, assignTargets(run, natDef.traceTargets), facts, natDef.traceTargets);
      const sc = score(obs);
      corpsMin4Passed += sc.rows.filter((r) => r.status === '合格（発生）' || r.status === '入力による一致').length;
      corpsMin4Req += sc.rows.filter((r) => r.required && (r.status === '合格（発生）' || r.status === '入力による一致')).length;
      totalDef += run.chronicle.filter((e) => e.kind === 'defection_succeeded').length;
      totalReb += run.chronicle.filter((e) => e.kind === 'rebellion_succeeded').length;
      corpsCountSum += Object.keys(run.state.theater_corps ?? {}).length;
    } catch (e) {
      invErrors++;
      console.log(`  AMP20 seed=${seed} ERROR:`, e);
    }
  }
  console.log(`  CORPS_MIN4 amp=20 (20 seeds): invErrors=${invErrors} avgSpine=${(corpsMin4Passed / 20).toFixed(2)}/43 req=${corpsMin4Req}/180 avgFinalCorps=${(corpsCountSum / 20).toFixed(2)} defections=${totalDef} rebellions=${totalReb}`);

  console.log('\n=== 5. OKEHAZAMA & OWARI S-1 ===');
  const oke = worlds().okehazama_world;
  for (const [label, extra] of [['BASE', off], ['DEFAULT', {}], ['CORPS_MIN4', { THEATER_CORPS_ENABLED: 1, THEATER_CORPS_MIN_REGIONS: 4 }]] as const) {
    const r = runWithNaming(oke.world, { registry: oke.registry, worldSeed: 0, amplitude: 0, config: new IncidentConfig(extra) });
    const a = assignTargets(r, oke.traceTargets);
    console.log(`  okehazama ${label}: trace=${Object.values(a).filter((x) => x.passed).length}/${Object.keys(a).length} corps=${Object.keys(r.state.theater_corps ?? {}).length}`);
  }
  for (const amp of [0, 10, 20]) {
    const seeds = amp === 0 ? 1 : 20;
    let sameState = 0;
    let corpsEver = 0;
    const baseRun = owariRunner(off);
    const corpsRun = owariRunner();
    for (let s = 0; s < seeds; s++) {
      const b = baseRun(undefined, s, 1, amp);
      const c = corpsRun(undefined, s, 1, amp);
      const cCopy = structuredClone(c.state);
      delete cCopy.theater_corps;
      if (canonicalStateHash(b.state) === canonicalStateHash(cCopy)) sameState++;
      if (Object.keys(c.state.theater_corps ?? {}).length > 0) corpsEver++;
    }
    console.log(`  owari amp=${amp} (${seeds} seeds): identicalExcludingCorps=${sameState}/${seeds} finalCorpsPresent=${corpsEver}/${seeds}`);
  }

  console.log('\n=== 6. WHAT-IF DEMO: MIYOSHI CORPS COMMANDER SUBVERTED & EXHAUSTED ===');
  const demoWorld = structuredClone(natDef.world) as State;
  const eng = new IncidentEngine(demoWorld, {
    config: new IncidentConfig({ THEATER_CORPS_ENABLED: 1, THEATER_CORPS_MIN_REGIONS: 4, THEATER_CORPS_MIN_SHARE_PERCENT: 20 }),
    interventions: [
      { month_index: monthIndex(1560, 6), kind: 'set_stat', person_id: 'miyoshi-jikkyu', stat: 'loyalty', value: 20 },
      { month_index: monthIndex(1560, 6), kind: 'set_stat', person_id: 'miyoshi-jikkyu', stat: 'ambition', value: 80 },
      { month_index: monthIndex(1560, 6), kind: 'set_resource', target_type: 'faction', target_id: 'miyoshi', field: 'exhaustion', value: 80 },
    ],
  });
  eng.run([1560, 5], [1565, 12]);
  const demoEvents = eng.chronicle.filter((e) => ['defection_succeeded', 'rebellion_succeeded', 'rebellion_failed', 'rebellion_reconciled'].includes(e.kind) && JSON.stringify(e.roles).includes('miyoshi'));
  for (const e of demoEvents) {
    console.log(`  ${ym(e.month_index)} ${e.kind} roles=${JSON.stringify(e.roles)} outcome=${JSON.stringify(e.outcome)}`);
  }
}
