/** #503 二方面軍の編成後、当主・後継者の死亡だけを変える合成対照。 */
import { strict as assert } from 'node:assert';
import { evaluateIntents, resolveDefections, resolveRebellions } from '../src/engine/incident/repertoire.ts';
import { IncidentEngine, monthIndex, type State, type Intervention } from '../src/engine/incident/index.ts';
import { evaluateDecisions, resolveConflictsAndLaunch, resolveCampaignsAndBattles } from '../src/engine/incident/processes.ts';
import { factionTotalTroops } from '../src/engine/incident/state.ts';
import { person, region, twoSides } from '../src/test-fixtures/twoSides.ts';

const wings = ['east', 'west'];
const first = monthIndex(1, 1);

function world(partial: boolean): State {
  const s = twoSides();
  Object.assign(s.factions.a, { seat_region: 'home', heirs: ['child'], heir_status: partial ? 'partial' : 'known' });
  s.persons.child = { ...person('a'), role: 'retainer' };
  s.regions = {
    home: region('a', ['near']),
    near: region('a', ['home', ...wings]),
    border: region('b', [...wings]),
  };
  for (const id of wings) {
    s.persons[id] = { ...person('a'), role: 'retainer' };
    s.regions[id] = region('a', ['near', 'border'], { resource_bases: [id], garrison: 400 });
  }
  return s;
}

function observe(s: State) {
  return {
    status: s.factions.a.status, head: s.factions.a.head, troops: factionTotalTroops(s, 'a'),
    regions: Object.values(s.regions).filter(r => r.controller === 'a').length,
    commanders: Object.values(s.theater_corps ?? {}).filter(c => c.faction === 'a').map(c => c.commander).sort(),
    wings: wings.map(id => {
      const p = s.persons[id], r = s.regions[id];
      return { id, alive: p.alive, faction: p.faction, controller: r.controller,
        local: r.garrison + r.mobilizable_troops };
    }),
    newHouses: Object.keys(s.factions).filter(id => id !== 'a' && id !== 'b'),
  };
}

export function main(args: string[] = []) {
  if (args.includes('--troops')) return compareTroops();
  if (args.includes('--guardian')) return compareGuardian();
  if (args.includes('--authority')) return compareKin(true);
  if (args.includes('--kin')) return compareKin();
  for (const partial of [false, true]) {
    for (const losses of [[], ['child'], ['head_a'], ['head_a', 'child']]) {
      const interventions: Intervention[] = losses.map(person_id => ({
        kind: 'kill_person', month_index: first + 1, person_id,
      }));
      const engine = new IncidentEngine(world(partial), { worldSeed: 0, amplitude: 0, interventions });
      const history = [];
      for (let m = first; m <= first + 12; m++) {
        engine.stepMonth(m);
        history.push(observe(engine.state));
      }
      assert.deepEqual(history[0].commanders, wings);
      for (const id of losses) assert.equal(engine.state.persons[id].alive, false);
      console.log(JSON.stringify({ partial, losses, history }));
    }
  }
}

// #538 の論点を史実の人物から切り離す。候補A・Bは名前で追い、IDと登録順を別々に動かす。
const variants = ['none', 'single', 'tie', 'reverse', 'swap', 'olderB', 'minor', 'commanders'] as const;
type Variant = typeof variants[number];

function withKin(variant: Variant, connected: boolean, partial: boolean) {
  const s = world(partial);
  if (connected) {
    s.regions.east.neighbors.push('west');
    s.regions.west.neighbors.push('east');
  }
  s.factions.a.house = 'house_a';
  const kin = variant === 'none' ? [] : ['single', 'minor'].includes(variant) ? ['A'] : ['A', 'B'];
  if (variant === 'reverse') kin.reverse();
  const ids = kin.map(name => {
    const id = variant === 'commanders' ? (name === 'A' ? 'east' : 'west')
      : (name === 'A') !== (variant === 'swap') ? 'kin_1' : 'kin_2';
    s.persons[id] = { ...person('a'), role: 'retainer', name,
      minor: variant === 'minor', birth_month: variant === 'minor' ? -60 :
        variant === 'olderB' && name === 'B' ? -301 : -300 };
    return id;
  });
  s.lineage = {
    parentage: Object.fromEntries(ids.map(id => [id, { father: 'head_a' }])),
    memberships: ids.map(id => ({ person: id, house: 'house_a', kind: 'birth' })),
  };
  return s;
}

