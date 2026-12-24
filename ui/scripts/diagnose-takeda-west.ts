/**
 * Issue #67: 対照（上杉を collapsed にした全国版）で武田が西の地域を取る連鎖の診断。読み取り専用。
 * 使い方: node scripts/run-ts.mjs scripts/diagnose-takeda-west.ts [trace|counterfactual|persons|spread]
 * 結果は JSON で標準出力へ出す。終了月はどの区分も 1562-12（受け入れた期間の終わり、Issue #46）。
 */
import assert from 'node:assert/strict';
import worldData from '@data/national/world_1560.json';
import {
  canonicalStateHash, IncidentConfig, IncidentEngine, isStub, monthIndex, RULE_VERSION,
  type ConfigValues, type Incident, type State,
} from '../src/engine/incident/index.ts';
import type { DecisionProbeEvent } from '../src/engine/incident/probes.ts';
import { adjacentToOwn } from '../src/engine/incident/reconcile.ts';
import { relationKind } from '../src/engine/incident/relations.ts';
import { canAct, headStat, infiltrationAuthority, infiltrationMotive } from '../src/engine/incident/repertoire.ts';
import {
  activeInfiltrations, heldByStubFront, isActiveInfiltrationAgent, isFactionHead, isFriendly, NON_AGENT_ROLES,
} from '../src/engine/incident/state.ts';
import { isClosedVacancy } from '../src/engine/incident/terrain.ts';

const END = monthIndex(1562, 12);
const WEST = ['mikawa', 'owari', 'mino'];
const PERSON_FACTIONS = ['oda', 'saito', 'takeda', 'matsudaira', 'imagawa', 'rokkaku', 'hojo'];

const label = (m: number) => `${Math.floor((m - 1) / 12)}-${String(((m - 1) % 12) + 1).padStart(2, '0')}`;
const world = () => structuredClone(worldData) as unknown as State;
/** 後継の対照（national.core.test.ts と同じ）。 */
const control = () => {
  const w = world();
  (w.factions.uesugi as { status?: string }).status = 'collapsed';
  return w;
};

interface Options {
  config?: Partial<ConfigValues>;
  amplitude?: number;
  worldSeed?: number;
  probe?: (engine: IncidentEngine, event: DecisionProbeEvent) => void;
}

function run(state: State, { config, amplitude = 0, worldSeed = 0, probe }: Options = {}) {
  const engine = new IncidentEngine(state, { worldSeed, amplitude, config: new IncidentConfig(config) });
  if (probe) engine.ctx.decisionProbe = (e) => probe(engine, e);
  engine.run(null, END);
  return engine;
}

/** 浸透・調略の出来事を1行にする（対照との差分に使う）。 */
const line = (i: Incident) => {
  const roles = i.roles as Record<string, unknown>;
  return [label(i.month_index), i.kind, roles.actor, roles.agent, i.region_id ?? roles.target ?? roles.person ?? '']
    .filter((v) => v !== undefined && v !== null && v !== '').join(' ');
};
const covert = (engine: IncidentEngine) =>
  engine.chronicle.filter((i) => /^(infiltration|intrigue)_/.test(i.kind)).map(line);

function summarize(engine: IncidentEngine) {
  const moves = (kind: string) => engine.chronicle
    .filter((i) => i.kind === kind && (i.roles as Record<string, unknown>).actor === 'takeda')
    .map((i) => `${label(i.month_index)} ${i.region_id}`);
  return {
    held: WEST.filter((r) => engine.state.regions[r].controller === 'takeda'),
    started: moves('infiltration_started'),
    completed: moves('infiltration_completed'),
  };
}

/** 基準に対して消えた出来事と増えた出来事。武田の浸透は summarize に出るので除く。 */
function difference(base: string[], other: string[]) {
  const keep = (x: string) => !/^\S+ infiltration_\S+ takeda /.test(x);
  const count = (list: string[]) => list.filter(keep).reduce((m, x) => m.set(x, (m.get(x) ?? 0) + 1), new Map<string, number>());
  const a = count(base);
  const b = count(other);
  const minus = (x: Map<string, number>, y: Map<string, number>) =>
    [...x].flatMap(([k, n]) => Array<string>(Math.max(0, n - (y.get(k) ?? 0))).fill(k));
  return { removed: minus(a, b), added: minus(b, a) };
}

