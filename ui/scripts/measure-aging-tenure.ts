/**
 * Issue #63 加齢・在位期間モデルの再測定スクリプト（設計 §5）。
 * 全て振幅0・シード0。既定OFFの挙動は変えず、設定フラグの組み合わせだけを測る。
 *
 * 使い方（ui/ で実行）:
 *   node scripts/run-ts.mjs scripts/measure-aging-tenure.ts --json /tmp/aging.json
 *   node scripts/run-ts.mjs scripts/measure-aging-tenure.ts --only M1,M2,M3
 */
import { writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import worldData from '@data/national/world_1560.json';
import owariData from '@data/owari/world_1552.json';
import {
  IncidentConfig, IncidentEngine, monthIndex, type ConfigValues, type State,
} from '../src/engine/incident/index.ts';
import { RULE_VERSION } from '../src/engine/incident/rng.ts';
import type { InvasionEvaluation } from '../src/engine/incident/processes.ts';
import { evaluate as evaluateOwari } from '../src/engine/integration/projection.ts';
import { runNational } from '../src/spine/observe.ts';
import { score } from '../src/spine/score.ts';

const national = worldData as unknown as State;
const owari = owariData as unknown as State;
const START = monthIndex(1560, 5);
const END = monthIndex(1567, 12);
const BASES2 = ['ando-morinari', 'inaba-yoshimichi'];
const BASES3 = [...BASES2, 'ujiie-naomoto'];
const fmt = (m: number) => `${Math.floor((m - 1) / 12)}-${String(((m - 1) % 12) + 1).padStart(2, '0')}`;

type Flags = { P: number | null; aging: 0 | 1; tenure: 0 | 1; extra?: Partial<ConfigValues> };
const label = (f: Flags) =>
  f.P === null ? 'consent=0' : `consent=1 P=${f.P} aging=${f.aging} tenure=${f.tenure}`
    + (f.extra && Object.keys(f.extra).length ? ` ${JSON.stringify(f.extra)}` : '');
const configOf = (f: Flags) => new IncidentConfig(
  f.P === null ? { HOUSE_CONSENT_ENABLED: 0 }
    : {
      HOUSE_CONSENT_ENABLED: 1, ATTESTED_BASE_PERCENT: f.P, AGING_ENABLED: f.aging,
      TENURE_AUTHORITY_ENABLED: f.tenure, ...f.extra,
    },
);

type WorldKind = 'as-is' | 'uniform-settled' | 'uniform-early13' | 'saito-1554';
function makeWorld(kind: WorldKind, bases: string[], cfg: IncidentConfig): State {
  const w = structuredClone(national);
  w.regions.mino.resource_bases = [...bases];
  const setAll = (months: number) => {
    for (const f of Object.values(w.factions)) {
      if (f.exists && f.status === 'active' && !(f as { stub?: unknown }).stub) {
        (f as unknown as Record<string, unknown>).head_changed_month = START - months;
      }
    }
  };
  if (kind === 'uniform-settled') setAll(Math.max(cfg.TENURE_MATURE_MONTHS, cfg.SUCCESSION_UNSETTLED_MONTHS + 1));
  if (kind === 'uniform-early13') setAll(cfg.SUCCESSION_UNSETTLED_MONTHS + 1);
  if (kind === 'saito-1554') {
    (w.factions.saito as unknown as Record<string, unknown>).head_changed_month = monthIndex(1554, 3);
  }
  return w;
}

function runSaito(kind: WorldKind, bases: string[], f: Flags) {
  const cfg = configOf(f);
  const e = new IncidentEngine(makeWorld(kind, bases, cfg), { amplitude: 0, worldSeed: 0, config: cfg });
  const launched = { yoshitatsu: 0, minor: 0, adult: 0 };
  let adultOwariMax: number | null = null;
  let succession: string | null = null;
  const decisionMonthsByPeriod = { yoshitatsu: 0, minor: 0, adult: 0 };
  e.ctx.invasionDecisionProbe = (ev: InvasionEvaluation) => {
    if (ev.attacker !== 'saito' || ev.target !== 'owari') return;
    const head = e.state.factions.saito.head;
    if (head && !e.state.persons[head].minor && head !== 'saito-yoshitatsu') {
      adultOwariMax = Math.max(adultOwariMax ?? -Infinity, ev.score);
    }
  };
  for (let m = START; m <= END; m++) {
    const prev = e.chronicle.length;
    const headBefore = e.state.factions.saito.head;
    e.stepMonth(m);
    for (const inc of e.chronicle.slice(prev)) {
      if (inc.kind === 'succession' && inc.roles.faction === 'saito' && succession === null) succession = fmt(m);
      if (inc.kind === 'invasion_launched' && inc.roles.attacker === 'saito' && inc.region_id === 'owari') {
        const d = headBefore ?? e.state.factions.saito.head;
        launched[d === 'saito-yoshitatsu' ? 'yoshitatsu' : d && e.state.persons[d]?.minor ? 'minor' : 'adult']++;
      }
    }
  }
  let undetermined = 0, tenureNull = 0, ageUnknown = 0, ageKnown = 0, decisions = 0;
  for (const d of e.decisionLog) {
    const x = d.factions.find((y) => y.faction === 'saito');
    if (!x || !x.authority) continue;
    decisions++;
    if (x.authority_undetermined) undetermined++;
    if (f.tenure === 1 && x.tenure_months === null) tenureNull++;
    if (f.aging === 1) (x.authority_age_unknown ? ageUnknown++ : ageKnown++);
  }
  void decisionMonthsByPeriod;
  return {
    config: label(f), world: kind, bases: bases.length, succession, launchedOwari: launched, adultOwariMax,
    undeterminedMonths: undetermined, tenureNullMonths: tenureNull, ageUnknownMonths: ageUnknown,
    ageKnownMonths: ageKnown, authorityDecisionMonths: decisions, minoEnd: e.state.regions.mino.controller,
  };
}

const P3 = [10, 15, 20] as const;
const FLAG_COMBOS: [0 | 1, 0 | 1][] = [[0, 0], [1, 0], [0, 1], [1, 1]];

function runM3() {
  const rows: ReturnType<typeof runSaito>[] = [];
  const base: Flags = { P: null, aging: 0, tenure: 0 };
  for (const kind of ['as-is', 'uniform-settled'] as WorldKind[]) {
    rows.push(runSaito(kind, BASES2, base));
    for (const P of P3) for (const [aging, tenure] of FLAG_COMBOS) rows.push(runSaito(kind, BASES2, { P, aging, tenure }));
  }
  // 早期在位13か月・1554参照は P=15 のみ（両者とも在位モデルの上下界の確認）
  for (const kind of ['uniform-early13', 'saito-1554'] as WorldKind[]) {
    for (const [aging, tenure] of FLAG_COMBOS) rows.push(runSaito(kind, BASES2, { P: 15, aging, tenure }));
  }
  // 3拠点（W158-R09 採用時の感度）
  for (const kind of ['as-is', 'uniform-settled'] as WorldKind[]) {
    for (const [aging, tenure] of FLAG_COMBOS) rows.push(runSaito(kind, BASES3, { P: 15, aging, tenure }));
  }
  // 感度（合否対象外）
  const sens: Flags[] = [];
  for (const mature of [36, 60, 120]) for (const settled of [0, 25, 50]) {
    sens.push({ P: 15, aging: 0, tenure: 1, extra: { TENURE_MATURE_MONTHS: mature, TENURE_SETTLED_PERCENT: settled } });
  }
  for (const y of [50, 70, 85]) sens.push({ P: 15, aging: 1, tenure: 0, extra: { AGING_YOUTH_PERCENT: y } });
  const sensitivity = sens.map((f) => runSaito('uniform-settled', BASES2, f));
  return { rows, sensitivity };
}

function runM1() {
  const out: unknown[] = [];
  const run = (name: string, layerC: boolean, o: Partial<ConfigValues>) => {
    const s = score(runNational(layerC, o));
    out.push({
      name, layerC, ...s.summary,
      rows: s.rows.map((r) => ({ id: r.id, label: r.label, status: r.status, required: r.required })),
    });
  };
  run('consent=0', true, {});
  for (const P of P3) for (const [aging, tenure] of FLAG_COMBOS) {
    run(`consent=1 P=${P} aging=${aging} tenure=${tenure}`, true, {
      HOUSE_CONSENT_ENABLED: 1, ATTESTED_BASE_PERCENT: P, AGING_ENABLED: aging, TENURE_AUTHORITY_ENABLED: tenure,
    });
  }
  run('consent=0 layerC=off', false, {});
  return out;
}

function runM2() {
  const out: unknown[] = [];
  const known = Object.values(owari.persons).filter((p) => p.birth_month != null).length;
  const heads = Object.values(owari.factions).filter((f) => f.head).map((f) => owari.persons[f.head!]);
  const run = (f: Flags) => {
    const e = new IncidentEngine(owari, { amplitude: 0, worldSeed: 0, config: configOf(f) });
    const state = e.run();
    const ev = evaluateOwari(state, e.chronicle);
    let known_ = 0, total = 0;
    for (const d of e.decisionLog) for (const x of d.factions) {
      if (!x.authority) continue;
      total++;
      if (f.aging === 1 && !x.authority_age_unknown) known_++;
    }
    out.push({
      config: label(f), kiyosu: ev.kiyosu ?? null, controller: ev.projected.controller,
      authorityDecisions: total, ageKnownDecisions: f.aging === 1 ? known_ : null,
    });
  };
  run({ P: null, aging: 0, tenure: 0 });
  for (const P of P3) for (const [aging, tenure] of FLAG_COMBOS) run({ P, aging, tenure });
  return {
    initialBirthKnown: `${known}/${Object.keys(owari.persons).length}`,
    headBirthKnown: `${heads.filter((p) => p.birth_month != null).length}/${heads.length}`,
    runs: out,
  };
}

export function main(args: string[]) {
  const { values } = parseArgs({ args, options: { json: { type: 'string' }, only: { type: 'string' } } });
  const only = new Set((values.only ?? 'M1,M2,M3').split(','));
  const result: Record<string, unknown> = { rule_version: RULE_VERSION, window: `${fmt(START)}..${fmt(END)}` };
  if (only.has('M1')) result.M1 = runM1();
  if (only.has('M2')) result.M2 = runM2();
  if (only.has('M3')) result.M3 = runM3();
  const text = JSON.stringify(result, null, 2) + '\n';
  if (values.json) writeFileSync(values.json, text);
  else process.stdout.write(text);
}
