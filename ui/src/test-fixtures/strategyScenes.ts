/**
 * 戦略判断（Issue #226）の段階2で固定する4場面の小さな世界（Issue #235）。
 * 数値はすべて人工の仮値で、史実の主張ではない。期待する判断列は docs/STRATEGY_SCENES_235.md。
 * 判断を見る勢力は常に a。a の攻略目標の候補が各月で高々1地域になるように組んである。
 */
import type { Faction, Intervention, Person, Region, State } from '../engine/incident/index.ts';
import { faction, person, region, START } from './twoSides.ts';

export interface StrategyScene {
  state: State;
  interventions: Intervention[];
}

const someone = (fid: string, stats: Record<string, number> = {}, extra: Partial<Person> = {}): Person => {
  const base = person(fid);
  return { ...base, ...extra, stats: { ...base.stats, ...stats } };
};
const stubbed = (head: string, schedule: NonNullable<Faction['stub']>['schedule'] = []): Faction =>
  ({ ...faction(head), stub: { replace_with: 'test', schedule } });

/** 積極的で知略・政治の高い当主。侵攻・調略・同盟のどれも閾値に届きうる。 */
const HEAD_A = { ambition: 80, leadership: 60, intellect: 90, politics: 80 };
const FRONT: Partial<Region> = { population: 20000, garrison: 1000, mobilizable_troops: 1000, supply_stock: 300 };
const STRONG: Partial<Region> = { population: 60000, garrison: 3000, supply_stock: 600 };

function world(months: number, parts: Pick<State, 'factions' | 'persons' | 'regions'> & Partial<State>): State {
  return { period: { start: START, end: START + months - 1 }, relations: [], campaigns: {}, ...parts };
}

/** 場面1: r2 の守備隊は薄く見えるが、臨時招集が厚く a は撃退される。別の手段が1つだけ残る。 */
export function repulseScene(means: 'intrigue' | 'alliance'): StrategyScene {
  const state = world(6, {
    factions: { a: faction('head_a'), b: faction('head_b') },
    persons: { head_a: someone('a', HEAD_A), head_b: someone('b', { ambition: 0, leadership: 70, intellect: 20 }) },
    regions: {
      r1: region('a', ['r2'], FRONT),
      r2: region('b', ['r1'], { population: 16000, garrison: 300, mobilizable_troops: 1300, supply_stock: 300 }),
    },
  });
  if (means === 'intrigue') {
    for (const id of ['ret_b1', 'ret_b2']) {
      state.persons[id] = someone('b', { ambition: 30, intellect: 20, loyalty: 55 }, { role: 'retainer' });
    }
    state.relations.push({ between: ['a', 'b'], kind: 'hostile' });
  } else {
    // 同盟の相手は目標の保持者 b ではなく、b を共通の敵とする d（b と結ぶと目標そのものが消える）
    state.factions.b = stubbed('head_b');
    state.regions.r2.mobilizable_troops = 2500;
    state.regions.r2.neighbors.push('r3');
    state.factions.d = faction('head_d');
    state.persons.head_d = someone('d', { ambition: 0, politics: 25 });
    state.regions.r3 = region('d', ['r2']);
    state.relations.push({ between: ['a', 'b'], kind: 'hostile' }, { between: ['b', 'd'], kind: 'hostile' });
  }
  return { state, interventions: [] };
}

/** 場面2: 目標 r2 が、自領化・友好化・隣接喪失のいずれかで目標でなくなる。 */
export function goalEndScene(end: 'conquered' | 'friendly' | 'cut_off'): StrategyScene {
  const state = world(end === 'conquered' ? 5 : 4, {
    factions: { a: faction('head_a'), b: faction('head_b') },
    persons: { head_a: someone('a', HEAD_A), head_b: someone('b', { ambition: 0 }) },
    regions: {
      r1: region('a', ['r2'], FRONT),
      r2: region('b', ['r1', 'r3'], end === 'conquered' ? { garrison: 50 } : STRONG),
      r3: region('b', ['r2'], { population: 1000, garrison: 50 }),
    },
  });
  if (end === 'cut_off') {
    // r0 - r1 - r2 の一列。b が r1 を取ると、r2 は a の領地に隣接しなくなる
    state.factions.b = stubbed('head_b', [
      { id: 'cut', month_index: START + 1, action: 'invade', origin: 'r2', target: 'r1' }]);
    state.regions = {
      r0: region('a', ['r1'], FRONT),
      r1: region('a', ['r0', 'r2'], { population: 1000, garrison: 50 }),
      r2: region('b', ['r1'], { ...STRONG, mobilizable_troops: 2000 }),
    };
  }
  const interventions: Intervention[] = end === 'friendly'
    ? [{ month_index: START + 1, kind: 'set_relation', between: ['a', 'b'], relation: 'alliance' }] : [];
  return { state, interventions };
}

/** 場面3: 場面1（調略）で撃退された a の当主が死に、拡張志向の低い成人の後継が継ぐ。 */
export function successionScene(): StrategyScene {
  const { state } = repulseScene('intrigue');
  Object.assign(state.factions.a, { heirs: ['heir_a'], heir_status: 'known' });
  state.persons.heir_a = someone('a', { ambition: 20, leadership: 40, intellect: 40, politics: 60 }, { role: 'heir' });
  return { state, interventions: [{ month_index: START + 2, kind: 'kill_person', person_id: 'head_a' }] };
}

/** 場面4: r2 が堅くどの手段も届かない間に、占領の定着・守備戦・当主の死と継承が起きる。 */
export function waitScene(): StrategyScene {
  const state = world(6, {
    factions: {
      a: { ...faction('head_a'), heirs: ['heir_a'], heir_status: 'known' },
      b: stubbed('head_b', [{
        id: 'raid', month_index: START + 2, action: 'invade', origin: 'r2', target: 'r1', commit_percent: 20 }]),
    },
    persons: {
      head_a: someone('a', HEAD_A),
      heir_a: someone('a', {}, { role: 'heir' }),
      cmd_a: someone('a', { leadership: 60 }, { role: 'retainer', active_campaign_id: 'cmp-occ' }),
      head_b: someone('b'),
    },
    regions: {
      r1: region('a', ['r2', 'r3'], FRONT),
      r2: region('b', ['r1'], { population: 80000, garrison: 4000, mobilizable_troops: 2000, supply_stock: 800 }),
      r3: region('a', ['r1'], {
        controller: null, garrison: 0, occupier: 'a', occupying_campaign_id: 'cmp-occ', occupation_months: 1 }),
    },
    campaigns: {
      'cmp-occ': {
        attacker: 'a', commander: 'cmd_a', origin: 'r1', target: 'r3', troops_active: 300, supply_carried: 100,
        supply_line_ok: true, phase: 'occupying', contested: false, objective_outcome: 'occupied',
        launch_month: START - 1, last_incident_id: null,
      },
    },
  });
  return { state, interventions: [{ month_index: START + 3, kind: 'kill_person', person_id: 'head_a' }] };
}
