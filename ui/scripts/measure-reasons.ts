// #291（§11-100）理由のない攻めへの減点の測定。
// node scripts/run-ts.mjs scripts/measure-reasons.ts <侵攻の減点>:<浸透の減点>[:<期間>[:<上野>[:<里見>]]] ...
// 上野は、由良・箕輪長野の立場の置き方。省略すると関係を置かない（現行のデータ）。
//   uesugi: 1560-05 から上杉と同盟（反実仮想）
//   hojo: 1560-05 から北条に従属したまま
//   switch: 1560-05 は北条に従属、1560-09 に離れて上杉と同盟（測定側で関係を置き換える）
// 里見に satomi と書くと、里見を上総・安房に置き、相模と上総を海路でつなぎ、北条と戦争にする（§11-101。データには置いていない）。
import { worlds } from '../src/data/worlds.ts';
import { IncidentConfig, IncidentEngine, monthIndex, type ConfigValues, type State } from '../src/engine/incident/index.ts';
import { evaluate } from '../src/engine/integration/projection.ts';
import { monthLabel } from '../src/engine/integration/text.ts';
import { setPairRelation } from '../src/engine/incident/relations.ts';
import { initial } from '../src/integration/owariRun.ts';
import { national } from './measure-front-continuity.ts';

/** 測定用の里見（§11-101）。能力値は調整値、資源は他国と同じ標準値のまま。 */
function placeSatomi(world: State) {
  const head = 'satomi-yoshihiro';
  const { houses, memberships } = world.lineage ?? {};
  if (!houses || !memberships) throw new Error('全国版の世界に系譜がない');
  world.factions.satomi = {
    exists: true, status: 'active', head, heir_status: 'unknown', heirs: [], house: 'satomi-house', home_region: 'kazusa',
    treasury_supply: 0, maintainable_troops: 0, exhaustion: 0, name: '里見', stub: { replace_with: 'satomi', schedule: [] },
  };
  world.persons[head] = {
    name: '里見義弘', alive: true, faction: 'satomi', role: 'head', active_campaign_id: null, birth_month: monthIndex(1525, 1),
    stats: { leadership: 72, valor: 70, intellect: 66, politics: 64, loyalty: 70, ambition: 66 },
  };
  houses['satomi-house'] = {};
  memberships.push({ person: head, house: 'satomi-house', kind: 'birth', from: null, to: null });
  for (const region of ['kazusa', 'awa_boso']) {
    world.regions[region].controller = 'satomi';
    delete world.regions[region].provisional;
  }
  world.regions.kazusa.neighbors.push('sagami');
  world.regions.sagami.neighbors.push('kazusa');
  world.relations.push({ between: ['hojo', 'satomi'], kind: 'war' });
}

function measure(condition: string) {
  const [invasion, infiltration, window = '24', kozuke = 'none', satomi = 'none'] = condition.split(':');
  if (!['none', 'uesugi', 'hojo', 'switch'].includes(kozuke)) throw new Error(`上野の置き方が不明: ${kozuke}`);
  if (!['none', 'satomi'].includes(satomi)) throw new Error(`里見の置き方が不明: ${satomi}`);
  const overrides: Partial<ConfigValues> = {
    UNMOTIVATED_INVASION_PENALTY: Number(invasion), UNMOTIVATED_INFILTRATION_PENALTY: Number(infiltration),
    REASON_WINDOW_MONTHS: Number(window),
  };
  const world: State = structuredClone(worlds().national_1560.world);
  for (const fid of kozuke === 'none' ? [] : ['yura', 'nagano-minowa']) {
    const kind = kozuke === 'uesugi' ? 'alliance' : 'subordinate';
    world.relations.push({ between: [fid, kozuke === 'uesugi' ? 'uesugi' : 'hojo'].sort(), kind });
  }
  if (satomi === 'satomi') placeSatomi(world);
  // 仮勢力の予定では置けない。どちらの家も開始月に当主が病死し、動ける当主がいないため見送られる。
  const switchSides = (engine: IncidentEngine) => {
    const step = engine.stepMonth.bind(engine);
    engine.stepMonth = (month) => {
      if (month === monthIndex(1560, 9)) {
        for (const fid of ['yura', 'nagano-minowa']) {
          setPairRelation(engine.ctx, [], fid, 'hojo', null);
          setPairRelation(engine.ctx, [], fid, 'uesugi', 'alliance');
        }
      }
      step(month);
    };
  };
  const { report, run, observation, facts } = national(overrides, kozuke === 'switch' ? switchSides : undefined, 0, 0, world);
  const holders = (region: string) => {
    const changes: string[] = [];
    let last: string | null | undefined;
    for (let m = run.first; m <= run.last; m++) {
      const holder = observation.controller(region, m);
      if (holder !== last) changes.push(`${monthLabel(m)} ${holder}`);
      last = holder;
    }
    return changes;
  };
  const battles = (attacker: string, region: string) => run.chronicle.filter((i) =>
    i.kind === 'battle' && i.roles.attacker === attacker && i.region_id === region).length;
  const owari = new IncidentEngine(initial, { config: new IncidentConfig(overrides) });
  const { checks } = evaluate(owari.run(), owari.chronicle);
  const kozukeHolders = Object.fromEntries(['kozuke_east', 'kozuke_west'].map((r) => [r, holders(r)]));
  return {
    condition, passed: report.summary.passed, required: report.summary.required,
    items: Object.entries(report.statuses).filter(([, s]) => s.startsWith('合格')).map(([id]) => id.slice(6)).join(' '),
    targets: report.targets, facts, battles: report.battles,
    controlChanges: run.chronicle.filter((i) => i.kind === 'control_changed').length,
    unhistorical: {
      'asakura>omi_north': battles('asakura', 'omi_north'), 'rokkaku>omi_north': battles('rokkaku', 'omi_north'),
      'wakasa-takeda>echizen': battles('wakasa-takeda', 'echizen'), 'rokkaku>mino': battles('rokkaku', 'mino'),
    },
    holders: Object.fromEntries(['omi_north', 'mino', 'omi_south', 'suruga', 'echigo'].map((r) => [r, holders(r)])),
    kozukeHolders,
    brokenAlliances: run.chronicle.filter((i) => i.kind === 'alliance_dissolved').slice(0, 5)
      .map((i) => `${monthLabel(i.month_index)} ${(i.roles.factions as string[]).join('-')}`),
    owariFailed: Object.entries(checks).filter(([, ok]) => !ok).map(([id]) => id),
  };
}

export function main(conditions: string[]) {
  for (const condition of conditions) console.log(JSON.stringify(measure(condition)));
}
