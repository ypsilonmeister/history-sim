import {createRoot} from 'react-dom/client';
import {describe,it,expect} from 'vitest';
import {page} from 'vitest/browser';
import '../styles/tokens.css';
import '../styles/layout.css';
import '../styles/animations.css';
import '../styles/incident.css';
import {App} from '../App';
import {localAutonomyWorld,localCommandWorld} from '../data/worlds/localAutonomy.tsx';
import {fixtureSource,shortWorld} from '../test-fixtures/worlds.ts';
import {computed} from '../test-fixtures/computed.ts';
import {toIndex} from '../engine/integration/runner.ts';
describe('local autonomy in the national map',()=>{
 it('shows two independent communities and their different decisions; rewind removes announced aid',async()=>{
  await page.viewport(414,896);
  const d=shortWorld(localAutonomyWorld(),3),host=document.body.appendChild(document.createElement('div')),root=createRoot(host);host.id='root';
  try{
   root.render(<App worlds={fixtureSource(d)}/>);await computed();
   await page.getByText('加賀の局地自律・拠出（仮説）',{exact:true}).click();
   const details=()=>[...host.querySelectorAll('details')].find(x=>x.querySelector('summary')?.textContent==='加賀の局地自律・拠出（仮説）')!;
   await page.getByRole('slider',{name:'表示月'}).fill(String(toIndex(d.world.period.end)));
   await expect.poll(()=>details()?.textContent).toContain('双方同意');
   expect(details().textContent).toContain('局地の拒否');
   expect(details().textContent).toContain('江沼東組');
   expect(details().textContent).toContain('能美南組');
   expect(host.querySelector('[data-region="kaga-enuma-local"]')).not.toBeNull();
   expect(host.querySelector('[data-region="kaga-nomi-local"]')).not.toBeNull();
   await page.getByRole('slider',{name:'表示月'}).fill(String(toIndex(d.world.period.start)-1));
   await expect.poll(()=>details()?.textContent).not.toContain('双方同意');
  }finally{root.unmount();host.remove();}
 });
 it('shows the actual authorized campaign on the command world and rewinds it',async()=>{
  await page.viewport(414,896);
  const d=shortWorld(localCommandWorld(),7),host=document.body.appendChild(document.createElement('div')),root=createRoot(host);host.id='root';
  try{
   root.render(<App worlds={fixtureSource(d)}/>);await computed();
   await page.getByText('加賀の局地自律・拠出（仮説）',{exact:true}).click();
   await page.getByRole('slider',{name:'表示月'}).fill(String(toIndex(d.world.period.end)));
   await expect.poll(()=>host.textContent).toContain('実出兵');
   expect(host.textContent).toContain('下間頼総');
   expect(host.textContent).toContain('上限兵112');
   await page.getByRole('slider',{name:'表示月'}).fill(String(toIndex(d.world.period.start)-1));
   await expect.poll(()=>host.textContent).not.toContain('実出兵');
  }finally{root.unmount();host.remove();}
 });
});
