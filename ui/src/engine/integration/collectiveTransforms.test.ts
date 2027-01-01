import { describe, expect, it } from 'vitest';
import { collectiveMandate } from '../incident/collectiveDiplomacy.ts';
import { IncidentEngine, validateInvariants } from '../incident/index.ts';
import { relationKind } from '../incident/relations.ts';
import type { DiplomaticPurpose, State } from '../incident/types.ts';
import { anonymizedWorld, timeShiftedWorld } from './transforms.ts';
import { toyWorld } from '../../../scripts/measure-kaga-asakura.ts';
import { START } from '../../test-fixtures/twoSides.ts';

function makeWorld(assent: true | false | null = true): State {
  const { w } = toyWorld(true, true, 'hostile');
  const f = w.factions.a;
  f.head = null; f.status = 'regency'; w.persons['head-a'].role = 'retainer';
  const purposes: DiplomaticPurpose[] = ['make_peace','renew_peace','propose_alliance','accept_alliance'];
  f.collective_diplomacy = { active: true, generation: 'g-a', revision: 'r1', mandates: purposes.map(p => ({
    id: p, generation: 'g-a', revision: 'r1', counterpart: 'b', purpose: p,
    from_month: START, expires_month: START + 12, assent,
  })) };
  validateInvariants(w);
  return w;
}
function run(w: State, a: string, b: string, start: number) {
  const e = new IncidentEngine(w, { amplitude: 0, worldSeed: 0 });
  const result = [];
  for (let m = start; m < start + 6; m++) {
    e.stepMonth(m);
    validateInvariants(e.state);
    result.push([relationKind(e.state, a, b), e.state.factions[a].exists, e.state.factions[a].head]);
  }
  return { result, invasions: e.chronicle.filter(r => r.kind === 'invasion_launched' && r.roles.attacker === a).length };
}

describe('collective diplomacy through real integration transforms', () => {
  it.each([true,false,null] as const)('preserves half-open validity and %s assent through both transforms', assent => {
    const before = makeWorld(assent); const frozen = JSON.stringify(before);
    const { world, maps } = anonymizedWorld(before);
    const shifted = timeShiftedWorld(world, 100).world;
    validateInvariants(world); validateInvariants(shifted);
    const [a,b] = [maps.factions.a, maps.factions.b];
    const check = (w: State, a: string, b: string, start: number) => [-1,0,11,12].map(n =>
      collectiveMandate(w.factions[a], b, 'make_peace', start + n).assent);
    expect(check(before,'a','b',START)).toEqual([null,assent,assent,null]);
    expect(check(world,a,b,START)).toEqual(check(before,'a','b',START));
    expect(check(shifted,a,b,START+1200)).toEqual(check(before,'a','b',START));
    const m = shifted.factions[a].collective_diplomacy!.mandates[0];
    expect(m).toMatchObject({ counterpart:b, generation:'g-a', revision:'r1', id:'make_peace', from_month:START+1200, expires_month:START+1212 });
    expect(JSON.stringify(before)).toBe(frozen);
  });
  it('keeps counterpart generation binding and duplicate uncertainty after transforms', () => {
    const w = makeWorld();
    const f = w.factions.b; f.head = null; f.status = 'regency'; w.persons['head-b'].role = 'retainer';
    f.collective_diplomacy = { active:true, generation:'g-b', revision:'r1', mandates:[] };
    const m = w.factions.a.collective_diplomacy!.mandates[0]; m.counterpart_generation = 'g-b';
    const { world, maps } = anonymizedWorld(w);
    const w2 = timeShiftedWorld(world, 100).world;
    validateInvariants(w2);
    const [a,b] = [maps.factions.a, maps.factions.b];
    const check = (generation: string) => collectiveMandate(w2.factions[a],b,'make_peace',START+1200,generation).assent;
    expect(check('g-b')).toBe(true); expect(check('g-replaced')).toBeNull();
    w2.factions[a].collective_diplomacy!.mandates.push({ ...w2.factions[a].collective_diplomacy!.mandates[0], id:'duplicate',assent:false });
    expect(check('g-b')).toBeNull();
  });
  it('rewrites a retained peace head reference without changing collective identity', () => {
    const w = makeWorld();
    w.relations[0].kind = 'truce';
    w.relations[0].mutual_peace = { heads:[null,'head-b'], collective_authorities:[{ generation:'g-a',revision:'r1' },null] };
    const { world, maps } = anonymizedWorld(w);
    expect(world.relations[0].mutual_peace).toEqual({ heads:[null,maps.persons['head-b']], collective_authorities:[{ generation:'g-a',revision:'r1' },null] });
    validateInvariants(world);
  });
  it('real engine: peace then alliance, same result after transform and time shift, no collective invasions', () => {
    const w = makeWorld(); const { world, maps } = anonymizedWorld(w);
    const [a,b] = [maps.factions.a, maps.factions.b];
    const base = run(w,'a','b',START);
    expect(base.result.slice(0,2)).toEqual([['truce',true,null],['alliance',true,null]]);
    expect(base.invasions).toBe(0);
    expect(run(world,a,b,START)).toEqual(base);
    expect(run(timeShiftedWorld(world,100).world,a,b,START+1200)).toEqual(base);
  });
});
