import {it,expect} from 'vitest';
import {verifyLineage} from '../../scripts/measure-collective-lineage.ts';
it('keeps organizational lineage, explicit durable rights, and mandates distinct (#102)',()=>{
  const result=verifyLineage();
  expect(result.cases).toBe(108);
  expect(result.oldConsentsRevived).toBe(0);
  expect(result.counts).toEqual({'可':36,'不可':36,'不明':36});
});