// 死亡月末の写しで東西を別々に攻める。旧指揮のみを戻し、兵・領有・所属には触れない。
function defense(s: State, previous: State['theater_corps']) {
  if (!s.factions.a.exists) return null;
  return wings.map(target => {
    const copy = structuredClone(s);
    const origin = copy.regions[target].neighbors.find(id => copy.regions[id].controller === 'b')!;
    if (previous) copy.theater_corps = structuredClone(previous);
    const e = new IncidentEngine(copy, { worldSeed: 0, amplitude: 0 });
    e.ctx.month_index = first + 1;
    e.state.campaigns.probe = {
      attacker: 'b', commander: 'head_b', origin, target, troops_active: 200,
      supply_carried: 50, supply_line_ok: true, phase: 'marching', contested: false,
      objective_outcome: null, launch_month: first + 1,
    };
    assert.ok(e.state.regions[origin].garrison >= 200);
    e.state.regions[origin].garrison -= 200;
    e.state.persons.head_b.active_campaign_id = 'probe';
    resolveCampaignsAndBattles(e.ctx);
    const battle = e.chronicle.find(ev => ev.kind === 'battle');
    assert.ok(battle);
    return battle.roles.defender_commander;
  });
}

function compareKin(authority = false) {
  for (const connected of [false, true]) for (const partial of [false, true]) for (const variant of variants) {
    if (authority && !(partial ? variant === 'none' : variant === 'single' || variant === 'minor')) continue;
    const engine = new IncidentEngine(withKin(variant, connected, partial), {
      worldSeed: 0, amplitude: 0,
      interventions: ['head_a', 'child'].map(person_id => ({ kind: 'kill_person', person_id, month_index: first + 1 })),
    });
    engine.stepMonth(first);
    const before = observe(engine.state);
    const old = structuredClone(engine.state.theater_corps);
    assert.equal(before.commanders.length, connected ? 1 : 2);
    const history = [];
    for (let m = first + 1; m <= first + 12; m++) {
      engine.stepMonth(m);
      const s = engine.state;
      const view = observe(s);
      const retained = before.commanders.filter(id => s.persons[id].alive && s.persons[id].faction === 'a'
        && s.regions[id].controller === 'a' && s.regions[id].resource_bases?.includes(id)
        && s.regions[id].garrison + s.regions[id].mobilizable_troops > 0);
      if (authority) {
        assert.equal(retained.length, before.commanders.length);
        compareAuthority(s, old, connected, partial, variant);
        break;
      }
      const probe = m === first + 1 ? {
        actual: defense(s, undefined),
        restored: !view.commanders.length && retained.length === before.commanders.length ? defense(s, old) : null,
      } : undefined;
      history.push({ ...view, probe, successor: view.head ? s.persons[view.head].name : null, retained });
    }
    assert.ok(!engine.state.persons.head_a.alive && !engine.state.persons.child.alive);
    if (authority) continue;
    console.log(JSON.stringify({ connected, partial, variant, before, history }));
  }
}

// 出兵案だけ別の写しで作り、実行段階は実年齢のまま照合する。
function sortie(s: State, previous: State['theater_corps'], mobilize: boolean, adultPlan: boolean) {
  const copy = structuredClone(s);
  if (mobilize) for (const id of wings) {
    const r = copy.regions[id];
    assert.ok(r.garrison === 200 && r.mobilizable_troops === 200);
    r.garrison -= 150;
    r.mobilizable_troops += 150;
  }
  if (previous) copy.theater_corps = structuredClone(previous);
  const e = new IncidentEngine(copy, { worldSeed: 0, amplitude: 0 });
  e.ctx.month_index = first + 2;
  const plan = structuredClone(e.state);
  if (adultPlan) {
    const head = plan.factions.a.head;
    assert.ok(head && plan.persons[head].minor);
    plan.persons[head].minor = false;
  }
  const [intents, trace] = evaluateDecisions(plan, e.config, e.ctx.rng, 0, e.ctx.month_index);
  const existing = new Set(Object.keys(e.state.campaigns));
  resolveConflictsAndLaunch(e.ctx, intents);
  const rejected = e.chronicle.filter(ev => ev.kind === 'intent_rejected').map(ev => ev.outcome);
  return { intents, trace, rejected, launched: Object.entries(e.state.campaigns)
    .filter(([id, c]) => !existing.has(id) && c.attacker === 'a')
    .map(([, c]) => [c.origin, c.commander, c.troops_active]) };
}

