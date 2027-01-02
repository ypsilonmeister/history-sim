/** #503 二方面軍の編成後、当主・後継者の死亡だけを変える合成対照。 */
import { strict as assert } from 'node:assert';
import { IncidentEngine, monthIndex, type State, type Intervention } from '../src/engine/incident/index.ts';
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

export function main() {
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
