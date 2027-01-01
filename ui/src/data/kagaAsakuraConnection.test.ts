import { describe, expect, it } from 'vitest';
import { worlds } from './worlds.ts';
import { projection, synthetic } from '../../scripts/measure-kaga-asakura.ts';

describe('institution representation diagnostic (#102)',()=>{
  it('only adds a symmetric candidate edge in the edge-only counterfactual',()=>{
    const w=worlds().national_1560.world,old=JSON.stringify(w);
    const temp=projection(w,'edge');
    expect(temp.regions.kaga.controller).toBeNull();
    expect(temp.regions.kaga.neighbors).toContain('echizen');
    expect(temp.regions.echizen.neighbors).toContain('kaga');
    expect(temp.regions.kaga.crossings?.echizen).toEqual({obstacle:'none',route:'highway'});
    expect(temp.factions).toEqual(w.factions);
    expect(JSON.stringify(w)).toBe(old);
  });
  it('recognizes the synthetic new assent, refusal and unknown separately',()=>{
    for(const answer of [true,false,null] as const){
      const r=synthetic(true,answer);
      expect(r.verdict).toBe(answer===true?'可':answer===false?'不可':'不明');
      expect(r.canAct).toBe(answer===true);
      expect(r.direct).toBe(answer===true?'truce':'hostile');
    }
  });
  it('needs a third party, and war requires the separate existing flag',()=>{
    expect(synthetic(false,true).direct).toBe('hostile');
    expect(synthetic(true,true,'war',false).direct).toBe('war');
    expect(synthetic(true,true,'war',true).direct).toBe('truce');
    expect(synthetic(true,true).full.slice(0,3)).toEqual(['hostile','truce','alliance']);
    expect(synthetic(false,true).full).toEqual(Array(6).fill('hostile'));
    expect(synthetic(true,false).full).not.toContain('alliance');
    expect(synthetic(true,null).full).not.toContain('alliance');
  });
  it('preserves the direct result across anonymous names and centuries',()=>{
    const a=synthetic(true,true),b=synthetic(true,true,'hostile',false,['p','q','r'],1200);
    expect(b.direct).toBe(a.direct);
    expect(b.verdict).toBe(a.verdict);
    expect(b.full).toEqual(a.full);
  });
});