function compareAuthority(s: State, old: State['theater_corps'], connected: boolean, partial: boolean, variant: Variant) {
  const modes = variant === 'single' ? ['default'] : ['default', 'restore'];
  if (variant === 'minor') modes.push('adultPlan', 'adultPlanWithCorps');
  for (const guard of variant === 'single' ? [false] : [false, true]) {
    const defenders = defense(s, guard ? old : undefined);
    for (const mobilize of [false, true]) for (const mode of modes) {
      const result = sortie(s, mode === 'restore' || mode === 'adultPlanWithCorps' ? old : undefined,
        mobilize, mode.startsWith('adultPlan'));
      console.log(JSON.stringify({ connected, partial, variant, head: s.factions.a.head, guard,
        mobilize, mode, defense: defenders, ...result }));
    }
  }
}

// 直接の父は死亡。祖父の所属・能力を固定して父系の記録だけを変える。
function compareGuardian() {
  for (const linked of [false, true]) for (const split of [false, true]) {
    for (const heir of ['minor', 'single'] as const) {
      const initial = withKin(heir, false, false);
      initial.persons.grand = { ...person('a'), role: 'retainer', birth_month: -700 };
      if (linked) initial.lineage!.parentage!.head_a = { father: 'grand' };
      if (split) {
        initial.regions.border.neighbors = ['east'];
        initial.regions.west.neighbors = ['near', 'border2'];
        initial.regions.border2 = region('b', ['west']);
      }
      const e = new IncidentEngine(initial, { worldSeed: 0, amplitude: 0,
        interventions: ['head_a', 'child'].map(person_id => ({ kind: 'kill_person', person_id, month_index: first + 1 })) });
      e.stepMonth(first);
      assert.deepEqual(observe(e.state).commanders, wings);
      const old = structuredClone(e.state.theater_corps);
      e.stepMonth(first + 1);
      const s = e.state;
      assert.equal(s.factions.a.head, 'kin_1');
      assert.equal(!!s.persons.kin_1.minor, heir === 'minor');
      for (const restore of heir === 'minor' ? [false, true] : [false]) {
        const corps = restore ? old : undefined;
        console.log(JSON.stringify({ heir, linked, split, restore, authority: s.factions.a.de_facto_leader ?? null,
          commanders: observe(s).commanders, defense: defense(s, corps), ...sortie(s, corps, true, false),
          disputes: [80, 35, 10].map(loyalty => dispute(s, corps, loyalty)).concat(dispute(s, corps, 11, 10)) }));
      }
    }
  }
}

function dispute(s: State, corps: State['theater_corps'], loyalty: number, west = loyalty) {
  const copy = structuredClone(s);
  if (corps) copy.theater_corps = structuredClone(corps);
  copy.persons.east.stats.loyalty = loyalty;
  copy.persons.west.stats.loyalty = west;
  const months = [];
  const transfers = [];
  if (!corps) {
    const run = new IncidentEngine(structuredClone(copy), { worldSeed: 0, amplitude: 0 });
    for (let m = first + 2; m < first + 14; m++) {
      run.stepMonth(m);
      months.push(observe(run.state));
    }
    for (const ev of run.chronicle) if (ev.kind === 'rebellion_succeeded' || ev.kind === 'defection_succeeded') {
      transfers.push({ kind: ev.kind, month: ev.month_index, roles: ev.roles, outcome: ev.outcome });
    }
  }
  const e = new IncidentEngine(copy, { worldSeed: 0, amplitude: 0 });
  e.ctx.month_index = first + 2;
  const plans = evaluateIntents(e.state, e.config, e.ctx.rng, 0, e.ctx.month_index).filter(i => i.kind === 'rebellion');
  resolveRebellions(e.ctx, plans);
  return { loyalty: [loyalty, west], challengers: plans.map(i => i.person_id), events: e.chronicle.map(ev => [ev.kind, ev.outcome]),
    after: observe(e.state), months, transfers };
}

