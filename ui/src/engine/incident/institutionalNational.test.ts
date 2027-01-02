import { describe, expect, it } from 'vitest';
import { nationalWorld } from '../../data/worlds/national.ts';
import { INSTITUTIONAL_INPUT, evidenceOnlyInput, institutionalWorld } from '../../data/worlds/institutional.tsx';
import { InstitutionalNationalDriver, institutionalProjection, transformedInstitutionalInput, type InstitutionalInput } from './institutionalNational.ts';
import { IncidentEngine, monthIndex, validateInvariants, type State } from './index.ts';
import { relationKind } from './relations.ts';
import { factionTotalTroops } from './state.ts';
import { anonymizedWorld, timeShiftedWorld } from '../integration/transforms.ts';
import { runWithNaming } from '../integration/runner.ts';

const start=monthIndex(1560,5),w=()=>nationalWorld().world;
const inpt=(overrides:Partial<InstitutionalInput>={})=>({...structuredClone(INSTITUTIONAL_INPUT),...overrides});
const driver=(i:InstitutionalInput=inpt())=>InstitutionalNationalDriver.start(institutionalProjection(w(),i),{worldSeed:0,amplitude:0});
const group=INSTITUTIONAL_INPUT.group,owner=INSTITUTIONAL_INPUT.grantor,seat=INSTITUTIONAL_INPUT.defense!.seat;
function step(d:InstitutionalNationalDriver,n=8,offset=0){for(let m=start+offset;m<start+offset+n;m++)d.stepMonth(m);}
const civil=(d:InstitutionalNationalDriver)=>d.core.state.institutional_case!;
const stage=(d:InstitutionalNationalDriver)=>civil(d).civilLedger.at(-1)?.stage;
const control=(s:State)=>Object.fromEntries(Object.entries(s.regions).map(([id,r])=>[id,r.controller]));
describe('national institutional interaction, model and evidence separated',()=>{
  it('conserves provisional parent assets, keeps the face unassigned, no fictional commander or default mutation',()=>{
    const old=structuredClone(w()),p=institutionalProjection(w(),inpt());
    expect(p.regions.kaga.controller).toBeNull();
    expect(p.regions[seat].controller).toBe(group);
    for(const key of ['population','kokudaka','garrison','mobilizable_troops','supply_stock','appraised_kokudaka'] as const)
      expect(p.regions.kaga[key]!+p.regions[seat][key]!).toBe(old.regions.kaga[key]);
    expect(p.factions[group]).toMatchObject({head:null,maintainable_troops:0,treasury_supply:0});
    expect(p.persons).toEqual(old.persons);
    expect(p.relations).toEqual(old.relations);
    expect(p.regions.echizen.neighbors).toContain(seat);
    expect(p.regions.echizen.neighbors).not.toContain('kaga');
    expect(w()).toEqual(old);
    validateInvariants(p);
  });
  it('runs a real national battle then independently fulfills truce and civil licence without forced dates',()=>{
    const d=driver();step(d,3);const priorTreasury=d.core.state.factions[group].treasury_supply;
    for(let m=start+3;m<start+12;m++)d.stepMonth(m);
    const s=d.core.state,c=civil(d);
    const clash=d.core.chronicle.find(e=>e.kind==='battle'&&e.region_id===seat);
    expect(clash).toBeDefined();
    const hostile=d.core.chronicle.find(e=>e.outcome.reason==='observed_local_conflict');
    expect(hostile?.causal_links).toContain(clash!.incident_id);
    expect(s.regions[seat].controller).toBe(owner);
    expect(relationKind(s,group,owner)).toBe('truce');
    expect(c.peaceLedger.some(e=>e.stage==='fulfilled')).toBe(true);
    expect(c.civilLedger.some(e=>e.stage==='fulfilled')).toBe(true);
    expect(c.history.map(e=>e.event)).toContain('activity-open');
    expect(s.factions[group]).toMatchObject({exists:true,head:null,maintainable_troops:0});
    // The local site earned model revenue before loss; civil permission must not create revenue.
    expect(s.factions[group].treasury_supply).toBe(priorTreasury);
    expect(factionTotalTroops(s,group)).toBe(0);
    expect(s.regions.kaga.controller).toBeNull();
    expect(s.regions.echizen.neighbors).not.toContain('kaga');
    expect(s.relations.some(r=>r.between.includes(group)&&r.kind==='alliance')).toBe(false);
    expect(d.core.chronicle.some(e=>e.kind==='invasion_launched'&&e.roles.attacker===group)).toBe(false);
  });
  it('evidence-only holds unknown authority/local consent without fabricating combat, while the original world remains identical',()=>{
    const d=driver(evidenceOnlyInput()),base=new IncidentEngine(w(),{amplitude:0,worldSeed:0});
    for(let m=start;m<start+14;m++){d.stepMonth(m);base.stepMonth(m);expect(control(d.core.state)).toEqual(control(base.state));}
    expect(civil(d).rights).toBe('restricted');expect(civil(d).activity).toBe(false);
    expect(civil(d).civilLedger).toHaveLength(1);
    expect(civil(d).civilLedger[0].stage).toBe('ended'); // one expiry, not repeated false diplomacy
    expect(d.core.chronicle).toEqual(base.chronicle);
    expect(factionTotalTroops(d.core.state,group)).toBe(0);
    expect(d.core.state.factions[group].exists).toBe(true);
  });
  it.each([{localPerformance:null},{grantPerformance:false},{localConsent:false},{reciprocal:null},{negotiate:null},{contact:false}])('does not grant a right when a distinct input is withheld: %j',patch=>{
    const d=driver(inpt({...patch,defense:undefined}));step(d,7);
    expect(civil(d).rights).toBe('restricted');expect(civil(d).activity).toBe(false);
    expect(stage(d)).not.toBe('fulfilled');
  });
  it('can grant a civil licence without a military relation or military route; both counterpart and locality matter',()=>{
    const d=driver(inpt({defense:undefined}));step(d,8);
    expect(civil(d).rights).toBe('permitted');expect(civil(d).activity).toBe(true);
    expect(relationKind(d.core.state,group,owner)).toBeNull();
    expect(d.core.state.regions.echizen.neighbors).toEqual(w().regions.echizen.neighbors);
    expect(factionTotalTroops(d.core.state,group)).toBe(0);
    const refused=driver(inpt({defense:undefined,restriction:'unknown'}));step(refused,5);
    expect(civil(refused).rights).toBe('unknown');expect(civil(refused).civilLedger).toHaveLength(0);
  });
  it('ends a performed right on explicit breach, requires fresh scoped IDs when the local position changes',()=>{
    const d=driver(inpt({defense:undefined}));step(d,4);
    const c=civil(d),id=c.civilLedger[0].terms.id;
    expect(c.activity).toBe(true);
    c.input.localPerformance=false;d.stepMonth(start+4);
    expect(c.rights).toBe('restricted');expect(c.activity).toBe(false);expect(c.civilLedger[0].stage).toBe('ended');
    c.input.localPerformance=true;
    for(let m=start+5;m<start+10;m++)d.stepMonth(m);
    expect(c.activity).toBe(true);
    expect(c.civilLedger.at(-1)?.terms.id).not.toBe(id);
    expect(c.civilLedger[0].stage).toBe('ended');
  });
  it('does not repeat expired military peace offers with vanished motive and unchanged local refusal',()=>{
    const d=driver(inpt({localConsent:false,localPerformance:false}));step(d,30);
    const c=civil(d);
    expect(c.hasConflict).toBe(true);
    expect(c.peaceLedger).toHaveLength(1);
    expect(c.peaceLedger[0].stage).toBe('ended');
    expect(c.civilLedger).toHaveLength(1);
    expect(c.activity).toBe(false);
    expect(relationKind(d.core.state,group,owner)).toBe('hostile');
  });
  it('JSON restore after battle preserves actual peace/civil ledger and all subsequent states',()=>{
    const a=driver();step(a,2);
    const b=InstitutionalNationalDriver.resume(JSON.parse(JSON.stringify(a.snapshot())));
    for(let m=start+2;m<start+10;m++){a.stepMonth(m);b.stepMonth(m);expect(b.snapshot()).toEqual(a.snapshot());}
  });
  it('uses real anonymous and 100-year shifted national input with equal relative outcomes',()=>{
    const projected=institutionalProjection(w(),inpt());
    const anon=transformedInstitutionalInput(projected,s=>{
      const a=anonymizedWorld(s);return {...a,world:timeShiftedWorld(a.world,100).world};
    });
    const a=InstitutionalNationalDriver.start(projected),b=InstitutionalNationalDriver.start(anon);
    const summary=(d:InstitutionalNationalDriver,offset:number)=>{
      const c=civil(d),i=c.input,s=d.core.state;
      return {right:c.rights,activity:c.activity,rel:relationKind(s,i.group,i.grantor),
        group:s.factions[i.group].exists,site:s.regions[i.defense!.seat].controller===i.group,
        history:c.history.map(e=>({...e,month:e.month-offset})),peace:c.peaceLedger.map(e=>e.stage)};
    };
    for(let n=0;n<9;n++){a.stepMonth(start+n);b.stepMonth(start+1200+n);expect(summary(b,1200)).toEqual(summary(a,0));}
  });
  it('the national viewer factory and normal integration run preserve every month of institutional history',()=>{
    const def=institutionalWorld(),run=runWithNaming(def.world,{createDriver:def.createDriver,enableNaming:false,end:[1561,1]});
    expect(run.timeline.getStateAtMonth(start-1).institutional_case?.history).toEqual([]);
    expect(run.timeline.getStateAtMonth(start+0).institutional_case?.hasConflict).toBe(true);
    expect(run.timeline.getStateAtMonth(start+4).institutional_case?.activity).toBe(true);
    expect(run.timeline.getStateAtMonth(start+1).institutional_case?.activity).toBe(false);
    expect(run.timeline.keyframes.size).toBe(run.last-run.first+2);
  });
});