/** 武田の浸透の判断を、公開されている関数で計算し直す（振幅0専用）。 */
function recompute(state: State, cfg: ConfigValues, month: number) {
  const actor = 'takeda';
  const faction = state.factions[actor];
  if (faction.exhaustion >= cfg.MAX_EXHAUSTION_FOR_COVERT) return { gate: 'exhaustion' as const };
  if (faction.treasury_supply < cfg.INFILTRATION_MIN_TREASURY) return { gate: 'insufficient_treasury' as const };
  const agent = Object.entries(state.persons)
    .filter(([pid, p]) => p.alive && p.faction === actor && !p.minor && !NON_AGENT_ROLES.includes(p.role)
      && !isFactionHead(state, pid) && p.active_campaign_id === null && !isActiveInfiltrationAgent(state, pid)
      && p.stats.intellect >= cfg.INFILTRATION_MIN_AGENT_INTELLECT)
    .sort(([a, x], [b, y]) => y.stats.intellect - x.stats.intellect || y.stats.politics - x.stats.politics
      || (a < b ? -1 : 1))[0];
  if (!agent) return { gate: 'no_agent' as const };
  const base = agent[1].stats.intellect + Math.floor(headStat(cfg, state, actor, 'intellect') / 2)
    + Math.floor(headStat(cfg, state, actor, 'politics') / 2);

  const suppressed = (holder: string | null) =>
    heldByStubFront(state, actor, holder, cfg.FRONT_SUPPRESSION_GENERAL === 1, cfg.FRONT_NEGLIGIBLE_PERCENT);
  const problem = (rid: string): string | null => {
    const r = state.regions[rid];
    const holder = r.controller;
    if (holder === actor) return 'target_owned';
    if (isStub(state, holder)) return 'target_stub';
    if (holder !== null && isFriendly(state, actor, holder)) return 'target_friendly';
    if (cfg.RELATION_GATE === 1 && holder !== null && relationKind(state, actor, holder) === null
      && infiltrationMotive(state, cfg, month, actor, holder, rid) <= 0) return 'no_relation_no_motive';
    if (r.occupier !== null) return 'target_occupied';
    if (isClosedVacancy(cfg, r)) return 'provisional_vacancy';
    if (suppressed(holder)) return 'stub_front';
    if (!adjacentToOwn(state, actor, rid)) return 'not_adjacent';
    if (activeInfiltrations(state).some(([, i]) => i.actor === actor && i.target_region === rid)) {
      return 'duplicate_infiltration';
    }
    return null;
  };
  const points = (rid: string) => {
    const r = state.regions[rid];
    const parts = {
      base,
      authority: infiltrationAuthority(state, cfg, month, actor, r.controller),
      holderIntellect: -Math.floor(headStat(cfg, state, r.controller, 'intellect') / 2),
      garrison: -Math.floor(r.garrison / 10),
      devastation: Math.floor(r.devastation / 2),
      motive: infiltrationMotive(state, cfg, month, actor, r.controller, rid),
    };
    return {
      region: rid, holder: r.controller, garrisonValue: r.garrison, devastationValue: r.devastation, parts,
      score: Object.values(parts).reduce((a, b) => a + b, 0),
    };
  };
  const ranked = Object.keys(state.regions).filter((rid) => !problem(rid)).map(points)
    .sort((a, b) => b.score - a.score || (a.region < b.region ? -1 : 1));
  return {
    agent: agent[0], ranked,
    west: WEST.map((rid) => ({ ...points(rid), suppressed: suppressed(state.regions[rid].controller), problem: problem(rid) })),
  };
}

function traceRun(state: State, config: Partial<ConfigValues>) {
  const months: unknown[] = [];
  const probed = run(structuredClone(state), {
    config,
    probe(engine, event) {
      if (event.actor !== 'takeda' || event.kind !== 'infiltration') return;
      const expected = recompute(engine.state, engine.config, event.month);
      const at = `${label(event.month)} ${JSON.stringify(event)}`;
      assert.equal(event.compared, undefined, `想定外の compared: ${at}`);
      if (expected.gate !== undefined) {
        assert.equal(event.gate, expected.gate, at);
        assert.equal(event.candidates, 0, at);
        months.push({ month: label(event.month), gate: event.gate, exhaustion: engine.state.factions.takeda.exhaustion });
        return;
      }
      const [first, second] = expected.ranked;
      const selected = !!first && first.score >= engine.config.INFILTRATION_THRESHOLD;
      assert.equal(event.gate, first ? undefined : 'no_candidates', at);
      assert.equal(event.candidates, expected.ranked.length, at);
      assert.equal(event.target, first?.region, at);
      assert.equal(event.score, first?.score, at);
      assert.equal(event.secondScore, second?.score, at);
      assert.equal(event.threshold, engine.config.INFILTRATION_THRESHOLD, at);
      assert.equal(event.selected, selected, at);
      months.push({
        month: label(event.month), exhaustion: engine.state.factions.takeda.exhaustion, agent: expected.agent,
        candidates: event.candidates, threshold: event.threshold, selected, best: first ?? null,
        second: second ? { region: second.region, score: second.score } : null, west: expected.west,
      });
    },
  });
  // 自己検査2: 計測が結果を変えない
  const plain = run(structuredClone(state), { config });
  assert.deepEqual(probed.chronicle, plain.chronicle);
  assert.equal(canonicalStateHash(probed.state), canonicalStateHash(plain.state));
  return { ...summarize(probed), months, covert: covert(probed) };
}