// 幼主継承直後から分岐。出陣中の兵は現地から差し引き、離反の案は毎回エンジンに作らせる。
function compareTroops() {
  const e = new IncidentEngine(withKin('minor', false, false), { worldSeed: 0, amplitude: 0,
    interventions: ['head_a', 'child'].map(person_id => ({ kind: 'kill_person', person_id, month_index: first + 1 })) });
  e.stepMonth(first);
  assert.deepEqual(observe(e.state).commanders, wings);
  const old = structuredClone(e.state.theater_corps);
  e.stepMonth(first + 1);
  assert.equal(e.state.factions.a.head, 'kin_1');
  assert.deepEqual(observe(e.state).commanders, []);
  for (const strongerSeat of [false, true]) for (const both of [false, true]) {
    const copy = structuredClone(e.state);
    if (strongerSeat) copy.regions.home.kokudaka++;
    for (const id of both ? wings : ['east']) Object.assign(copy.persons[id].stats, { loyalty: 10, ambition: 70 });
    const run = new IncidentEngine(copy, { worldSeed: 0, amplitude: 0 });
    const months = [];
    for (let m = first + 2; m < first + 14; m++) {
      run.stepMonth(m);
      months.push({ ...observe(run.state), owners: Object.fromEntries(Object.entries(run.state.regions)
        .map(([id, r]) => [id, r.controller])) });
    }
    console.log(JSON.stringify({ strongerSeat, both, months }));
  }
  for (const command of ['none', 'new', 'old']) for (const base of [false, true])
  for (const deployed of [null, 'mobilizable_troops', 'garrison'] as const) for (const subverted of [false, true])
  for (const ambition of [69, 70]) for (const loyalty of [10, 36]) {
    const s = structuredClone(e.state);
    if (command !== 'none') {
      s.theater_corps = structuredClone(old);
      if (command === 'new') for (const c of Object.values(s.theater_corps!)) c.commander_since = first + 1;
    }
    const p = s.persons.east;
    Object.assign(p.stats, { loyalty, ambition });
    if (!base) delete s.regions.east.resource_bases;
    if (subverted) p.subverted_by = 'b';
    if (deployed) {
      s.regions.east[deployed] -= 100;
      assert.ok(s.regions.east[deployed] >= 0);
      s.campaigns.out = {
        attacker: 'a', commander: 'east', origin: 'east', target: 'border', troops_active: 100,
        supply_carried: 0, supply_line_ok: true, phase: 'besieging', contested: false,
        objective_outcome: null, launch_month: first + 1,
      };
      p.active_campaign_id = 'out';
    }
    const run = new IncidentEngine(s, { worldSeed: 0, amplitude: 0 });
    run.ctx.month_index = first + 2;
    const plans = evaluateIntents(run.state, run.config, run.ctx.rng, 0, run.ctx.month_index)
      .filter(i => i.kind === 'defection');
    resolveDefections(run.ctx, plans);
    const after = run.state;
    const troops = Object.fromEntries(Object.keys(after.factions).map(id => [id, factionTotalTroops(after, id)]));
    assert.equal(Object.values(troops).reduce((a, b) => a + b, 0), 2000);
    const regions = Object.fromEntries(Object.entries(after.regions).map(([id, r]) =>
      [id, [r.controller, r.garrison + r.mobilizable_troops]]));
    console.log(JSON.stringify({ command, base, deployed, subverted, ambition, loyalty, plans,
      events: run.chronicle.map(ev => ev.kind), leader: after.persons.east.faction, troops, regions }));
  }
}
