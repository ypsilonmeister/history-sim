/** #503: current-main synthetic control, separate a succession decision from local autonomy.
 * No historical person, event date or custom independence destination is injected. */
import { strict as assert } from 'node:assert';
import { IncidentEngine, monthIndex, type State } from '../src/engine/incident/index.ts';
import { factionTotalTroops } from '../src/engine/incident/state.ts';
import { evaluateIntents, resolveDefections, resolveRebellions } from '../src/engine/incident/repertoire.ts';
import { person, region, twoSides } from '../src/test-fixtures/twoSides.ts';

const first = monthIndex(1, 1);
const wings = ['east', 'west'] as const;
function initial(age: 'adult' | 'minor', guardian: boolean, connected: boolean): State {
  const s = twoSides();
  Object.assign(s.factions.a, { seat_region: 'home', home_region: 'home', house: 'house_a', heirs: ['child'], heir_status: 'known' });
  s.persons.child = { ...person('a'), role: 'retainer' };
  s.persons.kin = { ...person('a'), role: 'retainer', minor: age === 'minor', birth_month: age === 'minor' ? -60 : -300 };
  s.persons.grand = { ...person('a'), role: 'retainer', birth_month: -700 };
  s.lineage = {
    parentage: { kin: { father: 'head_a' }, ...(guardian ? {head_a:{father:'grand'}} : {}) },
    memberships: [{ person: 'kin', house: 'house_a', kind: 'birth' }],
  };
  s.regions = {
    home: region('a', ['near']), near: region('a', ['home', ...wings]),
    border: region('b', [...wings]),
  };
  for (const id of wings) {
    s.persons[id] = { ...person('a'), role: 'retainer' };
    s.regions[id] = region('a', ['near', 'border'], {resource_bases:[id], garrison:400});
  }
  if (connected) {
    s.regions.east.neighbors.push('west');
    s.regions.west.neighbors.push('east');
  }
  return s;
}

function snapshot(s: State) {
  return {
    head:s.factions.a.head, guardian:s.factions.a.guardian ?? null,
    status:s.factions.a.status,
    corps:Object.values(s.theater_corps ?? {}).filter(c=>c.faction==='a')
      .map(c=>({commander:c.commander,hq:c.hq,regions:c.regions,formed:c.formed_month,since:c.commander_since})),
    owners:Object.fromEntries(Object.entries(s.regions).map(([id,r])=>[id,r.controller])),
    people:Object.fromEntries(wings.map(id=>[id,s.persons[id].faction])),
    troops:Object.fromEntries(Object.keys(s.factions).map(id=>[id,factionTotalTroops(s,id)])),
  };
}
const total = (s:State) => Object.keys(s.factions).reduce((n,f)=>n+factionTotalTroops(s,f),0);

function rebellionProbe() {
  for(const kin of [false,true]) for(const loyalty of [10,25]) {
    const start=initial('adult',false,false);
    if(kin) start.lineage!.memberships!.push({person:'east',house:'house_a',kind:'birth'});
    const e=new IncidentEngine(start,{worldSeed:0,amplitude:0});
    e.stepMonth(first);
    const s=e.state;
    assert.equal(s.factions.a.head,'head_a');
    assert.equal(s.factions.a.heirs?.[0],'child');
    assert.ok(snapshot(s).corps.some(c=>c.commander==='east'));
    Object.assign(s.persons.east.stats,{loyalty,ambition:90,leadership:100,intellect:100});
    s.factions.a.exhaustion=60;
    e.ctx.month_index=first+1;
    const plans=evaluateIntents(s,e.config,e.ctx.rng,0,e.ctx.month_index).filter(i=>i.kind==='rebellion');
    resolveRebellions(e.ctx,plans);
    console.log(JSON.stringify({kin,loyalty,plans,events:e.chronicle.filter(ev=>ev.month_index===first+1)
      .map(ev=>({kind:ev.kind,roles:ev.roles,outcome:ev.outcome})),
      head:s.factions.a.head,heirs:s.factions.a.heirs,heirStatus:s.factions.a.heir_status,
      oldHeadAlive:s.persons.head_a.alive,childAlive:s.persons.child.alive,childFaction:s.persons.child.faction}));
  }
}

export function main(args:string[] = []) {
  if(args.includes('--rebellion')) return rebellionProbe();
  for (const age of ['adult','minor'] as const) for (const guardian of [false,true]) for (const connected of [false,true]) {
    const state = initial(age,guardian,connected);
    const e=new IncidentEngine(state,{worldSeed:0,amplitude:0,
      interventions:['head_a','child'].map(person_id=>({kind:'kill_person' as const,person_id,month_index:first+1}))});
    e.stepMonth(first);
    const initialView=snapshot(e.state);
    assert.equal(initialView.corps.length,connected?1:2);
    e.stepMonth(first+1);
    assert.equal(e.state.factions.a.head,'kin');
    const succession=snapshot(e.state);
    for (const low of [[],['east'],['east','west']]) {
      const branch=structuredClone(e.state);
      for(const pid of low) Object.assign(branch.persons[pid].stats,{loyalty:10,ambition:70});
      // Same state but separate resolution-only branch detects transport/ownership accounting without monthly replenishment.
      const direct=new IncidentEngine(structuredClone(branch),{worldSeed:0,amplitude:0});
      direct.ctx.month_index=first+2;
      const totalBefore=total(direct.state);
      const plans=evaluateIntents(direct.state,direct.config,direct.ctx.rng,0,direct.ctx.month_index)
        .filter(i=>i.kind==='defection');
      resolveDefections(direct.ctx,plans);
      const totalAfter=total(direct.state);
      assert.equal(totalAfter,totalBefore);
      const run=new IncidentEngine(branch,{worldSeed:0,amplitude:0});
      const monthEnds=[];
      const alliances: import('../src/engine/incident/probes.ts').AllianceProbeEvent[] = [];
      run.ctx.allianceProbe = ev => { if ([ev.proposer,ev.target].every(id=>id.startsWith('fac_ind_'))) alliances.push(ev); };
      for(let m=first+2;m<first+14;m++) {
        run.stepMonth(m); monthEnds.push(snapshot(run.state));
      }
      console.log(JSON.stringify({age,guardian,connected,low,initial:initialView,succession,
        direct:{plans,events:direct.chronicle.map(ev=>({kind:ev.kind,roles:ev.roles,outcome:ev.outcome})),totalBefore,totalAfter,after:snapshot(direct.state)},
        monthEnds,alliances,relations:run.state.relations,conflicts:run.chronicle.filter(ev=>ev.kind==='battle')}));
    }
  }
}
