import { describe, expect, it } from 'vitest';
import { geographyAudit, monthBoundary } from '../../scripts/measure-geography-time.ts';
import { worlds } from './worlds.ts';

describe('#477 geography audit (not an engine rule)', () => {
  it('counts each symmetric edge once and preserves unknown grades', () => {
    const w = worlds().national_1560.world;
    const before = JSON.stringify(w);
    const result = geographyAudit(w);
    expect(result.edges * 2).toBe(Object.values(w.regions).reduce((n,r)=>n+r.neighbors.length,0));
    expect(Object.values(result.fields).reduce((a,b)=>a+b,0)).toBe(result.edges);
    const edge = result.focus.find(e => e.a==='kazusa' && e.b==='sagami');
    expect(edge).toMatchObject({explicit:false,grade:'unknown',winter:false});
    expect(JSON.stringify(w)).toBe(before);
  });
  it('distinguishes same month from crossing a boundary without selecting a historical duration', () => {
    expect(monthBoundary(0)).toEqual({0:12});
    expect(monthBoundary(1)).toEqual({0:11,1:1});
    expect(monthBoundary(6)).toEqual({0:6,1:6});
    expect(monthBoundary(12)).toEqual({1:12});
    expect(monthBoundary(24)).toEqual({2:12});
    expect(()=>monthBoundary(-1)).toThrow();
    expect(()=>monthBoundary(0.5)).toThrow();
  });
});
