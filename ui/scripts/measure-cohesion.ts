/**
 * Issue #63（§11-85）遠征に出せる兵の上限の測定。振幅0・シード0。条件は docs/COHESION_63.md。
 *
 * 使い方（ui/ で実行）: node scripts/run-ts.mjs scripts/measure-cohesion.ts <条件名> [条件名...]
 * 条件名ごとに1行の JSON を出す。引数なしは条件名の一覧。
 */
import { createHash } from 'node:crypto';
import { worlds } from '../src/data/worlds.ts';
import { houseCohesion } from '../src/engine/incident/authority.ts';
import { IncidentConfig, IncidentEngine, RULE_VERSION, type ConfigValues, type State } from '../src/engine/incident/index.ts';
import { compareStr } from '../src/engine/incident/pycompat.ts';
import { monthLabel } from '../src/engine/integration/text.ts';
import { national } from './measure-front-continuity.ts';
import { measureControls } from './measure-owari.ts';

interface Condition {
  overrides: Partial<ConfigValues>;
  /** 開始時の世界の複製を書き換える（data/ は変えない）。 */
  edit?: (world: State) => void;
  owari?: boolean;
}

const EXCLUDED_ROLES = ['wife', 'heir', 'house_authority', 'de_facto_leader'];

/** 仮勢力を除く各家の最大石高の地域1つに、家臣の拠点を limit 人まで置く。既存の拠点は置き換える。 */
function syntheticBases(limit: number) {
  return (world: State) => {
    // 成人の判定はエンジンが開始時に付ける minor を使う
    const { persons } = new IncidentEngine(world).state;
    for (const region of Object.values(world.regions)) delete region.resource_bases;
    for (const [fid, faction] of Object.entries(world.factions)) {
      if (faction.stub) continue;
      const home = Object.entries(world.regions)
        .filter(([, r]) => r.controller === fid)
        .sort(([a, x], [b, y]) => y.kokudaka - x.kokudaka || compareStr(a, b))[0];
      if (!home) continue;
      const picked = Object.entries(persons)
        .filter(([pid, p]) => p.faction === fid && p.alive && !p.minor && pid !== faction.head
          && !EXCLUDED_ROLES.includes(p.role ?? ''))
        .sort(([a, x], [b, y]) => Number(y.role === 'lord') - Number(x.role === 'lord') || compareStr(a, b))
        .slice(0, limit)
        .map(([pid]) => pid);
      if (picked.length) home[1].resource_bases = picked;
    }
  };
}

const W = 'VASSAL_LEVY_WITHHELD_PERCENT';
const CONDITIONS: Record<string, Condition> = {
  M0: { overrides: {}, owari: true },
  M1: { overrides: { [W]: 100 }, owari: true },
  'M2-25': { overrides: { [W]: 25 }, owari: true },
  'M2-50': { overrides: { [W]: 50 }, owari: true },
  'M3-10': { overrides: { [W]: 100, ATTESTED_BASE_PERCENT: 10 } },
  'M3-20': { overrides: { [W]: 100, ATTESTED_BASE_PERCENT: 20 } },
  M4: { overrides: { [W]: 100 }, edit: (w) => { delete w.regions.mino.resource_bases; } },
  M5: {
    overrides: { [W]: 100 },
    edit: (w) => { w.regions.mino.resource_bases = [...w.regions.mino.resource_bases!, 'ujiie-naomoto']; },
  },
  'M6-1': { overrides: { [W]: 100 }, edit: syntheticBases(1) },
  'M6-2': { overrides: { [W]: 100 }, edit: syntheticBases(2) },
  'M7-1': { overrides: {}, edit: syntheticBases(1) },
  'M7-2': { overrides: {}, edit: syntheticBases(2) },
};

const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0, 16);

type Range = [number, number, number, number];
/** [lower の最小, lower の最大, upper の最小, upper の最大] */
const widen = (r: Range | undefined, c: { lower: number; upper: number }): Range => r
  ? [Math.min(r[0], c.lower), Math.max(r[1], c.lower), Math.min(r[2], c.upper), Math.max(r[3], c.upper)]
  : [c.lower, c.lower, c.upper, c.upper];

