import {it} from 'vitest';
import {verifyBridge} from '../../scripts/measure-collective-permission-bridge.ts';
it('connects collective monthly evidence and explicit allocations to the permission ledger (#102)',()=>{verifyBridge();});
