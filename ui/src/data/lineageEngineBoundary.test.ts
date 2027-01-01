import {it,expect} from 'vitest';
import {verifyBoundary} from '../../scripts/measure-lineage-engine-boundary.ts';
it('runs the actual engine with and without lineage-controlled boundary transfers (#102)',()=>{
  const rows=verifyBoundary();
  expect(rows).toHaveLength(144);
  expect(rows.filter(r=>r.scenario==='fresh100'&&r.delivered===100).length).toBeGreaterThan(0);
  expect(rows.filter(r=>r.scenario==='fresh40'&&r.delivered===40).length).toBeGreaterThan(0);
});
