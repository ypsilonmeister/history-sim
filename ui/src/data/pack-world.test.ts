import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { worldModule } from '../../scripts/pack-world';
import { stripNotes } from '../../scripts/strip-data-notes';
async function decode(raw:unknown) {
  const spec='data:text/javascript;base64,'+Buffer.from(worldModule(raw)).toString('base64');
  return (await import(/* @vite-ignore */ spec)).default;
}
describe('全国世界データの可逆テーブル化',()=>{
  it('正本の調査メモを除いたJSONと値・キー順が完全一致する',async()=>{
    const w=JSON.parse(readFileSync(new URL('../../../data/national/world_1560.json',import.meta.url),'utf8'));
    expect(JSON.stringify(await decode(w))).toBe(JSON.stringify(stripNotes(w)));
  });
  it('キー順の違う行、null、空テーブル、通常の世界項目を保持する',async()=>{
    const w={meta:{note:'audit',version:1},persons:{p:{alive:true,role:'head'},q:{role:'lord',alive:false},r:{alive:null}},regions:{},factions:{'2':{head:null},'1':{head:'p'}},period:{start:[1560,5]},relations:[]};
    expect(JSON.stringify(await decode(w))).toBe(JSON.stringify(stripNotes(w)));
  });
});
