import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it } from 'vitest';
import { page } from 'vitest/browser';
import '../styles/tokens.css';
import '../styles/layout.css';
import '../styles/animations.css';
import '../styles/incident.css';
import { App } from '../App';
import { institutionalWorld, evidenceOnlyInput } from '../data/worlds/institutional.tsx';
import { institutionalProjection } from '../engine/incident/institutionalNational.ts';
import { nationalWorld } from '../data/worlds/national.ts';
import { toIndex } from '../engine/integration/runner.ts';
import { fixtureSource, shortWorld } from '../test-fixtures/worlds.ts';
import { computed } from '../test-fixtures/computed.ts';

let root:Root|null=null,host:HTMLElement|null=null;
afterEach(()=>{root?.unmount();host?.remove();root=null;host=null;history.replaceState(null,'',location.pathname);});
describe('national institutional scenario in the real viewer',()=>{
 it('shows the modeled local seat and the actual hostility/negotiation timeline on mobile, including rewind',async()=>{
   await page.viewport(414,896);
   const def=shortWorld(institutionalWorld(),3);
   host=document.body.appendChild(document.createElement('div'));host.id='root';root=createRoot(host);
   root.render(<App worlds={fixtureSource(def)} />);
   await computed();
   const p=()=>[...host!.querySelectorAll('details')].find(e=>e.querySelector('summary')?.textContent?.includes('制度研究（仮説）'))!;
   const first=toIndex(def.world.period.start);
   await page.getByRole('slider',{name:'表示月'}).fill(String(first-1));
   await expect.poll(()=>p()?.textContent).toContain('軍事関係未設定');
   expect(p().textContent).toContain('史実の再現ではない');
   expect(host.querySelector('[data-region="kaga-local-hypothesis"]')).not.toBeNull();
   await page.getByRole('slider',{name:'表示月'}).fill(String(first+2));
   await expect.poll(()=>p()?.textContent).toContain('敵対');
   expect(p().textContent).toContain('実計算で合戦発生');
   expect(p().textContent).toContain('双方承認');
   await page.getByRole('slider',{name:'表示月'}).fill(String(first-1));
   await expect.poll(()=>p()?.textContent).not.toContain('実計算で合戦発生');
 });
 it('does not show civil fulfilment from unknown consent in the same viewer pathway',async()=>{
   await page.viewport(1280,800);
   const base=institutionalWorld(),def=shortWorld({...base,world:institutionalProjection(nationalWorld().world,evidenceOnlyInput())},3);
   host=document.body.appendChild(document.createElement('div'));host.id='root';root=createRoot(host);
   root.render(<App worlds={fixtureSource(def)} />);
   await computed();
   await page.getByRole('slider',{name:'表示月'}).fill(String(toIndex(def.world.period.end)));
   const p=()=>[...host!.querySelectorAll('details')].find(e=>e.querySelector('summary')?.textContent?.includes('制度研究（仮説）'))!;
   await expect.poll(()=>p()?.textContent).toContain('制限／未実施');
   expect(p().textContent).not.toContain('地域で履行');
 });
});