function measure(name: string) {
  const condition = CONDITIONS[name];
  if (!condition) throw new Error(`unknown condition: ${name}`);
  const world = structuredClone(worlds().national_1560.world);
  condition.edit?.(world);
  const config = new IncidentConfig(condition.overrides);
  const saitoScores = new Map<number, { score: number; target: string; head: string | null }>();
  let engine!: IncidentEngine;
  const { report, run, observation, facts } = national(condition.overrides, (e) => {
    engine = e;
    e.ctx.invasionDecisionProbe = (ev) => {
      if (ev.attacker !== 'saito') return;
      const best = saitoScores.get(ev.month);
      if (!best || ev.score > best.score) {
        saitoScores.set(ev.month, { score: ev.score, target: ev.target, head: e.state.factions.saito.head });
      }
    };
  }, 0, 0, world);

  // 直轄比率は判断ログに頼らず直接呼ぶ（不参加0と未成年の当主の月も含める）
  const cohesion: Record<string, Range> = {};
  const mino: [string, string | null][] = [];
  for (let m = run.first; m <= run.last; m++) {
    const state = run.timeline.getStateAtMonth(m);
    for (const fid of Object.keys(state.factions)) {
      if (!state.factions[fid].exists) continue;
      const c = houseCohesion(state, config, fid);
      if (!c) continue;
      const head = state.factions[fid].head;
      const key = fid === 'saito' && head ? `saito:${head}${state.persons[head].minor ? '(minor)' : ''}` : fid;
      cohesion[key] = widen(cohesion[key], c);
    }
    const controller = observation.controller('mino', m);
    if (mino.at(-1)?.[1] !== controller) mino.push([monthLabel(m), controller]);
  }

  const launches: Record<string, number> = {};
  const saitoLaunches: string[] = [];
  for (const i of run.chronicle) {
    if (i.kind !== 'invasion_launched') continue;
    const attacker = i.roles.attacker as string;
    launches[attacker] = (launches[attacker] ?? 0) + 1;
    if (attacker === 'saito') saitoLaunches.push(`${monthLabel(i.month_index)} ${i.region_id} ${i.outcome.troops}`);
  }

  const bases = Object.fromEntries(Object.entries(world.regions)
    .filter(([, r]) => r.resource_bases?.length)
    .map(([rid, r]) => [r.controller ?? rid, { region: rid, persons: r.resource_bases, holder: r.resource_holder ?? null }]));
  const stripRegions = (state: State) => ({
    ...state,
    regions: Object.fromEntries(Object.entries(state.regions)
      .map(([rid, { resource_bases: _, ...r }]) => [rid, r])),
  });

  return {
    condition: name, version: RULE_VERSION, overrides: condition.overrides, bases,
    summary: report.summary, statuses: report.statuses,
    targets: [report.targets, report.totalTargets],
    facts: [Object.values(facts).filter(Boolean).length, Object.keys(facts).length],
    launches, saitoLaunches, mino,
    saitoScores: [...saitoScores].map(([m, v]) => ({ month: monthLabel(m), ...v })),
    threshold: config.INVASION_THRESHOLD,
    cohesion,
    // 拠点の記録と cohesion キーだけが違う条件どうしを突き合わせるためのハッシュ
    hashes: {
      chronicle: hash(run.chronicle.map((i) => ({
        ...i, state_diffs: i.state_diffs.filter((d) => !d.path.endsWith('.resource_bases')),
      }))),
      log: hash(engine.decisionLog.map((d) => ({ ...d, factions: d.factions.map(({ cohesion: _, ...f }) => f) }))),
      state: hash(stripRegions(engine.state)),
    },
    owari: condition.owari ? measureControls(condition.overrides) : undefined,
  };
}

export function main(args: string[]) {
  if (!args.length) return console.log(Object.keys(CONDITIONS).join(' '));
  for (const name of args) console.log(JSON.stringify(measure(name)));
}
