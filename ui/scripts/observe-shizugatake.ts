/** #503 全国版の終了月だけを一時的に延ばし、賤ヶ岳に至る前の支配と指揮を観測する。 */
import { worlds } from '../src/data/worlds.ts';
import { IncidentEngine, monthIndex, PurposeRNG, RULE_VERSION, type ConfigValues, type State } from '../src/engine/incident/index.ts';
import { concentrationShares, evaluateDecisions } from '../src/engine/incident/processes.ts';
import { attackReasons, relationKind } from '../src/engine/incident/relations.ts';
import { routeTroops } from '../src/engine/incident/terrain.ts';
import { corpsAttackBlockedByDiplomacy, corpsOfRegion } from '../src/engine/incident/theaterCorps.ts';
import { toIndex } from '../src/engine/integration/runner.ts';
import { monthLabel } from '../src/engine/integration/text.ts';

const people = ['oda-nobunaga', 'oda-nobutada', 'akechi-mitsuhide', 'kinoshita-tokichiro', 'shibata-katsuie'];
const regions = ['mino', 'omi_south', 'omi_north', 'echizen', 'yamashiro', 'kaga'];
const target = monthIndex(1583, 4);

function snapshot(s: State) {
  const oda = s.factions.oda;
  const land = Object.keys(s.regions).filter(id => s.regions[id].controller === 'oda');
  const control = Object.fromEntries(regions.map(id => [id, s.regions[id].controller]));
  const persons = Object.fromEntries(people.map(id => {
    const p = s.persons[id];
    return [id, p ? { name: p.name, alive: p.alive, faction: p.faction, role: p.role } : null];
  }));
  return { head: oda.head, heirs: oda.heirs, land, control, persons,
    azaiRelation: relationKind(s, 'oda', 'azai'),
    corps: Object.values(s.theater_corps ?? {}).filter(c => c.faction === 'oda')
      .map(c => ({ commander: c.commander, regions: c.regions })) };
}

// 外交行動を起こさず、同盟関係の有無だけを変えて同じ月の判断を比較する。
function compareAlliance(state: State, cfg: ConfigValues, month: number) {
  const evaluate = (s: State) => {
    const scores: number[] = [];
    const [intents, log] = evaluateDecisions(s, cfg, new PurposeRNG(0), 0, month, c => {
      if (c.attacker === 'oda' && c.origin === 'omi_south' && c.target === 'omi_north') scores.push(c.score);
      return 0;
    });
    const selected = intents.some(i => 'attacker_id' in i && i.attacker_id === 'oda'
      && 'origin_region' in i && i.origin_region === 'omi_south' && i.target_region === 'omi_north');
    return { scores, selected, central: log.find(e => e.faction === 'oda')?.reason };
  };
  const withAlliance = evaluate(state);
  state.relations = state.relations.filter(r => !(r.kind === 'alliance' && r.between.length === 2
    && r.between.includes('oda') && r.between.includes('azai')));
  if (relationKind(state, 'oda', 'azai') !== null) throw new Error('織田・浅井の関係を除去できません');
  const reasons = attackReasons(state, cfg, month, 'oda', 'azai', 'omi_north');
  return { date: monthLabel(month), exhaustion: state.factions.oda.exhaustion,
    withAlliance, withoutAlliance: { ...evaluate(state), reasons } };
}

export function main() {
  const def = worlds().national_1560;
  const w = structuredClone(def.world) as State;
  const officialEnd = toIndex(w.period.end);
  w.period.end = [1583, 4];
  const engine = new IncidentEngine(w, { amplitude: 0, worldSeed: 0 });
  const first = toIndex(w.period.start);
  const checkpoints = new Set([officialEnd, monthIndex(1582, 5), monthIndex(1582, 6), target]);
  const months = new Map<string, number>();
  const changes = [];
  const comparison = [];
  const evaluated: { date: string; score: number; troops: number }[] = [];
  const north: { date: string; corps: string | null; troops: number; relation: string | null;
    blockedByDiplomacy: boolean }[] = [];
  let last = '';
  for (let m = first; m <= target; m++) {
    const south = 'omi_south', dest = 'omi_north';
    const fromSouth = engine.state.regions[south].controller === 'oda';
    let observed = false;
    let copy: State | undefined;
    // どの家でも最初の侵攻採点時は月初更新済み・出兵解決前。採点の加算は常に0。
    engine.ctx.invasionScore = c => {
      if (c.attacker === 'oda' && c.origin === south && c.target === dest) {
        evaluated.push({ date: monthLabel(m), score: c.score, troops: c.troops });
      }
      if (fromSouth && !observed) {
        observed = true;
        const { state, config } = engine;
        const troops = routeTroops(config, state.regions, south, dest,
          concentrationShares(state, config, 'oda', south, m).reduce((sum, [, n]) => sum + n, 0));
        const r = state.regions[dest];
        const holder = r.occupier ?? r.controller;
        if (holder === 'azai' && troops >= config.MIN_INVASION_TROOPS && relationKind(state, 'oda', holder) === 'alliance') {
          copy = structuredClone(state);
        }
        north.push({ date: monthLabel(m), corps: corpsOfRegion(state, south)?.commander ?? null,
          troops, relation: holder ? relationKind(state, 'oda', holder) : null,
          blockedByDiplomacy: corpsAttackBlockedByDiplomacy(state, 'oda', holder) });
      }
      return 0;
    };
    engine.stepMonth(m);
    if (copy) comparison.push(compareAlliance(copy, engine.config, m));
    if (fromSouth && !observed) throw new Error(monthLabel(m) + ' 判断時の観測なし');
    const state = engine.state;
    const view = snapshot(state);
    for (const c of view.corps) months.set(c.commander, (months.get(c.commander) ?? 0) + 1);
    const front = JSON.stringify(view);
    if (last !== front || checkpoints.has(m)) changes.push({ date: monthLabel(m), ...view });
    last = front;
  }

  // 北近江の合戦は当事者を出力する。地域が一致しただけで史実の合戦とは認定しない。
  const battles = engine.chronicle.filter(e => e.kind === 'battle' && e.region_id === 'omi_north')
    .map(e => ({ date: monthLabel(e.month_index), ...e.roles }));
  const launches = engine.chronicle.filter(e => e.kind === 'invasion_launched' && e.roles.attacker === 'oda')
    .map(e => ({ date: monthLabel(e.month_index), commander: e.roles.attacker_commander, target: e.region_id }));
  const minTroops = engine.config.MIN_INVASION_TROOPS;
  const open = north.filter(x => !x.blockedByDiplomacy);
  const enough = north.filter(x => x.troops >= minTroops);
  console.log(JSON.stringify({ version: RULE_VERSION, start: monthLabel(first), end: monthLabel(target),
    corpsMonths: Object.fromEntries(months), battles, launches, changes,
    approach: { minTroops, threshold: engine.config.INVASION_THRESHOLD, months: north.length,
      open: open.length, enough: enough.length, both: enough.filter(x => !x.blockedByDiplomacy).length,
      evaluated, comparison, north } }, null, 2));
}