function trace() {
  return Object.fromEntries([['normal', world()], ['control', control()]].flatMap(([name, state]) =>
    [1, 0].map((general) => [`${name}/FRONT_SUPPRESSION_GENERAL=${general}`,
      traceRun(state as State, { FRONT_SUPPRESSION_GENERAL: general })])));
}

function counterfactual() {
  const base = run(control());
  const baseCovert = covert(base);
  const variant = (id: string, config: Partial<ConfigValues>, apply?: (w: State) => void) => {
    const w = control();
    apply?.(w);
    const engine = run(w, { config });
    return { id, ...summarize(engine), diff: difference(baseCovert, covert(engine)) };
  };
  return {
    base: summarize(base),
    threshold: Array.from({ length: 15 }, (_, i) => 112 + i)
      .map((t) => variant(`INFILTRATION_THRESHOLD=${t}`, { INFILTRATION_THRESHOLD: t })),
    minoGarrison: [-40, -20, -10, 10, 20, 40].map((d) =>
      variant(`mino.garrison${d > 0 ? '+' : ''}${d}`, {}, (w) => { w.regions.mino.garrison += d; })),
    // この値は全勢力の浸透と調略が共用する。観察であって、門の因果の根拠にはしない
    exhaustionGate: [60, 65, 75, 80, 90, 101].map((v) =>
      variant(`MAX_EXHAUSTION_FOR_COVERT=${v}`, { MAX_EXHAUSTION_FOR_COVERT: v })),
  };
}

function persons() {
  const base = run(control());
  const baseCovert = covert(base);
  const initial = control();
  const ids = Object.keys(initial.persons).sort().filter((pid) => {
    const fid = initial.persons[pid].faction;
    return fid !== null && PERSON_FACTIONS.includes(fid) && initial.factions[fid].head !== pid;
  });
  const changed: unknown[] = [];
  const unmeasured: unknown[] = [];
  for (const pid of ids) {
    const w = control();
    w.persons[pid].faction = null;
    for (const f of Object.values(w.factions)) if (f.heirs) f.heirs = f.heirs.filter((h) => h !== pid);
    let engine: IncidentEngine;
    try {
      // 初期状態の検査で弾かれる人物は「測れない」
      engine = new IncidentEngine(w, { config: new IncidentConfig() });
    } catch (error) {
      unmeasured.push({ person: pid, error: (error as Error).message });
      continue;
    }
    engine.run(null, END);
    assert.equal(engine.state.persons[pid].faction, null, `${pid} が無所属のままでない`);
    const result = summarize(engine);
    if (JSON.stringify(result) !== JSON.stringify(summarize(base))) {
      changed.push({ person: pid, ...result, diff: difference(baseCovert, covert(engine)) });
    }
  }
  return { base: summarize(base), total: ids.length, unmeasured, changed };
}

function spread() {
  return Object.fromEntries([10, 20, 40].map((amplitude) => {
    const held: Record<string, number> = {};
    const started: Record<string, number> = {};
    const completed: Record<string, number> = {};
    for (let worldSeed = 0; worldSeed < 20; worldSeed++) {
      const engine = run(control(), { amplitude, worldSeed });
      // 評価する勢力が無ければ分布に意味が無い
      assert.ok(canAct(engine.state, 'takeda'));
      const result = summarize(engine);
      const key = result.held.join('+') || 'なし';
      held[key] = (held[key] ?? 0) + 1;
      for (const s of result.started) started[s] = (started[s] ?? 0) + 1;
      for (const s of result.completed) completed[s] = (completed[s] ?? 0) + 1;
    }
    const sorted = (o: Record<string, number>) => Object.fromEntries(Object.entries(o).sort());
    return [`amplitude ${amplitude}`, { held, started: sorted(started), completed: sorted(completed) }];
  }));
}

const sections: Record<string, () => unknown> = { trace, counterfactual, persons, spread };

export function main(argv: string[]): void {
  const name = argv[0] ?? 'trace';
  const section = sections[name];
  if (!section) throw new Error(`unknown section: ${name} (${Object.keys(sections).join('|')})`);
  console.log(JSON.stringify({ rule_version: RULE_VERSION, section: name, end: label(END), result: section() }, null, 1));
}
